use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

static BROWSER_SETTINGS: LazyLock<Mutex<HashMap<String, Value>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static NETWORK_ENTRIES: LazyLock<Mutex<HashMap<String, Vec<Value>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn default_browser_settings() -> Value {
    json!({
        "proxyMode": "system",
        "proxyRules": "",
        "proxyBypassRules": "",
        "userAgent": ""
    })
}

pub fn configure_browser(panel_id: &str, input: Option<&Value>) -> Result<Value, String> {
    if panel_id.is_empty()
        || !panel_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("Invalid browser panel id.".to_string());
    }
    let mut base = default_browser_settings();
    if let (Some(base_obj), Some(in_obj)) = (base.as_object_mut(), input.and_then(|v| v.as_object()))
    {
        for (k, v) in in_obj {
            base_obj.insert(k.clone(), v.clone());
        }
    }
    BROWSER_SETTINGS
        .lock()
        .unwrap()
        .insert(panel_id.to_string(), base.clone());
    Ok(base)
}

pub fn detach_browser_panel(panel_id: &str) {
    NETWORK_ENTRIES.lock().unwrap().remove(panel_id);
}

pub fn record_network_entry(panel_id: &str, entry: Value) {
    let mut map = NETWORK_ENTRIES.lock().unwrap();
    let list = map.entry(panel_id.to_string()).or_default();
    if list.len() >= 1000 {
        list.remove(0);
    }
    list.push(entry);
}

pub fn list_network(
    panel_id: &str,
    limit: Option<usize>,
    filter: Option<&str>,
    failed_only: bool,
    clear: bool,
) -> Value {
    let mut map = NETWORK_ENTRIES.lock().unwrap();
    let entries = map.entry(panel_id.to_string()).or_default();
    let needle = filter.map(|f| f.to_lowercase());
    let max_items = limit.unwrap_or(100).clamp(1, 500);

    let filtered: Vec<Value> = entries
        .iter()
        .filter(|item| {
            if failed_only && !item.get("failed").and_then(|v| v.as_bool()).unwrap_or(false) {
                return false;
            }
            if let Some(ref n) = needle {
                let url = item
                    .get("url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_lowercase();
                let method = item
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_lowercase();
                if !url.contains(n) && !method.contains(n) {
                    return false;
                }
            }
            true
        })
        .cloned()
        .collect();

    let total = entries.len();
    if clear {
        entries.clear();
    }
    let start = filtered.len().saturating_sub(max_items);
    json!({
        "panelId": panel_id,
        "attached": true,
        "total": total,
        "requests": &filtered[start..]
    })
}

pub fn get_request(panel_id: &str, request_id: &str) -> Result<Value, String> {
    let map = NETWORK_ENTRIES.lock().unwrap();
    let Some(entries) = map.get(panel_id) else {
        return Err(format!("Request not found: {}", request_id));
    };
    entries
        .iter()
        .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(request_id))
        .cloned()
        .ok_or_else(|| format!("Request not found: {}", request_id))
}
