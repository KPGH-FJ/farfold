//! Rebuild the allowed ACP projection from local editor fields. Reviewed
//! documents are messages containing a filename and approved text only.
use crate::credentials::digest;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Block {
    Text {
        text: String,
    },
    Image {
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
        uri: Option<String>,
    },
    Audio {
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
    },
    ResourceLink {
        name: String,
        uri: String,
        #[serde(rename = "mimeType")]
        mime_type: Option<String>,
    },
    Resource {
        uri: String,
        text: String,
        #[serde(rename = "mimeType")]
        mime_type: Option<String>,
    },
    Reviewed {
        name: String,
        uri: String,
        text: String,
    },
}

pub(super) fn interpret_input(blocks: &[Block]) -> crate::compute::routing::LocalInput {
    use crate::compute::routing::{LocalInput, Material};
    let mut text = String::new();
    let mut materials = Vec::new();
    for block in blocks {
        let material = match block {
            Block::Text { text: part } => {
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(part);
                continue;
            }
            Block::Image { .. } => Material::Image,
            Block::Audio { .. } => Material::Audio,
            Block::ResourceLink { .. } | Block::Resource { .. } => Material::File,
            Block::Reviewed { .. } => Material::ReviewedText,
        };
        materials.push(material);
    }
    LocalInput {
        text_rev: digest(&text),
        material_rev: digest(&blocks),
        text,
        materials,
    }
}

fn optional(mut value: Value, key: &str, field: Option<String>) -> Value {
    if let Some(s) = field {
        value[key] = Value::String(s);
    }
    value
}

pub(super) fn fingerprint(mut value: Value) -> String {
    value.sort_all_objects();
    digest(&value)
}

pub(super) fn projection(blocks: Vec<Block>) -> Option<String> {
    if blocks.is_empty() {
        return None;
    }
    let mut wire = Vec::with_capacity(blocks.len());
    for block in blocks {
        let item = match block {
            Block::Text { text } => json!({"type":"text","text":text}),
            Block::Audio { data, mime_type } => {
                json!({"type":"audio","data":data,"mimeType":mime_type})
            }
            Block::Image {
                data,
                mime_type,
                uri,
            } => optional(
                json!({"type":"image","data":data,"mimeType":mime_type}),
                "uri",
                uri,
            ),
            Block::ResourceLink {
                name,
                uri,
                mime_type,
            } => optional(
                json!({"type":"resource_link","name":name,"uri":uri}),
                "mimeType",
                mime_type,
            ),
            Block::Resource {
                uri,
                text,
                mime_type,
            } => {
                json!({"type":"resource","resource":optional(json!({"uri":uri,"text":text}),"mimeType",mime_type)})
            }
            Block::Reviewed { name, uri, text } => {
                if name.trim().is_empty() || uri.trim().is_empty() || text.is_empty() {
                    return None;
                }
                let label = json!({"fileName":name}).to_string();
                wire.push(json!({"type":"text","text":label}));
                json!({"type":"text","text":text})
            }
        };
        wire.push(item);
    }
    Some(fingerprint(Value::Array(wire)))
}

#[cfg(test)]
fn matches(raw: Value, content: &Value) -> bool {
    serde_json::from_value(raw)
        .ok()
        .and_then(projection)
        .is_some_and(|expected| fingerprint(content.clone()) == expected)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verifies_order_exact_fields_and_approved_text_without_the_original_file() {
        let raw = json!([
            {"type":"text","text":"review"},
            {"type":"reviewed","uri":"file:///private.docx","name":"a \"file\".docx","text":"approved"},
            {"type":"resource_link","name":"keep","uri":"file:///keep"},
            {"type":"resource","uri":"file:///content","text":"checked","mimeType":"text/plain"},
            {"type":"audio","data":"YQ==","mimeType":"audio/wav"},
            {"type":"image","data":"Yg==","mimeType":"image/png","uri":"file:///b"}
        ]);
        let expected = json!([
            {"type":"text","text":"review"},
            {"type":"text","text":json!({"fileName":"a \"file\".docx"}).to_string()},
            {"type":"text","text":"approved"},
            {"type":"resource_link","name":"keep","uri":"file:///keep"},
            {"type":"resource","resource":{"uri":"file:///content","text":"checked","mimeType":"text/plain"}},
            {"type":"audio","data":"YQ==","mimeType":"audio/wav"},
            {"type":"image","data":"Yg==","mimeType":"image/png","uri":"file:///b"}
        ]);
        assert!(matches(raw.clone(), &expected));
        for (index, key) in [
            (0, "text"),
            (1, "text"),
            (2, "text"),
            (3, "uri"),
            (4, "resource"),
            (5, "data"),
            (6, "mimeType"),
            (6, "uri"),
            (0, "extra"),
        ] {
            let mut tampered = expected.clone();
            tampered[index][key] = json!("changed");
            assert!(!matches(raw.clone(), &tampered));
        }
        let mut reordered = expected.clone();
        reordered.as_array_mut().unwrap().swap(0, 2);
        assert!(!matches(raw.clone(), &reordered));
        assert!(!matches(raw.clone(), &raw));
        assert!(!matches(json!([]), &json!([])));
        assert!(!matches(
            json!([{"type":"text","text":"x","credential":"other"}]),
            &json!([{"type":"text","text":"x"}])
        ));
    }
}
