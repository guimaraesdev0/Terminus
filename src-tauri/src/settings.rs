use crate::storage::{
    read_json, resolve_project_storage_dir, user_data_dir, write_json_atomic,
};
use chrono::Utc;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use sysinfo::{Pid, ProcessesToUpdate, System};

pub fn default_app_settings() -> Value {
    json!({
        "schemaVersion": 1,
        "language": "en",
        "onboarding": {
            "status": "pending",
            "firstSeenAt": null,
            "finishedAt": null
        },
        "notifications": {
            "enabled": true,
            "missionCompleted": true,
            "missionFailed": true,
            "notifyWhenFocused": false
        },
        "behavior": {
            "minimizeToClose": true
        },
        "speech": {
            "provider": "local",
            "modelSize": "base",
            "language": "pt-BR",
            "deviceId": ""
        },
        "hotkeys": {}
    })
}

pub fn get_settings() -> Value {
    let path = user_data_dir().join("settings.json");
    let raw: Value = match read_json(&path) {
        Ok(val) => val,
        Err(_) => return default_app_settings(),
    };
    normalize_settings(&raw)
}

pub fn normalize_settings(raw: &Value) -> Value {
    let defaults = default_app_settings();
    let Some(obj) = raw.as_object() else {
        return defaults;
    };

    let lang = obj
        .get("language")
        .and_then(|v| v.as_str())
        .filter(|&l| l == "pt-BR" || l == "en")
        .unwrap_or("en");

    let merge_section = |section: &str| -> Value {
        let mut base = defaults[section].as_object().cloned().unwrap_or_default();
        if let Some(patch_obj) = obj.get(section).and_then(|v| v.as_object()) {
            for (k, v) in patch_obj {
                base.insert(k.clone(), v.clone());
            }
        }
        Value::Object(base)
    };

    json!({
        "schemaVersion": 1,
        "language": lang,
        "onboarding": merge_section("onboarding"),
        "notifications": merge_section("notifications"),
        "behavior": merge_section("behavior"),
        "speech": merge_section("speech"),
        "hotkeys": merge_section("hotkeys")
    })
}

pub fn update_settings(patch: &Value) -> Result<Value, String> {
    let mut current = get_settings();
    if let (Some(curr_obj), Some(patch_obj)) = (current.as_object_mut(), patch.as_object()) {
        for (key, val) in patch_obj {
            if let (Some(existing_sub), Some(patch_sub)) = (
                curr_obj.get_mut(key).and_then(|v| v.as_object_mut()),
                val.as_object(),
            ) {
                for (sk, sv) in patch_sub {
                    existing_sub.insert(sk.clone(), sv.clone());
                }
            } else {
                curr_obj.insert(key.clone(), val.clone());
            }
        }
    }
    let normalized = normalize_settings(&current);
    write_json_atomic(&user_data_dir().join("settings.json"), &normalized)?;
    Ok(normalized)
}

pub fn default_theme() -> Value {
    json!({
        "name": "Dark",
        "colors": {
            "bg": "#181818",
            "panel": "#1e1e1e",
            "line": "#2b2b2b",
            "line-2": "#383838",
            "line-soft": "#242424",
            "fg": "#e6e6e6",
            "fg-mid": "#8a8a8a",
            "fg-dim": "#555555",
            "fg-faint": "#333333",
            "accent": "#a78bfa",
            "accent-dim": "rgba(167, 139, 250, 0.55)",
            "accent-ghost": "rgba(167, 139, 250, 0.12)",
            "ok": "#6ee7b7",
            "warn": "#fcd34d",
            "err": "#fda4af"
        },
        "fonts": {
            "mono": "\"JetBrains Mono\", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
        },
        "settings": {
            "dotGrid": false
        },
        "terminal": {
            "fontFamily": "\"JetBrains Mono\", \"MesloLGS NF\", \"Fira Code\", ui-monospace, SFMono-Regular, monospace",
            "fontSize": 12
        }
    })
}

pub fn get_theme() -> Value {
    let path = user_data_dir().join("theme.json");
    if !path.exists() {
        let theme = default_theme();
        let _ = write_json_atomic(&path, &theme);
        return theme;
    }

    match read_json::<Value>(&path) {
        Ok(mut theme) => {
            if theme.get("terminal").is_none() {
                if let Some(obj) = theme.as_object_mut() {
                    obj.insert(
                        "terminal".to_string(),
                        json!({
                            "fontFamily": "\"JetBrains Mono\", \"MesloLGS NF\", \"Fira Code\", ui-monospace, SFMono-Regular, monospace",
                            "fontSize": 12
                        }),
                    );
                }
                let _ = write_json_atomic(&path, &theme);
            }
            theme
        }
        Err(_) => default_theme(),
    }
}

pub fn save_theme(theme: &Value) -> bool {
    let path = user_data_dir().join("theme.json");
    write_json_atomic(&path, theme).is_ok()
}

pub fn get_system_fonts() -> Vec<String> {
    let mut fonts = BTreeSet::new();
    for fallback in [
        "JetBrains Mono",
        "Fira Code",
        "Cascadia Code",
        "Cascadia Mono",
        "Consolas",
        "Courier New",
        "Lucida Console",
        "MesloLGS NF",
    ] {
        fonts.insert(fallback.to_string());
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(output) = Command::new("reg")
            .args([
                "query",
                r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
            ])
            .output()
        {
            let text = String::from_utf8_lossy(&output.stdout);
            for line in text.lines() {
                if let Some(idx) = line.find("REG_SZ") {
                    let name_part = line[..idx].trim();
                    let cleaned = name_part
                        .split(" (")
                        .next()
                        .unwrap_or(name_part)
                        .trim();
                    if !cleaned.is_empty() && !cleaned.starts_with("HKEY_") {
                        fonts.insert(cleaned.to_string());
                    }
                }
            }
        }
    }

    fonts.into_iter().collect()
}

pub fn get_recent_projects() -> Value {
    let path = user_data_dir().join("recent-projects.json");
    read_json(&path).unwrap_or_else(|_| json!({ "recent": null, "history": [] }))
}

pub fn save_recent_project(project: &Value) -> Value {
    let path = user_data_dir().join("recent-projects.json");
    let mut config = get_recent_projects();
    let Some(pt) = project.get("pt").and_then(|v| v.as_str()) else {
        return json!({ "success": false, "error": "Missing project path" });
    };

    let normalized_pt = Path::new(pt).to_string_lossy().to_string();
    let mut cleaned = project.clone();
    if let Some(obj) = cleaned.as_object_mut() {
        obj.insert("pt".to_string(), Value::String(normalized_pt.clone()));
        if obj.get("id").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
            obj.insert(
                "id".to_string(),
                Value::String(Utc::now().timestamp_millis().to_string()),
            );
        }
    }

    let mut history: Vec<Value> = config
        .get("history")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|item| {
            item.get("pt")
                .and_then(|v| v.as_str())
                .map(|p| Path::new(p).to_string_lossy() != normalized_pt)
                .unwrap_or(false)
        })
        .collect();

    history.insert(0, cleaned.clone());
    history.truncate(5);

    config = json!({
        "recent": cleaned,
        "history": history
    });

    match write_json_atomic(&path, &config) {
        Ok(()) => json!({ "success": true, "config": config }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

pub fn check_project_directory(project_path: &str) -> Value {
    if project_path.trim().is_empty() {
        return json!({ "exists": false, "error": "Folder not found." });
    }
    let path = Path::new(project_path);
    if !path.exists() {
        return json!({ "exists": false, "error": "Folder not found." });
    }
    if !path.is_dir() {
        return json!({ "exists": false, "error": "Path is not a folder." });
    }
    json!({ "exists": true })
}

pub fn list_directory_files(project_path: &str) -> Vec<String> {
    let Ok(entries) = fs::read_dir(project_path) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect()
}

pub fn select_directory() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

pub fn open_project_folder(project_path: &str) -> Value {
    let path = Path::new(project_path);
    if !path.exists() {
        return json!({ "success": false, "error": "Path does not exist" });
    }
    match open_path_in_os(project_path) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

pub fn open_external_url(url: &str) -> Value {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return json!({ "success": false, "error": "Invalid URL" });
    }
    match open_path_in_os(url) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

pub fn open_feedback_portal(kind: &str, crash_id: Option<&str>) -> bool {
    if kind != "bug" && kind != "suggestion" && kind != "portal" {
        return false;
    }
    let base = "https://terminusdev.app/feedback";
    let url = if kind == "portal" {
        base.to_string()
    } else {
        let feedback_type = if kind == "suggestion" { "suggestion" } else { "bug" };
        let campaign = if crash_id.is_some() { "crash" } else { "feedback" };
        let mut built = format!(
            "{}?type={}&utm_source=terminus&utm_medium=desktop&utm_campaign={}",
            base, feedback_type, campaign
        );
        if let Some(cid) = crash_id {
            if cid.starts_with("TRM-") {
                built.push_str(&format!("&crash_id={}", cid));
            }
        }
        built
    };
    open_path_in_os(&url).is_ok()
}

fn open_path_in_os(target: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn get_system_info() -> Value {
    let platform = if cfg!(target_os = "windows") {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    };
    let arch = if cfg!(target_arch = "x86_64") {
        "x64"
    } else if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        std::env::consts::ARCH
    };

    json!({
        "platform": platform,
        "arch": arch,
        "appName": "Terminus",
        "releaseChannel": "stable",
        "release": System::os_version().unwrap_or_else(|| "unknown".to_string()),
        "tauri": "2.0"
    })
}

pub fn get_memory_usage() -> Value {
    let mut sys = System::new();
    sys.refresh_memory();
    let pid = Pid::from_u32(std::process::id());
    sys.refresh_processes(ProcessesToUpdate::Some(&[pid]));

    let total = sys.total_memory();
    let free = sys.available_memory();
    let used = total.saturating_sub(free);
    let app_mem = sys.process(pid).map(|p| p.memory()).unwrap_or(0);

    json!({
        "total": total,
        "free": free,
        "used": used,
        "app": app_mem
    })
}

pub fn persist_crash_report(raw: &Value) -> Value {
    let dir = user_data_dir().join("crash-reports");
    let _ = fs::create_dir_all(&dir);
    let id = raw
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("TRM-CRASH");
    let created = Utc::now().to_rfc3339().replace([':', '.'], "-");
    let file_path = dir.join(format!("{}-{}.json", created, id));
    match write_json_atomic(&file_path, raw) {
        Ok(()) => json!({ "success": true, "path": file_path.to_string_lossy() }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

pub fn load_runtime_session(project_path: &str) -> Result<Option<Value>, String> {
    let storage_dir = resolve_project_storage_dir(project_path)?;
    let file_path = storage_dir.join("state").join("runtime-session.json");
    if !file_path.exists() {
        return Ok(None);
    }
    let doc: Value = read_json(&file_path)?;
    Ok(doc.get("session").cloned())
}

pub fn save_runtime_session(project_path: &str, session: &Value) -> Result<(), String> {
    let storage_dir = resolve_project_storage_dir(project_path)?;
    let file_path = storage_dir.join("state").join("runtime-session.json");
    let resolved = fs::canonicalize(project_path)
        .unwrap_or_else(|_| PathBuf::from(project_path))
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string();
    let doc = json!({
        "schemaVersion": 1,
        "projectPath": resolved,
        "updatedAt": Utc::now().to_rfc3339(),
        "session": session
    });
    write_json_atomic(&file_path, &doc)
}
