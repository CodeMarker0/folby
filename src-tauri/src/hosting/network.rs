//! One connection policy per user-initiated transfer. Resolve once, inspect
//! every answer and install a resolver with no network fallback. The URL's
//! original hostname remains in place for TLS certificate checks and SNI.

use super::{Result, TIMEOUT};
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    Client,
};
use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use url::{Host, Url};

const PUBLIC: &str = "仅支持不含凭据的公网 HTTPS 地址";
const PRIVATE: &str = "已阻止访问本机、内网或保留网络地址";
const LOCAL: &str = "PicGo 地址须为 http://127.0.0.1:端口/upload";
const DNS: &str = "无法解析图片服务地址，请检查网络与域名";

// IANA IPv4/IPv6 Special-Purpose Address Registries. Exclude the complete
// special-use ranges, including the globally reachable exceptions. IPv6 is
// restricted to ordinary global unicast; no IPv4-mapped or NAT64 literals.
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => !matches!(
            ip.octets(),
            [0 | 10 | 127 | 224..=255, ..] |
            [100, 64..=127, ..] | [169, 254, ..] | [172, 16..=31, ..] |
            [192, 0, 0 | 2, _] | [192, 31, 196, _] | [192, 52, 193, _] |
            [192, 88, 99, _] | [192, 168, ..] | [192, 175, 48, _] |
            [198, 18..=19, ..] | [198, 51, 100, _] | [203, 0, 113, _] |
            // Azure's virtual platform address is not an Internet endpoint.
            [168, 63, 129, 16]
        ),
        IpAddr::V6(ip) => {
            let parts = ip.segments();
            (0x2000..=0x3fff).contains(&parts[0])
                && !matches!(
                    parts,
                    [0x2001, 0..=0x01ff | 0xdb8, ..]
                        | [0x2002, ..]
                        | [0x2620, 0x004f, 0x8000, ..]
                        | [0x3fff, 0..=0x0fff, ..]
                )
        }
    }
}

fn domain_allowed(domain: &str) -> bool {
    const BLOCKED: &[&str] = &[
        "localhost",
        "local",
        "localdomain",
        "internal",
        "intranet",
        "lan",
        "home",
        "arpa",
        "onion",
        "invalid",
        "alt",
    ];
    let Some((_, suffix)) = domain.rsplit_once('.') else {
        return false;
    };
    domain.len() <= 253
        && !BLOCKED.contains(&suffix)
        && domain.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

/// Pure validation. Parsing a response link must never contact its host.
pub(super) fn public_url(raw: &str) -> Result<Url> {
    if raw.len() > 4096
        || !raw
            .get(..8)
            .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
        || raw
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '\\' | '<' | '>' | '"'))
    {
        return Err(PUBLIC.into());
    }
    let authority = raw[8..].split(['/', '?', '#']).next().unwrap_or_default();
    if authority.is_empty() || authority.contains('@') || authority.contains('%') {
        return Err(PUBLIC.into());
    }
    let url = Url::parse(raw).map_err(|_| PUBLIC)?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.port() == Some(0)
    {
        return Err(PUBLIC.into());
    }
    let allowed = match url.host() {
        Some(Host::Domain(name)) => domain_allowed(name),
        Some(Host::Ipv4(ip)) => public(ip.into()),
        Some(Host::Ipv6(ip)) => public(ip.into()),
        None => false,
    };
    if !allowed {
        return Err(PRIVATE.into());
    }
    Ok(url)
}

pub(super) fn picgo_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw).map_err(|_| LOCAL)?;
    let port = url.port().filter(|p| *p != 0).ok_or(LOCAL)?;
    // A literal loopback address, explicit port, exact route and no request
    // options. In particular, do not resolve a name such as "localhost".
    if raw != format!("http://127.0.0.1:{port}/upload") {
        return Err(LOCAL.into());
    }
    Ok(url)
}

struct Pinned {
    host: String,
    addresses: Vec<SocketAddr>,
}

impl Resolve for Pinned {
    fn resolve(&self, name: Name) -> Resolving {
        let addresses = if name.as_str().eq_ignore_ascii_case(&self.host) {
            self.addresses.clone()
        } else {
            Vec::new()
        };
        Box::pin(async move { Ok(Box::new(addresses.into_iter()) as Addrs) })
    }
}

fn pin(host: &str, addresses: impl Iterator<Item = SocketAddr>) -> Result<Pinned> {
    let addresses: Vec<_> = addresses.take(33).collect();
    if addresses.is_empty() || addresses.len() > 32 {
        return Err(DNS.into());
    }
    if !addresses.iter().all(|addr| public(addr.ip())) {
        return Err(PRIVATE.into());
    }
    Ok(Pinned {
        host: host.to_owned(),
        addresses,
    })
}

async fn resolve(url: &Url) -> Result<Pinned> {
    let port = url.port_or_known_default().ok_or(PUBLIC)?;
    match url.host().ok_or(PUBLIC)? {
        Host::Domain(name) => {
            let answers = tokio::time::timeout(
                Duration::from_secs(4),
                tokio::net::lookup_host((name, port)),
            )
            .await
            .map_err(|_| TIMEOUT)?
            .map_err(|_| DNS)?;
            pin(name, answers)
        }
        Host::Ipv4(ip) => pin("", std::iter::once(SocketAddr::new(ip.into(), port))),
        Host::Ipv6(ip) => pin("", std::iter::once(SocketAddr::new(ip.into(), port))),
    }
}

pub(super) async fn client(url: &Url, deadline: Duration) -> Result<Client> {
    let picgo = url.scheme() == "http";
    let resolver = if picgo {
        picgo_url(url.as_str())?;
        Pinned {
            host: String::new(),
            addresses: Vec::new(),
        }
    } else {
        public_url(url.as_str())?;
        resolve(url).await?
    };
    Client::builder()
        .dns_resolver(Arc::new(resolver))
        .no_proxy()
        .https_only(!picgo)
        .tls_version_min(reqwest::tls::Version::TLS_1_2)
        .http1_only()
        .pool_max_idle_per_host(0)
        .retry(reqwest::retry::never())
        .redirect(reqwest::redirect::Policy::none())
        .referer(false)
        .no_gzip()
        .no_brotli()
        .no_zstd()
        .no_deflate()
        .connect_timeout(Duration::from_secs(6))
        .read_timeout(Duration::from_secs(10))
        .timeout(deadline)
        .build()
        .map_err(|_| "无法初始化安全网络连接".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_local_special_use_credentials_and_malformed_public_urls() {
        for raw in [
            "http://cdn.example.com/image.png",
            "https://127.0.0.1/a",
            "https://[::1]/a",
            "https://[::ffff:127.0.0.1]/a",
            "https://[fc00::1]/a",
            "https://[2001:db8::1]/a",
            "https://localhost/a",
            "https://host.local./a",
            "https://my.lan/a",
            "https://metadata.google.internal/a",
            "https://169.254.169.254/",
            "https://192.168.1.5/a",
            "https://10.0.1.2/",
            "https://100.100.100.200/",
            "https://168.63.129.16/",
            "https://172.16.2.1/",
            "https://0.0.0.0/",
            "https://user:pass@cdn.example.com/",
            "https://@cdn.example.com/",
            "https://cdn.example.com/a#fragment",
            "https://cdn.example.com/foo\nbar",
            "file:///private",
            "https:///cdn.example.com/a",
            "https://cdn.example.com:0/",
        ] {
            assert!(public_url(raw).is_err(), "{raw}");
        }
        assert!(public_url("https://images.example.com/user/图.png?q=1").is_ok());
        assert!(public_url("https://[2606:4700:4700::1111]/a").is_ok());
    }

    #[test]
    fn rejection_of_one_private_answer_prevents_pinning_a_mixed_dns_set() {
        let first: SocketAddr = "1.1.1.1:443".parse().unwrap();
        let second: SocketAddr = "127.0.0.1:443".parse().unwrap();
        assert!(pin("cdn.example.com", [first, second].into_iter()).is_err());
        assert!(pin("cdn.example.com", [first].into_iter()).is_ok());
        assert!(pin("cdn.example.com", std::iter::empty()).is_err());
    }

    #[test]
    fn picgo_requires_exact_explicit_loopback_endpoint() {
        assert!(picgo_url("http://127.0.0.1:36677/upload").is_ok());
        for raw in [
            "http://localhost:36677/upload",
            "http://127.0.0.1/upload",
            "http://127.0.0.1:36677/upload?secret=1",
            "http://127.0.0.1:36677/other",
            "http://192.168.1.1:36677/upload",
            "https://example.com:36677/upload",
        ] {
            assert!(picgo_url(raw).is_err());
        }
    }
}
