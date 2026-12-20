use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;
use std::{
    fs,
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener},
    thread::{self, JoinHandle},
    time::Instant,
};

const PNG: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2YkIAAAAASUVORK5CYII=";
const LINK: &str = "https://images.example.com/leaf.png";

// The test server binds an ephemeral loopback port and accepts one bounded
// HTTP request. No production address, DNS resolver or account is used.
fn mock(response: Vec<u8>, delay: Duration) -> (Url, JoinHandle<Vec<u8>>) {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let address =
        network::picgo_url(&format!("http://{}/upload", listener.local_addr().unwrap())).unwrap();
    listener.set_nonblocking(true).unwrap();
    let worker = thread::spawn(move || {
        let started = Instant::now();
        let mut connection = loop {
            if let Ok((client, peer)) = listener.accept() {
                assert!(peer.ip().is_loopback());
                break client;
            }
            assert!(
                started.elapsed() < Duration::from_secs(8),
                "missing loopback request"
            );
            thread::sleep(Duration::from_millis(3));
        };
        connection.set_nonblocking(false).unwrap();
        connection
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        connection
            .set_write_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut request = Vec::new();
        let mut block = [0u8; 4096];
        loop {
            let got = connection.read(&mut block).unwrap();
            assert!(got > 0 && request.len() < 128 * 1024);
            request.extend_from_slice(&block[..got]);
            let Some(end) = request.windows(4).position(|p| p == b"\r\n\r\n") else {
                continue;
            };
            let headers = std::str::from_utf8(&request[..end])
                .unwrap()
                .to_ascii_lowercase();
            let size = headers
                .lines()
                .find_map(|s| s.strip_prefix("content-length: "))
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or_default();
            if request.len() >= end + 4 + size {
                break;
            }
        }
        thread::sleep(delay);
        let _ = connection.write_all(&response);
        request
    });
    (address, worker)
}

fn reply(status: &str, mime: &str, body: &[u8]) -> Vec<u8> {
    let mut out = format!("HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
    out.extend_from_slice(body);
    out
}

fn upload_request(url: &Url, source: Value) -> UploadRequest {
    serde_json::from_value(json!({
        "kind":"picgo", "endpoint":url.as_str(), "field":"must-not-be-used", "urlPath":"wrong",
        "source":source, "token":"fixture-token"
    }))
    .unwrap()
}

use serde_json::Value;

fn wait<T>(future: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(future)
}

#[test]
fn transfer_settings_reject_invalid_headers_and_fields() {
    assert!(auth("no\nlinebreaks").is_err());
    assert!(auth("Bearer secret").is_err());
    assert!(auth("").unwrap().is_none());
    assert!(auth("my-secret-key").unwrap().unwrap().is_sensitive());
    assert!(form_field(Provider::Multipart, Some("file\"unsafe".into())).is_err());
    assert_eq!(form_field(Provider::Multipart, None).unwrap(), "file");
    assert_eq!(
        form_field(Provider::Picgo, Some("wrong".into())).unwrap(),
        "files"
    );
}

#[test]
fn picgo_receives_only_raster_bytes_with_anonymous_name_and_explicit_bearer() {
    let temp = tempfile::tempdir().unwrap();
    let state = Storage::new(temp.path().join("profile")).unwrap();
    let path = temp.path().join("private-manuscript.md");
    fs::write(&path, "do not transfer the manuscript").unwrap();
    let selected = state.grant(&path).unwrap();
    let png = STANDARD.decode(PNG).unwrap();
    fs::write(temp.path().join("private-name.png"), &png).unwrap();
    let response = serde_json::to_vec(&json!({"success":true,"result":[LINK]})).unwrap();
    let (url, server) = mock(
        reply("200 OK", "application/json", &response),
        Duration::ZERO,
    );
    let result = wait(upload(
        state,
        upload_request(
            &url,
            json!({
                "kind":"local", "path":selected, "src":"./private-name.png"
            }),
        ),
    ))
    .unwrap();
    assert_eq!(result.url, LINK);
    let request = server.join().unwrap();
    let body = String::from_utf8_lossy(&request);
    assert!(body.starts_with("POST /upload HTTP/1.1"));
    assert!(body.contains("name=\"files\"; filename=\"folby-"));
    assert!(body
        .to_ascii_lowercase()
        .contains("authorization: bearer fixture-token"));
    assert!(!body.contains("private-name") && !body.contains("private-manuscript"));
    assert!(!body.contains("do not transfer"));
    assert!(!body.contains(temp.path().to_str().unwrap()));
    assert!(request.windows(png.len()).any(|p| p == png));
}

#[test]
fn custom_multipart_field_and_response_path_share_the_bounded_transport() {
    let response = serde_json::to_vec(&json!({"output":[{"direct":LINK}]})).unwrap();
    let (url, server) = mock(
        reply("201 Created", "application/json", &response),
        Duration::ZERO,
    );
    let body = wait(async {
        let client = network::client(&url, REQUEST_TIMEOUT).await.unwrap();
        let image = Raster::checked(STANDARD.decode(PNG).unwrap()).unwrap();
        post(client, url, image, "picture[]".into(), None)
            .await
            .unwrap()
    });
    assert_eq!(
        response::link(&body, &response::selector("output[0].direct").unwrap(), "").unwrap(),
        LINK
    );
    let request = server.join().unwrap();
    let fields = String::from_utf8_lossy(&request);
    assert!(fields.contains("name=\"picture[]\""));
    assert!(!fields.to_ascii_lowercase().contains("authorization:"));
}

#[test]
fn unauthorized_local_documents_and_bad_pastes_fail_before_connecting() {
    let temp = tempfile::tempdir().unwrap();
    let state = Storage::new(temp.path().join("profile")).unwrap();
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let url =
        network::picgo_url(&format!("http://{}/upload", listener.local_addr().unwrap())).unwrap();
    for source in [
        json!({"kind":"local","path":temp.path().join("private.md"),"src":"private.png"}),
        json!({"kind":"data","dataUrl":"data:image/png;base64,iVBORw0KGgo="}),
        json!({"kind":"data","dataUrl":"data:image/svg+xml;base64,PHN2Zy8+"}),
    ] {
        assert!(wait(upload(state.clone(), upload_request(&url, source))).is_err());
    }
    let mut req = upload_request(
        &url,
        json!({"kind":"data","dataUrl":format!("data:image/png;base64,{PNG}")}),
    );
    req.kind = Provider::Multipart;
    assert!(wait(upload(state, req)).is_err());
    listener.set_nonblocking(true).unwrap();
    assert!(listener.accept().is_err());
}

#[test]
fn only_connection_failures_trigger_preview_retries() {
    for reason in [TIMEOUT, NETWORK, network::DNS] {
        assert_eq!(preview_error(reason.into()), "PREVIEW_OFFLINE");
    }
    for reason in [BUSY, BAD_IMAGE, "403", "redirect"] {
        assert_eq!(preview_error(reason.into()), reason);
    }
}

#[test]
fn preview_limit_never_occupies_the_upload_slot() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let url = format!("http://{}/upload", listener.local_addr().unwrap());
    let first = PREVIEWS.try_acquire().unwrap();
    let _second = PREVIEWS.try_acquire().unwrap();
    assert_eq!(
        wait(fetch_remote_image(url.clone())).err().as_deref(),
        Some(BUSY)
    );
    let _upload = UPLOADS.try_acquire().unwrap();
    assert!(UPLOADS.try_acquire().is_err());
    drop(first);
    // An available preview slot still rejects a local PicGo URL before I/O.
    assert_ne!(wait(fetch_remote_image(url)).err().unwrap(), BUSY);
    listener.set_nonblocking(true).unwrap();
    assert!(listener.accept().is_err());
}

#[test]
fn error_bodies_and_tokens_never_escape_into_messages_or_redirects() {
    let temp = tempfile::tempdir().unwrap();
    let state = Storage::new(temp.path().join("profile")).unwrap();
    let trap = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let redirect = format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: http://{}/upload\r\nContent-Length: 0\r\n\r\n",trap.local_addr().unwrap());
    let mut chunked = format!(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n",
        MAX_REPLY + 1
    )
    .into_bytes();
    chunked.resize(chunked.len() + MAX_REPLY + 1, b'X');
    chunked.extend_from_slice(b"\r\n0\r\n\r\n");
    for (message, hint) in [
        (redirect.into_bytes(), "重定向"),
        (
            reply("401 Unauthorized", "text/plain", b"fixture-token"),
            "令牌",
        ),
        (
            reply("429 Too Many Requests", "text/plain", b"fixture-token"),
            "频繁",
        ),
        (
            reply("200 OK", "text/plain", b"not-json fixture-token"),
            "JSON",
        ),
        (
            reply(
                "200 OK",
                "application/json",
                br#"{"success":false,"message":"fixture-token"}"#,
            ),
            "未接受",
        ),
        (
            reply("200 OK", "application/json", &vec![0; MAX_REPLY + 1]),
            "过大",
        ),
        (chunked, "过大"),
    ] {
        let (url, server) = mock(message, Duration::ZERO);
        let req = upload_request(
            &url,
            json!({"kind":"data","dataUrl":format!("data:image/png;base64,{PNG}")}),
        );
        let err = wait(upload(state.clone(), req)).err().unwrap();
        assert!(err.contains(hint), "{err}");
        assert!(!err.contains("fixture-token") && !err.contains(url.as_str()));
        server.join().unwrap();
    }
    trap.set_nonblocking(true).unwrap();
    assert!(trap.accept().is_err());
}

#[test]
fn timeout_is_reported_without_retrying() {
    let (url, server) = mock(
        reply("200 OK", "application/json", b"{}"),
        Duration::from_millis(550),
    );
    let err = wait(async {
        let client = network::client(&url, Duration::from_millis(200))
            .await
            .unwrap();
        let image = Raster::checked(STANDARD.decode(PNG).unwrap()).unwrap();
        post(client, url, image, "file".into(), None)
            .await
            .unwrap_err()
    });
    assert_eq!(err, TIMEOUT);
    server.join().unwrap();
}

#[test]
fn remote_preview_accepts_only_bounded_matching_raster_responses() {
    let png = STANDARD.decode(PNG).unwrap();
    let get = |response| {
        let (url, server) = mock(response, Duration::ZERO);
        let result = wait(async {
            let client = network::client(&url, REQUEST_TIMEOUT).await.unwrap();
            fetch(client, url).await
        });
        let request = server.join().unwrap();
        let headers = String::from_utf8_lossy(&request).to_ascii_lowercase();
        assert!(headers.starts_with("get /upload http/1.1"));
        assert!(
            !headers.contains("authorization:")
                && !headers.contains("referer:")
                && !headers.contains("cookie:")
        );
        result
    };
    let frame = get(reply("200 OK", "image/png", &png)).unwrap();
    for mime in ["application/octet-stream", "Image/PNG; charset=binary"] {
        assert_eq!(get(reply("200 OK", mime, &png)).unwrap(), frame);
    }
    assert_eq!(frame.strip_prefix(b"image/png\n"), Some(png.as_slice()));
    assert!(get(reply("200 OK", "text/html", &png)).is_err());
    assert!(get(reply("200 OK", "image/jpeg", &png)).is_err());
    assert!(get(reply("200 OK", "image/png", b"<svg/>")).is_err());
    let trap = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    for status in [301, 302, 307, 308] {
        let response = format!(
            "HTTP/1.1 {status} Redirect\r\nLocation: http://{}/target\r\nContent-Length: 0\r\n\r\n",
            trap.local_addr().unwrap()
        );
        assert!(get(response.into_bytes()).unwrap_err().contains("重定向"));
    }
    trap.set_nonblocking(true).unwrap();
    assert!(trap.accept().is_err());
    assert!(get(b"HTTP/1.1 200 OK\r\nContent-Length: 16777217\r\n\r\n".to_vec()).is_err());
    assert!(get(
        b"HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 5\r\n\r\nXXXXX".to_vec()
    )
    .is_err());
}
