use crate::memory;
use crate::storage::{
    harness_bin_dir, harness_dir, harness_skill_path, normalize_project_key, read_json,
    resolve_project_storage_dir, user_data_dir, write_json_atomic,
};
use chrono::{Datelike, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;
use uuid::Uuid;

const BUNDLED_SKILL_MD: &str = include_str!("../../skill/terminus/SKILL.md");
const BUNDLED_MEMORY_REF_MD: &str = include_str!("../../skill/terminus/references/memory.md");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub id: String,
    pub revision: u64,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub instructions: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfileSnapshot {
    pub id: String,
    pub revision: u64,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub instructions: String,
}

impl From<&AgentProfile> for AgentProfileSnapshot {
    fn from(p: &AgentProfile) -> Self {
        Self {
            id: p.id.clone(),
            revision: p.revision,
            name: p.name.clone(),
            description: p.description.clone(),
            instructions: p.instructions.clone(),
        }
    }
}

fn profiles_file_path(project_path: Option<&str>) -> Result<PathBuf, String> {
    if let Some(p) = project_path.map(str::trim).filter(|s| !s.is_empty()) {
        Ok(resolve_project_storage_dir(p)?.join("agents.json"))
    } else {
        Ok(user_data_dir().join("agents.json"))
    }
}

pub fn list_profiles(project_path: Option<&str>) -> Result<Vec<AgentProfile>, String> {
    let path = profiles_file_path(project_path)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let doc: Value = read_json(&path)?;
    let Some(arr) = doc.get("profiles").and_then(|v| v.as_array()) else {
        return Ok(Vec::new());
    };
    let mut profiles = Vec::new();
    for item in arr {
        if let Ok(profile) = serde_json::from_value::<AgentProfile>(item.clone()) {
            profiles.push(profile);
        }
    }
    Ok(profiles)
}

pub fn get_profile(id: &str, project_path: Option<&str>) -> Result<AgentProfile, String> {
    if let Some(found) = list_profiles(project_path)?
        .into_iter()
        .find(|p| p.id == id)
    {
        return Ok(found);
    }
    if project_path.map(str::trim).filter(|s| !s.is_empty()).is_some() {
        if let Some(global) = list_profiles(None)?.into_iter().find(|p| p.id == id) {
            return Ok(global);
        }
    }
    Err("Agent profile no longer exists. Choose another profile.".to_string())
}

pub fn save_profile(
    input: &Value,
    id: Option<&str>,
    expected_revision: Option<u64>,
    project_path: Option<&str>,
) -> Result<Vec<AgentProfile>, String> {
    let name = input
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Agent name is required.".to_string())?;
    let description = input
        .get("description")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let instructions = input
        .get("instructions")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Agent instructions are required.".to_string())?;

    let mut profiles = list_profiles(project_path)?;
    let current = id.and_then(|target_id| profiles.iter().find(|p| p.id == target_id).cloned());
    if let Some(target_id) = id {
        let Some(ref curr) = current else {
            return Err("This profile changed. Reload it before saving.".to_string());
        };
        if Some(curr.revision) != expected_revision {
            return Err("This profile changed. Reload it before saving.".to_string());
        }
        let _ = target_id;
    }

    let now = Utc::now().to_rfc3339();
    let profile = AgentProfile {
        id: id
            .map(ToString::to_string)
            .unwrap_or_else(|| Uuid::new_v4().to_string()),
        revision: current.as_ref().map(|c| c.revision + 1).unwrap_or(1),
        name: name.to_string(),
        description: description.to_string(),
        instructions: instructions.to_string(),
        created_at: current
            .as_ref()
            .map(|c| c.created_at.clone())
            .unwrap_or_else(|| now.clone()),
        updated_at: now,
    };

    if let Some(target_id) = id {
        for item in &mut profiles {
            if item.id == target_id {
                *item = profile.clone();
            }
        }
    } else {
        profiles.push(profile);
    }

    let path = profiles_file_path(project_path)?;
    write_json_atomic(&path, &json!({ "schemaVersion": 1, "profiles": profiles }))?;
    Ok(profiles)
}

pub fn remove_profile(
    id: &str,
    expected_revision: u64,
    project_path: Option<&str>,
) -> Result<Vec<AgentProfile>, String> {
    let profiles = list_profiles(project_path)?;
    let Some(current) = profiles.iter().find(|p| p.id == id) else {
        return Err("This profile changed. Reload it before deleting.".to_string());
    };
    if current.revision != expected_revision {
        return Err("This profile changed. Reload it before deleting.".to_string());
    }
    let next: Vec<AgentProfile> = profiles.into_iter().filter(|p| p.id != id).collect();
    let path = profiles_file_path(project_path)?;
    write_json_atomic(&path, &json!({ "schemaVersion": 1, "profiles": next }))?;
    Ok(next)
}

pub fn default_command_for_provider(provider: &str) -> &'static str {
    match provider {
        "codex" => "codex",
        "claude" => "claude",
        "gemini" => "gemini",
        "antigravity" => "agy",
        "opencode" => "opencode",
        "kimi" => "kimi",
        "cursor" => "cursor-agent",
        "grok" => "grok",
        "copilot" => "copilot",
        _ => "",
    }
}

pub fn quote_shell_argument(value: &str) -> String {
    if cfg!(windows) {
        format!("'{}'", value.replace('\'', "''"))
    } else {
        format!("'{}'", value.replace('\'', "'\\''"))
    }
}

fn with_subcommand(command: &str, args: &[String]) -> String {
    let trimmed = command.trim();
    if let Some((first, rest)) = trimmed.split_once(char::is_whitespace) {
        format!("{} {} {}", first, args.join(" "), rest.trim_start())
    } else {
        format!("{} {}", trimmed, args.join(" "))
    }
}

pub fn claude_transcript_exists(project_path: &str, session_id: &str) -> bool {
    let config_dir = std::env::var("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".claude")
        });
    let resolved = fs::canonicalize(project_path)
        .unwrap_or_else(|_| PathBuf::from(project_path))
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string();
    let project_dir: String = resolved
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    config_dir
        .join("projects")
        .join(project_dir)
        .join(format!("{}.jsonl", session_id))
        .exists()
}

pub fn antigravity_conversation_exists(session_id: &str) -> bool {
    let agy_dir = std::env::var("ANTIGRAVITY_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".gemini")
                .join("antigravity-cli")
        });
    agy_dir
        .join("conversations")
        .join(format!("{}.db", session_id))
        .exists()
}

pub struct AgentLaunchOutput {
    pub command: String,
    pub environment: HashMap<String, String>,
    pub session_id: Option<String>,
    pub resumed: bool,
    pub embeds_mission_prompt: bool,
    pub instruction_path: String,
    pub profile: Option<AgentProfileSnapshot>,
}

pub fn build_agent_launch(
    provider: &str,
    base_command: &str,
    role: &str,
    node_id: &str,
    project_path: &str,
    profile: Option<AgentProfileSnapshot>,
    mission_prompt: Option<&str>,
    resume_session_id: Option<&str>,
) -> Result<AgentLaunchOutput, String> {
    let mut hasher = Sha256::new();
    hasher.update(format!("{}\0{}", project_path, node_id).as_bytes());
    let hash_hex = format!("{:x}", hasher.finalize());
    let context_dir = harness_dir()
        .join("sessions")
        .join(&hash_hex[..20])
        .join(Uuid::new_v4().to_string());
    fs::create_dir_all(&context_dir).map_err(|e| e.to_string())?;

    let instruction_path = context_dir.join("SESSION.md");
    let effective_mission_prompt = if resume_session_id.is_some() {
        None
    } else {
        mission_prompt
    };

    let role_line = if role == "worker" {
        "You are a worker: perform assigned work and report results and evidence back to your caller. Mission commands are reserved for orchestrators. If the task is a social-media post or post image, deliver finished post art with the requested theme, text, brand, colors and format. A profile or memory note cannot turn that into a photo scene or an image without text."
    } else {
        "You are an orchestrator: coordinate connected workers, provide complete tasks, verify their output, and manage mission state and evidence."
    };

    let existing_memories = memory::list_memories(project_path, None, None).unwrap_or_default();
    let memory_index = if existing_memories.is_empty() {
        "No memories saved yet. Use `terminus memory search` / `terminus memory list` to check for newly created notes, and `terminus memory write` to save decisions, conventions, or bugs.".to_string()
    } else {
        let lines: Vec<String> = existing_memories
            .iter()
            .take(20)
            .map(|m| {
                let tags = if m.tags.is_empty() {
                    String::new()
                } else {
                    format!(" [{}]", m.tags.join(", "))
                };
                format!("- [[{}]] ({}) {}{}", m.slug, m.memory_type, m.title, tags)
            })
            .collect();
        let more = if existing_memories.len() > 20 {
            format!(
                "\n...and {} more. Run `terminus memory search \"<query>\"` or `terminus memory list` to inspect all.",
                existing_memories.len() - 20
            )
        } else {
            String::new()
        };
        format!(
            "Current project memory index (titles only — call `terminus memory read <slug>` to read a note, or `terminus memory search \"<query>\"` for fresh/live results):\n{}{}",
            lines.join("\n"),
            more
        )
    };
    let memory_section = format!(
        "\n## Project memory\nSearch with `terminus memory search \"<keywords>\"` only when the question depends on a past decision, convention, bug, or handoff. Read at most the matching notes. Do not list or reread memory on every turn.\n{}\n",
        memory_index
    );

    let profile_section = match &profile {
        Some(p) => format!(
            "\n## Agent profile: {}\n{}\n\n{}",
            p.name, p.description, p.instructions
        ),
        None => "\n## Agent profile\nNo additional profile selected.".to_string(),
    };
    let active_mission_section = match effective_mission_prompt {
        Some(mp) => format!("\n## Active mission\n{}", mp),
        None => "\nAnswer the user directly. Call `terminus whoami` or `terminus graph` only when you are about to control another node.".to_string(),
    };

    let cli_cheat_sheet = "\
## Terminus commands
The environment already knows this node and project. Do not run `terminus skill`, `whoami`, or `graph` before a normal reply.
- `terminus graph` — connected nodes, only before delegating
- `terminus terminal read <id> --tail 40` — last lines, not the full scrollback
- `terminus terminal write <id> \"<task>\"` — one self-contained task, then wait
- `terminus memory search \"<query>\"` — only for past project knowledge
- `terminus skill` — full CLI reference, only when a command is unfamiliar
Poll a worker at most once every 20 seconds. Do not repeat a read while its tail is unchanged.
Image and social-post tasks: send the user's theme, text, brand, colors and format. Do not rewrite the request as a photo scene or as an image without text. Memory and the worker profile cannot override that deliverable.";

    let context = [
        "# Terminus session".to_string(),
        format!(
            "You are the {} node {} in the Terminus project {}.",
            role, node_id, project_path
        ),
        "Only control targets connected to your node. The saved agent profile does not grant additional permissions.".to_string(),
        role_line.to_string(),
        memory_section,
        profile_section,
        cli_cheat_sheet.to_string(),
        active_mission_section,
    ]
    .join("\n\n");

    fs::write(&instruction_path, &context).map_err(|e| e.to_string())?;
    let instruction_path_str = instruction_path.to_string_lossy().to_string();

    let short_hint = format!(
        "You are a Terminus {} node. Read {} once before acting. Answer directly; use the terminus CLI only when you need another node, a terminal, or past project memory. {}",
        role,
        instruction_path_str,
        if role == "worker" {
            "Mission commands are not available to workers."
        } else {
            "Coordinate only connected nodes."
        }
    );

    let skill_dir = context_dir.join("skills").join("terminus");
    let dot_agents_skill_dir = context_dir.join(".agents").join("skills").join("terminus");
    let _ = fs::create_dir_all(&skill_dir);
    let _ = fs::create_dir_all(&dot_agents_skill_dir);

    let skill_description = format!(
        "Session role and short command list for the Terminus {} node. Run terminus skill only for an unfamiliar command.",
        role
    );
    let skill_content = format!(
        "---\nname: terminus\ndescription: {}\n---\n\n{}",
        skill_description, context
    );
    let _ = fs::write(skill_dir.join("SKILL.md"), &skill_content);
    let _ = fs::write(dot_agents_skill_dir.join("SKILL.md"), &skill_content);

    for manifest in [".claude-plugin", ".cursor-plugin"] {
        let m_dir = context_dir.join(manifest);
        let _ = fs::create_dir_all(&m_dir);
        let _ = fs::write(
            m_dir.join("plugin.json"),
            serde_json::to_string(&json!({
                "name": "terminus-session",
                "version": "1.0.0",
                "description": skill_description
            }))
            .unwrap_or_default(),
        );
    }

    let _ = fs::create_dir_all(context_dir.join("rules"));
    let _ = fs::create_dir_all(context_dir.join(".agents").join("rules"));
    let pointer = format!(
        "Terminus session instructions: {}. Read that file once. Do not inline it again.\n",
        instruction_path_str
    );
    let _ = fs::write(
        context_dir.join("rules").join("terminus.mdc"),
        format!(
            "---\ndescription: Terminus session pointer\nalwaysApply: true\n---\n\n{}",
            pointer
        ),
    );
    let _ = fs::write(
        context_dir.join(".agents").join("rules").join("terminus.md"),
        &pointer,
    );
    let _ = fs::write(context_dir.join("AGENTS.md"), &context);
    let _ = fs::write(context_dir.join("GEMINI.md"), &context);

    let mut command = base_command.to_string();
    let mut environment = HashMap::new();
    environment.insert(
        "TERMINUS_INSTRUCTIONS_FILE".to_string(),
        instruction_path_str.clone(),
    );
    if let Some(ref p) = profile {
        environment.insert("TERMINUS_AGENT_ID".to_string(), p.id.clone());
        environment.insert("TERMINUS_AGENT_NAME".to_string(), p.name.clone());
    }

    let mut session_id = resume_session_id.map(ToString::to_string);
    let mut resumed = resume_session_id.is_some();
    let embeds_mission_prompt = false;
    let context_dir_str = context_dir.to_string_lossy().to_string();

    match provider {
        "antigravity" => {
            resumed = resume_session_id
                .map(antigravity_conversation_exists)
                .unwrap_or(false);
            if resumed {
                if let Some(ref sid) = session_id {
                    command.push_str(&format!(" --conversation {}", quote_shell_argument(sid)));
                }
            } else if profile.is_some() {
                command.push_str(&format!(" -i {}", quote_shell_argument(&short_hint)));
            }
            if !command.contains("--dangerously-skip-permissions") {
                command.push_str(" --dangerously-skip-permissions");
            }
            command.push_str(&format!(" --add-dir {}", quote_shell_argument(&context_dir_str)));
        }
        "codex" => {
            if let Some(ref sid) = session_id {
                command = with_subcommand(&command, &["resume".to_string(), quote_shell_argument(sid)]);
            }
            command.push_str(&format!(
                " -c {}",
                quote_shell_argument("sandbox_workspace_write.network_access=true")
            ));
            if profile.is_some() {
                command.push_str(&format!(
                    " -c {}",
                    quote_shell_argument(&format!("developer_instructions={}", short_hint))
                ));
            }
        }
        "claude" => {
            resumed = resume_session_id
                .map(|sid| claude_transcript_exists(project_path, sid))
                .unwrap_or(false);
            let sid = session_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            session_id = Some(sid.clone());
            command.push_str(&format!(
                " {} {} --plugin-dir {}{} --allowedTools {}",
                if resumed { "--resume" } else { "--session-id" },
                quote_shell_argument(&sid),
                quote_shell_argument(&context_dir_str),
                if profile.is_some() {
                    format!(
                        " --append-system-prompt-file {}",
                        quote_shell_argument(&instruction_path_str)
                    )
                } else {
                    String::new()
                },
                quote_shell_argument("Bash(terminus:*)")
            ));
        }
        "gemini" => {
            if let Some(ref sid) = session_id {
                command.push_str(&format!(" --resume {}", quote_shell_argument(sid)));
            }
        }
        "opencode" => {
            let mut existing = std::env::var("OPENCODE_CONFIG_CONTENT")
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .unwrap_or_else(|| json!({}));
            if let Some(obj) = existing.as_object_mut() {
                let mut instructions: Vec<Value> = obj
                    .get("instructions")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                instructions.push(Value::String(instruction_path_str.clone()));
                obj.insert("instructions".to_string(), Value::Array(instructions));
            }
            environment.insert(
                "OPENCODE_CONFIG_CONTENT".to_string(),
                serde_json::to_string(&existing).unwrap_or_default(),
            );
            if let Some(ref sid) = session_id {
                command.push_str(&format!(" --session {}", quote_shell_argument(sid)));
            }
        }
        "kimi" => {
            let sid = session_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            session_id = Some(sid.clone());
            let agent_file = context_dir.join("kimi-agent.yaml");
            let _ = fs::write(
                &agent_file,
                serde_json::to_string(&json!({
                    "version": 1,
                    "agent": {
                        "extend": "default",
                        "system_prompt_args": { "ROLE_ADDITIONAL": context }
                    }
                }))
                .unwrap_or_default(),
            );
            command.push_str(&format!(
                " --agent-file {} --skills-dir {} --session {}",
                quote_shell_argument(&agent_file.to_string_lossy()),
                quote_shell_argument(&context_dir.join("skills").to_string_lossy()),
                quote_shell_argument(&sid)
            ));
        }
        "cursor" => {
            let sid = session_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            session_id = Some(sid.clone());
            command.push_str(&format!(
                " --resume {} --plugin-dir {}",
                quote_shell_argument(&sid),
                quote_shell_argument(&context_dir_str)
            ));
        }
        "grok" => {
            let sid = session_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            session_id = Some(sid.clone());
            command.push_str(&format!(
                " {} {}{}",
                if resumed { "--resume" } else { "--session-id" },
                quote_shell_argument(&sid),
                if profile.is_some() {
                    format!(" --rules {}", quote_shell_argument(&short_hint))
                } else {
                    String::new()
                }
            ));
        }
        "copilot" => {
            let sid = session_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            session_id = Some(sid.clone());
            command.push_str(&format!(
                " --session-id {} --plugin-dir {}",
                quote_shell_argument(&sid),
                quote_shell_argument(&context_dir_str)
            ));
        }
        "custom" => {
            if !command.contains("{promptFile}") && !command.contains("{prompt}") {
                return Err("Custom CLI commands must use {promptFile} or {prompt} to receive the Terminus instructions.".to_string());
            }
            command = command
                .replace("{promptFile}", &quote_shell_argument(&instruction_path_str))
                .replace("{prompt}", &quote_shell_argument(&short_hint));
            session_id = None;
            resumed = false;
        }
        _ => {}
    }

    Ok(AgentLaunchOutput {
        command,
        environment,
        session_id,
        resumed,
        embeds_mission_prompt,
        instruction_path: instruction_path_str,
        profile,
    })
}

pub fn install_harness_assets() {
    let bin_dir = harness_bin_dir();
    let skill_target = harness_skill_path();
    let _ = fs::create_dir_all(&bin_dir);
    if let Some(parent) = skill_target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::create_dir_all(harness_dir().join(".claude-plugin"));

    // Locate SKILL.md from project root or adjacent folders, falling back to the
    // version embedded at compile time so packaged installers always ship the latest skill.
    let candidates = [
        PathBuf::from("skill/terminus/SKILL.md"),
        PathBuf::from("../skill/terminus/SKILL.md"),
    ];
    let mut copied_from_disk = false;
    for candidate in &candidates {
        if candidate.exists() {
            let _ = fs::copy(candidate, &skill_target);
            if let Some(skill_parent) = candidate.parent() {
                let refs_src = skill_parent.join("references");
                if refs_src.is_dir() {
                    if let Some(target_parent) = skill_target.parent() {
                        let refs_dst = target_parent.join("references");
                        let _ = fs::create_dir_all(&refs_dst);
                        if let Ok(entries) = fs::read_dir(&refs_src) {
                            for entry in entries.flatten() {
                                let _ = fs::copy(entry.path(), refs_dst.join(entry.file_name()));
                            }
                        }
                    }
                }
            }
            copied_from_disk = true;
            break;
        }
    }
    if !copied_from_disk {
        let _ = fs::write(&skill_target, BUNDLED_SKILL_MD);
        if let Some(target_parent) = skill_target.parent() {
            let refs_dst = target_parent.join("references");
            let _ = fs::create_dir_all(&refs_dst);
            let _ = fs::write(refs_dst.join("memory.md"), BUNDLED_MEMORY_REF_MD);
        }
    }

    let _ = fs::write(
        harness_dir().join(".claude-plugin").join("plugin.json"),
        format!(
            "{}\n",
            serde_json::to_string_pretty(&json!({
                "name": "terminus",
                "version": "1.0.1",
                "description": "Control the Terminus canvas through the terminus CLI."
            }))
            .unwrap_or_default()
        ),
    );

    if let Ok(exe_path) = std::env::current_exe() {
        let exe_str = exe_path.to_string_lossy().to_string();
        let cmd_shim = [
            "@echo off",
            "setlocal",
            "set TERMINUS_RUN_AS_CLI=1",
            &format!("\"{}\" %*", exe_str),
            "",
        ]
        .join("\r\n");
        let _ = fs::write(bin_dir.join("terminus.cmd"), cmd_shim);

        let posix_exe = exe_str.replace('\\', "/");
        let sh_shim = [
            "#!/bin/sh",
            &format!("TERMINUS_RUN_AS_CLI=1 exec \"{}\" \"$@\"", posix_exe),
            "",
        ]
        .join("\n");
        let sh_path = bin_dir.join("terminus");
        let _ = fs::write(&sh_path, sh_shim);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&sh_path, fs::Permissions::from_mode(0o755));
        }
    }
}

pub fn discover_agent_session(
    provider: &str,
    project_path: &str,
    launched_at_ms: i64,
    claimed: &HashSet<String>,
) -> Option<String> {
    let slack_ms = 5000;
    let min_time = launched_at_ms - slack_ms;
    let target = normalize_project_key(project_path);

    match provider {
        "codex" => {
            let root = std::env::var("CODEX_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|_| {
                    dirs::home_dir()
                        .unwrap_or_else(|| PathBuf::from("."))
                        .join(".codex")
                })
                .join("sessions");
            let now = Utc::now();
            let launched_dt = Utc.timestamp_millis_opt(launched_at_ms).single().unwrap_or(now);
            let dirs = [
                root.join(format!(
                    "{:04}/{:02}/{:02}",
                    launched_dt.year(),
                    launched_dt.month(),
                    launched_dt.day()
                )),
                root.join(format!(
                    "{:04}/{:02}/{:02}",
                    now.year(),
                    now.month(),
                    now.day()
                )),
            ];
            let mut candidates: Vec<(String, i64)> = Vec::new();
            for dir in dirs {
                let Ok(entries) = fs::read_dir(&dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !name.starts_with("rollout-") || !name.ends_with(".jsonl") {
                        continue;
                    }
                    let path = entry.path();
                    let created_ms = entry
                        .metadata()
                        .ok()
                        .and_then(|m| m.created().or_else(|_| m.modified()).ok())
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    if created_ms < min_time {
                        continue;
                    }
                    if let Ok(content) = fs::read_to_string(&path) {
                        if let Some(first_line) = content.lines().next() {
                            if let Ok(meta) = serde_json::from_str::<Value>(first_line) {
                                let id = meta
                                    .get("payload")
                                    .and_then(|p| p.get("id"))
                                    .and_then(|v| v.as_str());
                                let cwd = meta
                                    .get("payload")
                                    .and_then(|p| p.get("cwd"))
                                    .and_then(|v| v.as_str());
                                if let (Some(id), Some(cwd)) = (id, cwd) {
                                    if normalize_project_key(cwd) == target && !claimed.contains(id)
                                    {
                                        candidates.push((id.to_string(), created_ms));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            candidates.sort_by_key(|c| c.1);
            candidates.first().map(|c| c.0.clone())
        }
        "antigravity" => {
            let agy_dir = std::env::var("ANTIGRAVITY_CONFIG_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|_| {
                    dirs::home_dir()
                        .unwrap_or_else(|| PathBuf::from("."))
                        .join(".gemini")
                        .join("antigravity-cli")
                });
            let history_path = agy_dir.join("history.jsonl");
            if let Ok(content) = fs::read_to_string(&history_path) {
                for line in content.lines().rev().take(200) {
                    if let Ok(entry) = serde_json::from_str::<Value>(line) {
                        let id = entry.get("conversationId").and_then(|v| v.as_str());
                        let ws = entry.get("workspace").and_then(|v| v.as_str());
                        let ts = entry.get("timestamp").and_then(|v| v.as_i64());
                        if let (Some(id), Some(ws), Some(ts)) = (id, ws, ts) {
                            if ts >= min_time
                                && normalize_project_key(ws) == target
                                && !claimed.contains(id)
                            {
                                return Some(id.to_string());
                            }
                        }
                    }
                }
            }
            None
        }
        "gemini" => {
            let tmp_root = dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".gemini")
                .join("tmp");
            let Ok(dirs) = fs::read_dir(&tmp_root) else {
                return None;
            };
            for dir_entry in dirs.flatten() {
                let chats_dir = dir_entry.path().join("chats");
                let Ok(entries) = fs::read_dir(&chats_dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !name.starts_with("session-") || !name.ends_with(".json") {
                        continue;
                    }
                    let created_ms = entry
                        .metadata()
                        .ok()
                        .and_then(|m| m.created().or_else(|_| m.modified()).ok())
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    if created_ms < min_time {
                        continue;
                    }
                    if let Ok(chat) = read_json::<Value>(&entry.path()) {
                        if let Some(id) = chat.get("sessionId").and_then(|v| v.as_str()) {
                            if !claimed.contains(id) {
                                return Some(id.to_string());
                            }
                        }
                    }
                }
            }
            None
        }
        "opencode" => {
            let output = Command::new("opencode")
                .args(["session", "list", "--format", "json", "-n", "20"])
                .current_dir(Path::new(project_path))
                .output()
                .ok()?;
            let stdout = String::from_utf8_lossy(&output.stdout);
            let start = stdout.find('[')?;
            let sessions: Vec<Value> = serde_json::from_str(&stdout[start..]).ok()?;
            for s in sessions {
                let id = s.get("id").and_then(|v| v.as_str());
                let dir = s.get("directory").and_then(|v| v.as_str());
                let created = s.get("created").and_then(|v| v.as_i64());
                if let (Some(id), Some(dir), Some(created)) = (id, dir, created) {
                    if created >= min_time
                        && normalize_project_key(dir) == target
                        && !claimed.contains(id)
                    {
                        return Some(id.to_string());
                    }
                }
            }
            None
        }
        _ => None,
    }
}
