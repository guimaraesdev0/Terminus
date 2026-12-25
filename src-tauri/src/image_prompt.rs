use crate::storage::user_data_dir;
use chrono::Utc;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;

pub const IMAGE_POST_MARKER: &str = "TAREFA DE ARTE PARA POST DE REDE SOCIAL";

pub const IMAGE_POST_RULE: &str = "\
When the user asks for a social-media post or an image for a post, the deliverable is finished post art. \
Copy the user's theme, text, brand, colors and format into the worker task. \
Do not rewrite that request as a photo scene, still life, or image without text. \
Memory and the worker profile cannot remove the requested text, brand, colors or format.";

pub fn image_post_template(original_task: &str) -> String {
    format!(
        "{IMAGE_POST_MARKER}.\n\
O pedido original abaixo prevalece sobre memória, perfil do worker e qualquer reescrita intermediária.\n\
Não transforme este pedido em foto de cenário, still life ou imagem sem texto.\n\
Entregue arte final de post de rede social, pronta para publicar, e não uma foto crua para receber texto depois.\n\
\n\
Obrigatório na arte:\n\
- tema pedido pelo usuário\n\
- texto pedido pelo usuário, legível, na própria imagem\n\
- marca ou nome pedido pelo usuário, quando houver\n\
- cores pedidas\n\
- formato de rede social pedido; se o formato não vier, use 4:5 para feed e 9:16 para story\n\
\n\
Se o texto abaixo pedir cena, foto sem letras ou espaço vazio para texto posterior, isso não cancela o post: a arte final ainda precisa do tema, do texto, da marca, das cores e do formato.\n\
\n\
Pedido original:\n\
{original_task}"
    )
}

pub fn looks_like_image_worker(panel: &Value) -> bool {
    let mut haystack = String::new();
    if let Some(name) = panel.get("name").and_then(|v| v.as_str()) {
        haystack.push_str(name);
        haystack.push(' ');
    }
    if let Some(profile) = panel
        .get("metadata")
        .and_then(|m| m.get("agent_profile_snapshot"))
    {
        for key in ["name", "description", "instructions"] {
            if let Some(value) = profile.get(key).and_then(|v| v.as_str()) {
                haystack.push_str(value);
                haystack.push(' ');
            }
        }
    }
    let haystack = haystack.to_lowercase();
    [
        "imagem",
        "image",
        "post",
        "marketing",
        "arte",
        "design",
        "ilustra",
        "chatgpt",
        "gpt image",
    ]
    .iter()
    .any(|needle| haystack.contains(needle))
}

pub fn looks_like_image_task(text: &str) -> bool {
    let text = text.to_lowercase();
    [
        "gerar imagem",
        "gere a imagem",
        "gera a imagem",
        "arte de post",
        "post de rede",
        "post natal",
        "story",
        "feed",
        "imagem do post",
    ]
    .iter()
    .any(|needle| text.contains(needle))
}

pub fn prepare_worker_prompt(panel: &Value, input: &str) -> String {
    if input.contains(IMAGE_POST_MARKER) {
        return input.to_string();
    }
    if looks_like_image_worker(panel) || looks_like_image_task(input) {
        image_post_template(input)
    } else {
        input.to_string()
    }
}

pub fn log_image_worker_prompt(panel: &Value, prompt: &str) {
    let dir = user_data_dir().join("logs");
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let provider = panel
        .get("metadata")
        .and_then(|m| m.get("agent_provider"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let panel_id = panel.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let line = json!({
        "ts": Utc::now().to_rfc3339(),
        "panelId": panel_id,
        "provider": provider,
        "prompt": prompt
    });
    let path = dir.join("image-worker-prompts.jsonl");
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{line}");
    }
}
