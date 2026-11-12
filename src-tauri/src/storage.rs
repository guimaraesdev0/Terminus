use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::json;
use sha1::{Digest, Sha1};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use uuid::Uuid;

static MIGRATED_PROJECTS: LazyLock<Mutex<HashSet<String>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

// Matches Electron's userData folder (%APPDATA%/terminus on Windows) so existing
// projects, missions, themes and settings continue working without migration.
pub fn user_data_dir() -> PathBuf {
    let base = dirs::config_dir()
        .or_else(dirs::data_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("terminus");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn harness_dir() -> PathBuf {
    user_data_dir().join("harness")
}

pub fn harness_bin_dir() -> PathBuf {
    harness_dir().join("bin")
}

pub fn harness_skill_path() -> PathBuf {
    harness_dir().join("skills").join("terminus").join("SKILL.md")
}

pub fn normalize_project_key(project_path: &str) -> String {
    let resolved = fs::canonicalize(project_path)
        .unwrap_or_else(|_| PathBuf::from(project_path))
        .to_string_lossy()
        .to_string();
    let trimmed = resolved
        .trim_start_matches(r"\\?\")
        .trim_end_matches(['\\', '/'])
        .to_string();
    if cfg!(windows) || cfg!(target_os = "macos") {
        trimmed.to_lowercase()
    } else {
        trimmed
    }
}

pub fn resolve_project_storage_dir(project_path: &str) -> Result<PathBuf, String> {
    let trimmed = project_path.trim();
    if trimmed.is_empty() {
        return Err("projectPath is required.".to_string());
    }

    let key = normalize_project_key(trimmed);
    let mut hasher = Sha1::new();
    hasher.update(key.as_bytes());
    let full_hash = format!("{:x}", hasher.finalize());
    let short_hash = &full_hash[..12];

    let base_name = Path::new(trimmed)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "project".to_string());

    let mut slug: String = base_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect();
    if slug.len() > 40 {
        slug.truncate(40);
    }
    if slug.trim_matches('-').is_empty() {
        slug = "project".to_string();
    }

    let storage_dir = user_data_dir()
        .join("projects")
        .join(format!("{}-{}", slug, short_hash));

    let mut migrated = MIGRATED_PROJECTS.lock().unwrap();
    if !migrated.contains(&key) {
        migrated.insert(key);
        drop(migrated);
        prepare_storage_dir(trimmed, &storage_dir);
    }

    Ok(storage_dir)
}

fn prepare_storage_dir(project_path: &str, storage_dir: &Path) {
    let is_new = !storage_dir.exists();
    let _ = fs::create_dir_all(storage_dir);
    let _ = write_json_atomic(
        &storage_dir.join("project.json"),
        &json!({ "projectPath": project_path }),
    );

    if is_new {
        migrate_legacy_terminus_folder(project_path, storage_dir);
    }

    let project_agents = storage_dir.join("agents.json");
    let global_agents = user_data_dir().join("agents.json");
    if !project_agents.exists() && global_agents.exists() {
        let _ = fs::copy(&global_agents, &project_agents);
    }
}

fn migrate_legacy_terminus_folder(project_path: &str, storage_dir: &Path) {
    let legacy = Path::new(project_path).join(".terminus");
    if !legacy.exists() {
        return;
    }

    let files = [
        (
            legacy.join("state").join("active-mission.json"),
            storage_dir.join("state").join("active-mission.json"),
        ),
        (
            legacy.join("state").join("runtime-session.json"),
            storage_dir.join("state").join("runtime-session.json"),
        ),
        (legacy.join("agents.json"), storage_dir.join("agents.json")),
    ];

    for (src, dst) in files {
        if src.exists() && !dst.exists() {
            if let Some(parent) = dst.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::copy(&src, &dst);
        }
    }

    let legacy_missions = legacy.join("missions");
    let target_missions = storage_dir.join("missions");
    if legacy_missions.is_dir() {
        let _ = fs::create_dir_all(&target_missions);
        if let Ok(entries) = fs::read_dir(&legacy_missions) {
            for entry in entries.flatten() {
                let dst = target_missions.join(entry.file_name());
                if !dst.exists() {
                    let _ = fs::copy(entry.path(), dst);
                }
            }
        }
    }
}

pub fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp_path = path.with_extension(format!("{}.{}.tmp", std::process::id(), Uuid::new_v4()));
    let content = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp_path, format!("{}\n", content)).map_err(|e| e.to_string())?;
    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        e.to_string()
    })
}

pub fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}
