use super::{network, Result};
use serde_json::Value;

const INVALID: &str = "返回路径格式无效，例如 data.url 或 result[0]";
const NOT_FOUND: &str = "未找到图片链接，请检查图床的返回路径";
const BAD_LINK: &str = "图床返回的链接不是安全的公网 HTTPS 地址";

/// Accept common dot/index paths and JSON pointers, without evaluating
/// expressions or recursively searching arbitrary server-provided data.
pub(super) fn selector(raw: &str) -> Result<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    if raw.len() > 256 || raw.chars().any(char::is_control) {
        return Err(INVALID.into());
    }
    if raw.starts_with('/') {
        return if raw.split('/').count() <= 17 {
            Ok(raw.to_owned())
        } else {
            Err(INVALID.into())
        };
    }
    let mut rest = raw.strip_prefix("$.").unwrap_or(raw);
    let mut pointer = String::new();
    for _ in 0..16 {
        if let Some(index) = rest.strip_prefix('[') {
            let (number, next) = index.split_once(']').ok_or(INVALID)?;
            if number.is_empty() || !number.bytes().all(|b| b.is_ascii_digit()) {
                return Err(INVALID.into());
            }
            pointer.push('/');
            pointer.push_str(number);
            rest = next;
        } else {
            let end = rest.find(['.', '[']).unwrap_or(rest.len());
            let token = &rest[..end];
            if token.is_empty()
                || !token
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            {
                return Err(INVALID.into());
            }
            pointer.push('/');
            pointer.push_str(token);
            rest = &rest[end..];
        }
        if rest.is_empty() {
            return Ok(pointer);
        }
        if rest.starts_with('[') {
            continue;
        }
        rest = rest.strip_prefix('.').ok_or(INVALID)?;
        if rest.is_empty() || rest.starts_with('[') {
            return Err(INVALID.into());
        }
    }
    Err(INVALID.into())
}

const COMMON: &[&str] = &[
    "/url",
    "/data/url",
    "/data/link",
    "/data/image/url",
    "/data/src",
    "/data/0/url",
    "/data/0/link",
    "/data/0",
    "/data",
    "/result/0",
    "/result/0/url",
    "/result/url",
    "/result/link",
    "/result",
    "/items/0/imgUrl",
    "/items/0/url",
    "/files/0/url",
    "/images/0/url",
    "/image/url",
    "/link",
    "/src",
    "/0/url",
    "/0",
];

pub(super) fn link(body: &[u8], pointer: &str, token: &str) -> Result<String> {
    let reply: Value = serde_json::from_slice(body).map_err(|_| "图床没有返回有效的 JSON 数据")?;
    if reply.get("success") == Some(&Value::Bool(false))
        || reply.get("ok") == Some(&Value::Bool(false))
    {
        return Err("图床未接受图片，请检查上传配置".into());
    }
    let address = if pointer.is_empty() {
        reply.as_str().or_else(|| {
            COMMON.iter().find_map(|p| {
                reply
                    .pointer(p)
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
            })
        })
    } else {
        reply.pointer(pointer).and_then(Value::as_str)
    }
    .ok_or(NOT_FOUND)?;
    let url = network::public_url(address).map_err(|_| BAD_LINK)?;
    // Never copy credentials reflected by a misconfigured server into the
    // Markdown source. Reject them instead of redacting a broken URL.
    if !token.is_empty()
        && (url.query_pairs().any(|(_, value)| value == token)
            || url
                .path_segments()
                .is_some_and(|mut segments| segments.any(|s| s == token))
            || token.len() >= 8
                && percent_encoding::percent_decode_str(url.as_str())
                    .decode_utf8_lossy()
                    .contains(token))
    {
        return Err("图床链接中含有认证信息，已拒绝插入".into());
    }
    Ok(url.as_str().replace('(', "%28").replace(')', "%29"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn common_picgo_and_custom_json_shapes() {
        let url = "https://cdn.example.com/pic.png";
        for value in [
            json!({"success":true,"result":[url]}),
            json!({"url":url}),
            json!({"data":{"url":url,"url_viewer":"https://example.com/album"}}),
            json!({"data":{"link":url}}),
            json!({"image":{"url":url}}),
            json!({"data":[{"url":url}]}),
            json!({"items":[{"imgUrl":url}]}),
            json!({"result":[{"url":url}]}),
            json!([url]),
        ] {
            assert_eq!(
                link(&serde_json::to_vec(&value).unwrap(), "", "").unwrap(),
                url
            );
        }
        for path in ["$.list[0].file", "list.0.file", "/list/0/file"] {
            let body = serde_json::to_vec(&json!({"list":[{"file":url}]})).unwrap();
            assert_eq!(link(&body, &selector(path).unwrap(), "").unwrap(), url);
        }
        let variants =
            serde_json::to_vec(&json!({"success":true,"result":{"variants":[url]}})).unwrap();
        assert_eq!(
            link(&variants, &selector("result.variants[0]").unwrap(), "").unwrap(),
            url
        );
    }

    #[test]
    fn invalid_replies_and_selectors_are_not_evaluated_or_echoed() {
        for path in [
            "data..url",
            "x[0]url",
            "x[key]",
            "x[]",
            "x.*",
            "url.",
            "x[0",
        ] {
            assert!(selector(path).is_err());
        }
        for value in [
            json!({"success":false,"url":"https://images.example.com/a"}),
            json!({"url":"file:///private"}),
            json!({"url":"https://127.0.0.1/local"}),
            json!({"url":"http://images.example.com/a"}),
            json!({"url":"data:text/html,..." }),
            json!({"url":"https://cdn.example.com/?secret=secretTestValue"}),
        ] {
            let error =
                link(&serde_json::to_vec(&value).unwrap(), "", "secretTestValue").unwrap_err();
            assert!(!error.contains("secretTestValue"));
        }
        assert!(link(b"unexpected private content", "", "").is_err());
    }
}
