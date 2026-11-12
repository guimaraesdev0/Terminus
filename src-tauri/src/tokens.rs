use crate::storage::{
    normalize_project_key, read_json, resolve_project_storage_dir, write_json_atomic,
};
use chrono::{Datelike, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveNodeRegistration {
    pub node_id: String,
    pub node_name: String,
    pub role: String,
    pub provider: String,
    pub project_path: String,
    pub command: Option<String>,
    pub session_id: Option<String>,
    pub status: String,
}

static ACTIVE_NODES: LazyLock<Mutex<HashMap<String, ActiveNodeRegistration>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static PROJECT_CACHE: LazyLock<Mutex<HashMap<String, Value>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn empty_project_usage(project_path: &str) -> Value {
    json!({
        "projectPath": project_path,
        "totalTokens": 0,
        "inputTokens": 0,
        "outputTokens": 0,
        "cachedTokens": 0,
        "cachedReadTokens": 0,
        "cachedWriteTokens": 0,
        "reasoningTokens": 0,
        "nodes": {},
        "byProvider": {},
        "lastUpdated": Utc::now().timestamp_millis()
    })
}

fn load_usage_from_file(project_path: &str) -> Value {
    let Ok(storage_dir) = resolve_project_storage_dir(project_path) else {
        return empty_project_usage(project_path);
    };
    let usage_file = storage_dir.join("usage.json");
    if let Ok(parsed) = read_json::<Value>(&usage_file) {
        return json!({
            "projectPath": project_path,
            "totalTokens": parsed.get("totalTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            "inputTokens": parsed.get("inputTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            "outputTokens": parsed.get("outputTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            "cachedTokens": parsed.get("cachedTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            "cachedReadTokens": parsed.get("cachedReadTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            "cachedWriteTokens": parsed.get("cachedWriteTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            "reasoningTokens": parsed.get("reasoningTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            "nodes": parsed.get("nodes").cloned().unwrap_or_else(|| json!({})),
            "byProvider": parsed.get("byProvider").cloned().unwrap_or_else(|| json!({})),
            "lastUpdated": parsed.get("lastUpdated").and_then(|v| v.as_i64()).unwrap_or_else(|| Utc::now().timestamp_millis())
        });
    }
    empty_project_usage(project_path)
}

fn save_usage_to_file(project_path: &str, usage: &Value) {
    if let Ok(storage_dir) = resolve_project_storage_dir(project_path) {
        let _ = write_json_atomic(&storage_dir.join("usage.json"), usage);
    }
}

pub fn get_project_usage(project_path: &str) -> Value {
    let key = normalize_project_key(project_path);
    let mut cache = PROJECT_CACHE.lock().unwrap();
    let mut usage = cache
        .entry(key)
        .or_insert_with(|| load_usage_from_file(project_path))
        .clone();

    // Refresh any active nodes belonging to this project before returning.
    let nodes: Vec<ActiveNodeRegistration> = ACTIVE_NODES
        .lock()
        .unwrap()
        .values()
        .filter(|n| normalize_project_key(&n.project_path) == normalize_project_key(project_path))
        .cloned()
        .collect();

    let mut changed = false;
    for node in nodes {
        if let Some((in_tok, out_tok, cache_r, cache_w, reason_tok, last_ctx, model)) =
            harvest_node_tokens(&node)
        {
            let total = in_tok + out_tok + reason_tok;
            let cached = cache_r + cache_w;
            if let Some(nodes_map) = usage.get_mut("nodes").and_then(|v| v.as_object_mut()) {
                nodes_map.insert(
                    node.node_id.clone(),
                    json!({
                        "nodeId": node.node_id,
                        "nodeName": node.node_name,
                        "role": node.role,
                        "provider": node.provider,
                        "model": model,
                        "inputTokens": in_tok,
                        "outputTokens": out_tok,
                        "cachedTokens": cached,
                        "cachedReadTokens": cache_r,
                        "cachedWriteTokens": cache_w,
                        "reasoningTokens": reason_tok,
                        "lastContextTokens": last_ctx,
                        "totalTokens": total,
                        "status": node.status,
                        "lastUpdated": Utc::now().timestamp_millis()
                    }),
                );
                changed = true;
            }
        }
    }

    if changed {
        recalculate_summary(&mut usage);
        cache.insert(normalize_project_key(project_path), usage.clone());
        save_usage_to_file(project_path, &usage);
    }

    usage
}

pub fn reset_project_usage(project_path: &str) -> Value {
    let key = normalize_project_key(project_path);
    let empty = empty_project_usage(project_path);
    PROJECT_CACHE.lock().unwrap().insert(key, empty.clone());
    save_usage_to_file(project_path, &empty);
    empty
}

pub fn register_node(reg: ActiveNodeRegistration) {
    ACTIVE_NODES
        .lock()
        .unwrap()
        .insert(reg.node_id.clone(), reg);
}

pub fn update_node_session(node_id: &str, session_id: &str) {
    if let Some(node) = ACTIVE_NODES.lock().unwrap().get_mut(node_id) {
        node.session_id = Some(session_id.to_string());
    }
}

pub fn update_node_status(node_id: &str, status: &str) {
    if let Some(node) = ACTIVE_NODES.lock().unwrap().get_mut(node_id) {
        node.status = status.to_string();
    }
}

pub fn register_panels_from_session(project_path: &str, session: &Value) {
    let Some(panels) = session.get("panels").and_then(|v| v.as_array()) else {
        return;
    };
    for panel in panels {
        if panel.get("type").and_then(|v| v.as_str()) != Some("shell") {
            continue;
        }
        let Some(meta) = panel.get("metadata") else {
            continue;
        };
        let Some(provider) = meta.get("agent_provider").and_then(|v| v.as_str()) else {
            continue;
        };
        let id = panel
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if id.is_empty() {
            continue;
        }
        let name = panel
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(&id)
            .to_string();
        let role = meta
            .get("runtime_role")
            .and_then(|v| v.as_str())
            .unwrap_or("worker")
            .to_string();
        let command = meta
            .get("agent_command")
            .or_else(|| meta.get("initial_command"))
            .and_then(|v| v.as_str())
            .map(ToString::to_string);
        let session_id = meta
            .get("agent_session_id")
            .and_then(|v| v.as_str())
            .map(ToString::to_string);
        let status = if panel.get("status").and_then(|v| v.as_str()) == Some("run") {
            "running"
        } else {
            "idle"
        };
        register_node(ActiveNodeRegistration {
            node_id: id,
            node_name: name,
            role,
            provider: provider.to_string(),
            project_path: project_path.to_string(),
            command,
            session_id,
            status: status.to_string(),
        });
    }
}

fn recalculate_summary(usage: &mut Value) {
    let mut sum_in = 0u64;
    let mut sum_out = 0u64;
    let mut sum_cr = 0u64;
    let mut sum_cw = 0u64;
    let mut sum_reason = 0u64;
    let mut by_provider: HashMap<String, Value> = HashMap::new();

    if let Some(nodes) = usage.get("nodes").and_then(|v| v.as_object()) {
        for node in nodes.values() {
            let in_t = node.get("inputTokens").and_then(|v| v.as_u64()).unwrap_or(0);
            let out_t = node.get("outputTokens").and_then(|v| v.as_u64()).unwrap_or(0);
            let cr_t = node
                .get("cachedReadTokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let cw_t = node
                .get("cachedWriteTokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let r_t = node
                .get("reasoningTokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let tot_t = node.get("totalTokens").and_then(|v| v.as_u64()).unwrap_or(0);
            let prov = node
                .get("provider")
                .and_then(|v| v.as_str())
                .unwrap_or("custom");
            let model = node
                .get("model")
                .and_then(|v| v.as_str())
                .unwrap_or("custom-agent");

            sum_in += in_t;
            sum_out += out_t;
            sum_cr += cr_t;
            sum_cw += cw_t;
            sum_reason += r_t;

            let p_key = prov.to_lowercase();
            let entry = by_provider.entry(p_key).or_insert_with(|| {
                json!({
                    "provider": prov,
                    "model": model,
                    "nodeCount": 0,
                    "inputTokens": 0,
                    "outputTokens": 0,
                    "cachedTokens": 0,
                    "cachedReadTokens": 0,
                    "cachedWriteTokens": 0,
                    "reasoningTokens": 0,
                    "totalTokens": 0
                })
            });
            if let Some(obj) = entry.as_object_mut() {
                let inc = |k: &str, d: u64, o: &mut serde_json::Map<String, Value>| {
                    let cur = o.get(k).and_then(|v| v.as_u64()).unwrap_or(0);
                    o.insert(k.to_string(), json!(cur + d));
                };
                inc("nodeCount", 1, obj);
                inc("inputTokens", in_t, obj);
                inc("outputTokens", out_t, obj);
                inc("cachedReadTokens", cr_t, obj);
                inc("cachedWriteTokens", cw_t, obj);
                inc("cachedTokens", cr_t + cw_t, obj);
                inc("reasoningTokens", r_t, obj);
                inc("totalTokens", tot_t, obj);
            }
        }
    }

    if let Some(obj) = usage.as_object_mut() {
        obj.insert("inputTokens".to_string(), json!(sum_in));
        obj.insert("outputTokens".to_string(), json!(sum_out));
        obj.insert("cachedReadTokens".to_string(), json!(sum_cr));
        obj.insert("cachedWriteTokens".to_string(), json!(sum_cw));
        obj.insert("cachedTokens".to_string(), json!(sum_cr + sum_cw));
        obj.insert("reasoningTokens".to_string(), json!(sum_reason));
        obj.insert("totalTokens".to_string(), json!(sum_in + sum_out + sum_reason));
        obj.insert("byProvider".to_string(), json!(by_provider));
        obj.insert("lastUpdated".to_string(), json!(Utc::now().timestamp_millis()));
    }
}

fn harvest_node_tokens(
    node: &ActiveNodeRegistration,
) -> Option<(u64, u64, u64, u64, u64, u64, String)> {
    match node.provider.to_lowercase().as_str() {
        "claude" => harvest_claude(node),
        "codex" => harvest_codex(node),
        "antigravity" => harvest_antigravity(node),
        _ => None,
    }
}

fn harvest_claude(
    node: &ActiveNodeRegistration,
) -> Option<(u64, u64, u64, u64, u64, u64, String)> {
    let config_dir = std::env::var("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".claude")
        });
    let resolved = fs::canonicalize(&node.project_path)
        .unwrap_or_else(|_| PathBuf::from(&node.project_path))
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string();
    let slug: String = resolved
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let dir = config_dir.join("projects").join(slug);
    let sid = node.session_id.as_ref()?;
    let file = dir.join(format!("{}.jsonl", sid));
    let content = fs::read_to_string(file).ok()?;

    let mut total_in = 0u64;
    let mut total_out = 0u64;
    let mut total_cr = 0u64;
    let mut total_cw = 0u64;
    let mut last_ctx = 0u64;
    let mut model = "claude-opus-5".to_string();

    for line in content.lines() {
        let Ok(entry) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if let Some(msg) = entry.get("message") {
            if let Some(m) = msg.get("model").and_then(|v| v.as_str()) {
                if m != "<synthetic>" {
                    model = m.to_string();
                }
            }
            if let Some(u) = msg.get("usage") {
                let in_t = u.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
                let out_t = u.get("output_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
                let cr = u
                    .get("cache_read_input_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let cw = u
                    .get("cache_creation_input_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                total_in += in_t;
                total_out += out_t;
                total_cr += cr;
                total_cw += cw;
                last_ctx = in_t + cr + cw;
            }
        }
    }
    Some((total_in, total_out, total_cr, total_cw, 0, last_ctx, model))
}

fn harvest_codex(
    node: &ActiveNodeRegistration,
) -> Option<(u64, u64, u64, u64, u64, u64, String)> {
    let sid = node.session_id.as_ref()?;
    let root = std::env::var("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".codex")
        })
        .join("sessions");
    let now = Utc::now();
    let dir = root.join(format!(
        "{:04}/{:02}/{:02}",
        now.year(),
        now.month(),
        now.day()
    ));
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.contains(sid) || !name.ends_with(".jsonl") {
            continue;
        }
        let content = fs::read_to_string(entry.path()).ok()?;
        let mut model = "gpt-6.1-sol".to_string();
        let mut total_usage: Option<Value> = None;
        for line in content.lines() {
            if let Ok(item) = serde_json::from_str::<Value>(line) {
                if let Some(m) = item
                    .get("payload")
                    .and_then(|p| p.get("model"))
                    .and_then(|v| v.as_str())
                {
                    model = m.to_string();
                }
                if item
                    .get("payload")
                    .and_then(|p| p.get("type"))
                    .and_then(|v| v.as_str())
                    == Some("token_count")
                {
                    if let Some(tu) = item
                        .get("payload")
                        .and_then(|p| p.get("info"))
                        .and_then(|i| i.get("total_token_usage"))
                    {
                        total_usage = Some(tu.clone());
                    }
                }
            }
        }
        let tu = total_usage?;
        let raw_in = tu.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
        let cached_in = tu
            .get("cached_input_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let cache_w = tu
            .get("cache_write_input_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let out_t = tu
            .get("output_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let reason_t = tu
            .get("reasoning_output_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let uncached = raw_in.saturating_sub(cached_in + cache_w);
        return Some((uncached, out_t, cached_in, cache_w, reason_t, raw_in, model));
    }
    None
}

fn harvest_antigravity(
    node: &ActiveNodeRegistration,
) -> Option<(u64, u64, u64, u64, u64, u64, String)> {
    let sid = node.session_id.as_ref()?;
    let file = dirs::home_dir()?
        .join(".gemini")
        .join("antigravity-cli")
        .join("brain")
        .join(sid)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    let content = fs::read_to_string(file).ok()?;
    let mut total_in = 0u64;
    let mut total_out = 0u64;
    let mut total_cr = 0u64;
    let mut last_ctx = 0u64;
    for line in content.lines() {
        let Ok(entry) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if entry.get("type").and_then(|v| v.as_str()) == Some("PLANNER_RESPONSE") {
            let in_t = entry
                .get("input_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let out_t = entry
                .get("output_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let cr = entry
                .get("cache_read_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            total_in += in_t;
            total_out += out_t;
            total_cr += cr;
            last_ctx = in_t + out_t + cr;
        }
    }
    Some((
        total_in,
        total_out,
        total_cr,
        0,
        0,
        last_ctx,
        "Antigravity".to_string(),
    ))
}
