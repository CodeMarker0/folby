//! Large writes share the existing grant, conflict, history and draft paths.
//! The wire format is a UTF-8 JSON header, LF, then unescaped UTF-8 text.
use super::{save_draft, save_file, Eol, Result, Saved, Storage, MAX_DOCUMENT};
use serde::{de::DeserializeOwned, Deserialize};
use tauri::{
    ipc::{InvokeBody, Request},
    State,
};

const MAX_HEADER: usize = 128 * 1024;
const INVALID: &str = "文稿信息不完整";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileHeader {
    path: String,
    version: Option<String>,
    bom: Option<bool>,
    eol: Option<Eol>,
    force: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DraftHeader {
    id: String,
    path: Option<String>,
    version: Option<String>,
    bom: Option<bool>,
    eol: Option<Eol>,
}

fn decode<T: DeserializeOwned>(body: &InvokeBody, limit_error: &str) -> Result<(T, String)> {
    let InvokeBody::Raw(bytes) = body else {
        return Err(INVALID.into());
    };
    let stop = bytes
        .iter()
        .take(MAX_HEADER + 1)
        .position(|&b| b == b'\n')
        .ok_or(INVALID)?;
    let payload = &bytes[stop + 1..];
    if payload.len() > MAX_DOCUMENT {
        return Err(limit_error.into());
    }
    let header = serde_json::from_slice(&bytes[..stop]).map_err(|_| INVALID)?;
    // Tauri borrows the incoming body. Only the text needs an owned copy
    // when passed to the blocking storage pool. Preserve any literal BOM.
    let text = std::str::from_utf8(payload)
        .map_err(|_| INVALID)?
        .to_owned();
    Ok((header, text))
}

// Some WebViews fall back to JSON-only IPC. Never send them a large byte
// array, which would be serialized as millions of separate JSON numbers.
#[tauri::command]
pub fn supports_binary_write(request: Request<'_>) -> bool {
    matches!(request.body(), InvokeBody::Raw(bytes) if bytes.as_slice() == b"IP\x01")
}

#[tauri::command]
pub async fn save_file_bytes(state: State<'_, Storage>, request: Request<'_>) -> Result<Saved> {
    let (h, text) = decode::<FileHeader>(request.body(), "文档超过 32 MiB 上限")?;
    save_file(state, h.path, text, h.version, h.bom, h.eol, h.force).await
}

#[tauri::command]
pub async fn save_draft_bytes(state: State<'_, Storage>, request: Request<'_>) -> Result<()> {
    let (h, text) = decode::<DraftHeader>(request.body(), "草稿超过 32 MiB 上限")?;
    save_draft(state, h.id, h.path, text, h.version, h.bom, h.eol).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn frame(header: serde_json::Value, text: &[u8]) -> InvokeBody {
        let mut bytes = serde_json::to_vec(&header).unwrap();
        bytes.push(b'\n');
        bytes.extend_from_slice(text);
        InvokeBody::Raw(bytes)
    }

    #[test]
    fn file_frame_preserves_utf8_and_concurrency_fields() {
        let path = "D:\\书稿\\夜晚 🌲.md";
        let text = "\u{feff}\n\n\"字面引号\" 🖋️ e\u{301} かな\n尾行\n".repeat(40000);
        let header = json!({"path":path,"version":"v-1","bom":true,"eol":"CRLF","force":false});
        let (file, decoded) =
            decode::<FileHeader>(&frame(header, text.as_bytes()), "limit").unwrap();
        assert_eq!(decoded, text);
        assert_eq!(file.path, path);
        assert_eq!(file.version.as_deref(), Some("v-1"));
        assert_eq!(file.eol, Some(Eol::Crlf));
        assert_eq!(file.bom, Some(true));
        assert_eq!(file.force, Some(false));
    }

    #[test]
    fn empty_untitled_draft_and_missing_format_fields_are_supported() {
        let header = json!({"id":"new","path":null,"version":null});
        let (draft, decoded) = decode::<DraftHeader>(&frame(header, b""), "limit").unwrap();
        assert!(decoded.is_empty());
        assert_eq!(draft.id, "new");
        assert!(draft.path.is_none() && draft.version.is_none());
        assert!(draft.bom.is_none() && draft.eol.is_none());
    }

    #[test]
    fn malformed_or_ambiguous_frames_do_not_reach_storage() {
        for body in [
            InvokeBody::Json(json!([0])),
            InvokeBody::Raw(vec![]),
            InvokeBody::Raw(vec![b'x'; MAX_HEADER + 1]),
            InvokeBody::Raw(b"{\"path\":\"a\",\"path\":\"b\"}\n".to_vec()),
            frame(json!({"path":"a","text":"another"}), b"body"),
            frame(json!({"path":"a","force":"yes"}), b"body"),
            frame(json!({"path":"a","eol":"unknown"}), b"body"),
            frame(json!({"path":"a"}), &[0xc0, 0x80]),
            frame(json!({"path":"a".repeat(MAX_HEADER)}), b"body"),
            frame(json!({"id":"a","path":null}), b"body"),
        ] {
            assert!(decode::<FileHeader>(&body, "limit").is_err());
        }
        let body = frame(json!({"id":"a","force":true}), b"body");
        assert!(decode::<DraftHeader>(&body, "limit").is_err());
    }

    #[test]
    fn oversize_payload_is_refused_before_decoding_or_copying_text() {
        let mut bytes = b"{\"id\":\"a\"}\n".to_vec();
        bytes.resize(bytes.len() + MAX_DOCUMENT + 1, 0xff);
        assert!(
            matches!(decode::<DraftHeader>(&InvokeBody::Raw(bytes),"limit"),Err(e) if e=="limit")
        );
    }
}
