use crate::storage::{read_json, resolve_project_storage_dir, write_json_atomic};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MissionTask {
    pub id: String,
    pub title: String,
    pub instructions: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assigned_node_id: Option<String>,
    #[serde(default)]
    pub depends_on: Vec<String>,
    pub status: String,
    #[serde(default)]
    pub evidence: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MissionReport {
    pub id: String,
    pub summary: String,
    pub outcome: String,
    #[serde(default)]
    pub evidence: Vec<String>,
    pub submitted_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mission {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    pub objective: String,
    #[serde(default)]
    pub acceptance_criteria: Vec<String>,
    pub priority: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orchestrator_node_id: Option<String>,
    #[serde(default)]
    pub tasks: Vec<MissionTask>,
    #[serde(default)]
    pub reports: Vec<MissionReport>,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
    pub updated_by: String,
    pub revision: u64,
}

fn create_id(prefix: &str) -> String {
    let ts = format!("{:X}", Utc::now().timestamp_millis());
    let uid = Uuid::new_v4().to_string().replace('-', "").to_uppercase();
    format!("{}-{}-{}", prefix, ts, &uid[..6])
}

fn missions_dir(project_path: &str) -> Result<PathBuf, String> {
    let storage = resolve_project_storage_dir(project_path)?;
    let dir = storage.join("missions");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(storage.join("state")).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn mission_file(project_path: &str, mission_id: &str) -> Result<PathBuf, String> {
    if mission_id.is_empty()
        || !mission_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("Mission id contains unsupported characters.".to_string());
    }
    Ok(missions_dir(project_path)?.join(format!("{}.json", mission_id)))
}

fn active_state_file(project_path: &str) -> Result<PathBuf, String> {
    let storage = resolve_project_storage_dir(project_path)?;
    let state_dir = storage.join("state");
    fs::create_dir_all(&state_dir).map_err(|e| e.to_string())?;
    Ok(state_dir.join("active-mission.json"))
}

pub fn list(project_path: &str, status_filter: Option<&str>) -> Result<Vec<Mission>, String> {
    let dir = missions_dir(project_path)?;
    let mut missions = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|s| s.eq_ignore_ascii_case("json"))
                    .unwrap_or(false)
            {
                if let Ok(mission) = read_json::<Mission>(&path) {
                    if status_filter.map(|s| mission.status == s).unwrap_or(true) {
                        missions.push(mission);
                    }
                }
            }
        }
    }
    missions.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(missions)
}

pub fn get(project_path: &str, mission_id: &str) -> Result<Mission, String> {
    let path = mission_file(project_path, mission_id)?;
    if !path.exists() {
        return Err(format!("Mission not found: {}", mission_id));
    }
    read_json(&path)
}

pub fn create(project_path: &str, input: &Value, actor: &str) -> Result<Mission, String> {
    let title = input
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Title is required.".to_string())?;
    let objective = input
        .get("objective")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Objective is required.".to_string())?;
    let criteria: Vec<String> = input
        .get("acceptanceCriteria")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let priority = input
        .get("priority")
        .and_then(|v| v.as_str())
        .unwrap_or("normal")
        .to_string();

    let now = Utc::now().to_rfc3339();
    let mission = Mission {
        schema_version: 1,
        id: create_id("MIS"),
        title: title.to_string(),
        objective: objective.to_string(),
        acceptance_criteria: criteria,
        priority,
        status: "ready".to_string(),
        workflow_id: None,
        orchestrator_node_id: None,
        tasks: Vec::new(),
        reports: Vec::new(),
        created_at: now.clone(),
        updated_at: now,
        created_by: actor.to_string(),
        updated_by: actor.to_string(),
        revision: 1,
    };

    let path = mission_file(project_path, &mission.id)?;
    write_json_atomic(&path, &mission)?;
    Ok(mission)
}

fn assert_revision(mission: &Mission, expected: u64) -> Result<(), String> {
    if mission.revision != expected {
        return Err(format!(
            "Mission revision conflict. Expected {}, current {}.",
            expected, mission.revision
        ));
    }
    Ok(())
}

pub fn update(
    project_path: &str,
    mission_id: &str,
    expected_revision: u64,
    patch: &Value,
    actor: &str,
) -> Result<Mission, String> {
    let mut current = get(project_path, mission_id)?;
    assert_revision(&current, expected_revision)?;

    if let Some(title) = patch.get("title").and_then(|v| v.as_str()) {
        current.title = title.trim().to_string();
    }
    if let Some(objective) = patch.get("objective").and_then(|v| v.as_str()) {
        current.objective = objective.trim().to_string();
    }
    if let Some(criteria) = patch.get("acceptanceCriteria").and_then(|v| v.as_array()) {
        current.acceptance_criteria = criteria
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect();
    }
    if let Some(priority) = patch.get("priority").and_then(|v| v.as_str()) {
        current.priority = priority.to_string();
    }

    current.updated_at = Utc::now().to_rfc3339();
    current.updated_by = actor.to_string();
    current.revision += 1;

    let path = mission_file(project_path, &current.id)?;
    write_json_atomic(&path, &current)?;
    Ok(current)
}

fn can_transition(from: &str, to: &str) -> bool {
    match from {
        "draft" => matches!(to, "ready" | "cancelled"),
        "ready" => matches!(to, "running" | "cancelled"),
        "running" => matches!(
            to,
            "paused" | "blocked" | "completed" | "failed" | "cancelled"
        ),
        "paused" => matches!(to, "running" | "cancelled"),
        "blocked" => matches!(to, "running" | "failed" | "cancelled"),
        "failed" => matches!(to, "ready" | "running" | "cancelled"),
        _ => false,
    }
}

pub fn transition(
    project_path: &str,
    mission_id: &str,
    next_status: &str,
    expected_revision: u64,
    actor: &str,
) -> Result<Mission, String> {
    let mut current = get(project_path, mission_id)?;
    assert_revision(&current, expected_revision)?;

    if current.status == next_status {
        return Ok(current);
    }
    if !can_transition(&current.status, next_status) {
        return Err(format!(
            "Mission cannot transition from {} to {}.",
            current.status, next_status
        ));
    }

    current.status = next_status.to_string();
    current.updated_at = Utc::now().to_rfc3339();
    current.updated_by = actor.to_string();
    current.revision += 1;

    let path = mission_file(project_path, &current.id)?;
    write_json_atomic(&path, &current)?;
    Ok(current)
}

pub fn delete(
    project_path: &str,
    mission_id: &str,
    expected_revision: u64,
) -> Result<Value, String> {
    let current = get(project_path, mission_id)?;
    assert_revision(&current, expected_revision)?;
    if current.status == "running" {
        return Err("A running mission must be stopped before it can be deleted.".to_string());
    }

    let path = mission_file(project_path, mission_id)?;
    let _ = fs::remove_file(path);

    if let Ok(Some(active)) = get_active(project_path) {
        if active.id == mission_id {
            let _ = set_active(project_path, None, "user");
        }
    }

    Ok(json!({ "success": true }))
}

pub fn get_active(project_path: &str) -> Result<Option<Mission>, String> {
    let state_path = active_state_file(project_path)?;
    if !state_path.exists() {
        return Ok(None);
    }
    let state: Value = match read_json(&state_path) {
        Ok(v) => v,
        Err(_) => return Ok(None),
    };
    let Some(mission_id) = state.get("missionId").and_then(|v| v.as_str()) else {
        return Ok(None);
    };
    match get(project_path, mission_id) {
        Ok(m) => Ok(Some(m)),
        Err(_) => Ok(None),
    }
}

pub fn set_active(
    project_path: &str,
    mission_id: Option<&str>,
    actor: &str,
) -> Result<Option<Mission>, String> {
    let mission = match mission_id {
        Some(id) if !id.is_empty() => Some(get(project_path, id)?),
        _ => None,
    };
    let state = json!({
        "schemaVersion": 1,
        "missionId": mission.as_ref().map(|m| m.id.clone()),
        "selectedAt": Utc::now().to_rfc3339(),
        "selectedBy": actor
    });
    write_json_atomic(&active_state_file(project_path)?, &state)?;
    Ok(mission)
}

pub fn create_task(
    project_path: &str,
    mission_id: &str,
    expected_revision: u64,
    input: &Value,
    actor: &str,
) -> Result<Mission, String> {
    let mut current = get(project_path, mission_id)?;
    assert_revision(&current, expected_revision)?;

    let title = input
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Task title is required.".to_string())?;
    let instructions = input
        .get("instructions")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Task instructions are required.".to_string())?;
    let assigned_node_id = input
        .get("assignedNodeId")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let depends_on: Vec<String> = input
        .get("dependsOn")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let now = Utc::now().to_rfc3339();
    current.tasks.push(MissionTask {
        id: create_id("TASK"),
        title: title.to_string(),
        instructions: instructions.to_string(),
        assigned_node_id,
        depends_on,
        status: "queued".to_string(),
        evidence: Vec::new(),
        created_at: now.clone(),
        updated_at: now.clone(),
    });
    current.updated_at = now;
    current.updated_by = actor.to_string();
    current.revision += 1;

    write_json_atomic(&mission_file(project_path, &current.id)?, &current)?;
    Ok(current)
}

pub fn update_task(
    project_path: &str,
    mission_id: &str,
    task_id: &str,
    expected_revision: u64,
    patch: &Value,
    actor: &str,
) -> Result<Mission, String> {
    let mut current = get(project_path, mission_id)?;
    assert_revision(&current, expected_revision)?;

    let task = current
        .tasks
        .iter_mut()
        .find(|t| t.id == task_id)
        .ok_or_else(|| format!("Task not found: {}", task_id))?;

    if let Some(title) = patch.get("title").and_then(|v| v.as_str()) {
        task.title = title.trim().to_string();
    }
    if let Some(instructions) = patch.get("instructions").and_then(|v| v.as_str()) {
        task.instructions = instructions.trim().to_string();
    }
    if let Some(status) = patch.get("status").and_then(|v| v.as_str()) {
        task.status = status.to_string();
    }
    if let Some(assign_val) = patch.get("assignedNodeId") {
        if assign_val.is_null() {
            task.assigned_node_id = None;
        } else if let Some(s) = assign_val.as_str() {
            task.assigned_node_id = Some(s.trim().to_string());
        }
    }
    if let Some(deps) = patch.get("dependsOn").and_then(|v| v.as_array()) {
        task.depends_on = deps
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
            .collect();
    }
    if let Some(ev) = patch.get("evidence").and_then(|v| v.as_array()) {
        task.evidence = ev
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect();
    }

    let now = Utc::now().to_rfc3339();
    task.updated_at = now.clone();
    current.updated_at = now;
    current.updated_by = actor.to_string();
    current.revision += 1;

    write_json_atomic(&mission_file(project_path, &current.id)?, &current)?;
    Ok(current)
}

pub fn submit_report(
    project_path: &str,
    mission_id: &str,
    expected_revision: u64,
    input: &Value,
    actor: &str,
) -> Result<Mission, String> {
    let mut current = get(project_path, mission_id)?;
    assert_revision(&current, expected_revision)?;

    let summary = input
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Report summary is required.".to_string())?;
    let outcome = input
        .get("outcome")
        .and_then(|v| v.as_str())
        .unwrap_or("completed")
        .to_string();
    let evidence: Vec<String> = input
        .get("evidence")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let now = Utc::now().to_rfc3339();
    current.reports.push(MissionReport {
        id: create_id("REPORT"),
        summary: summary.to_string(),
        outcome,
        evidence,
        submitted_by: actor.to_string(),
        created_at: now.clone(),
    });
    current.updated_at = now;
    current.updated_by = actor.to_string();
    current.revision += 1;

    write_json_atomic(&mission_file(project_path, &current.id)?, &current)?;
    Ok(current)
}

pub fn build_mission_dispatch_prompt(mission: &Mission) -> String {
    [
        format!("Terminus mission {} is active and RUNNING. Start it now.", mission.id),
        "Use the terminus CLI from your shell (run terminus skill first if you have not read the guide).".to_string(),
        "Run terminus mission active and terminus graph.".to_string(),
        "Create mission tasks before delegating work, and use only nodes connected to this orchestrator.".to_string(),
        "Execute the objective now; do not wait for another user prompt.".to_string(),
        "Update task status with evidence, submit a final mission report, and transition the mission only when every acceptance criterion is satisfied.".to_string(),
    ]
    .join(" ")
}
