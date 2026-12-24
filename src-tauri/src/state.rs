use base64::Engine;
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tokio::sync::oneshot;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopedRuntimeSession {
    pub token: String,
    pub project_path: String,
    pub orchestrator_node_id: String,
    pub role: String,
    pub issued_at: String,
    pub expires_at: String,
    #[serde(skip)]
    pub expires_at_ms: i64,
}

#[derive(Default)]
pub struct ScopedSessionAuthority {
    sessions_by_token: HashMap<String, ScopedRuntimeSession>,
    token_by_node_id: HashMap<String, String>,
}

impl ScopedSessionAuthority {
    pub fn issue(
        &mut self,
        project_path: &str,
        node_id: &str,
        role: &str,
    ) -> ScopedRuntimeSession {
        self.revoke_node(node_id);
        let now = Utc::now();
        let expires = now + Duration::hours(24);
        let mut raw_bytes = [0u8; 32];
        let u1 = Uuid::new_v4();
        let u2 = Uuid::new_v4();
        raw_bytes[..16].copy_from_slice(u1.as_bytes());
        raw_bytes[16..].copy_from_slice(u2.as_bytes());
        let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw_bytes);

        let session = ScopedRuntimeSession {
            token: token.clone(),
            project_path: project_path.to_string(),
            orchestrator_node_id: node_id.to_string(),
            role: role.to_string(),
            issued_at: now.to_rfc3339(),
            expires_at: expires.to_rfc3339(),
            expires_at_ms: expires.timestamp_millis(),
        };
        self.sessions_by_token.insert(token.clone(), session.clone());
        self.token_by_node_id.insert(node_id.to_string(), token);
        session
    }

    pub fn authenticate(&mut self, token: &str) -> Option<ScopedRuntimeSession> {
        let session = self.sessions_by_token.get(token)?.clone();
        if session.expires_at_ms <= Utc::now().timestamp_millis() {
            self.revoke_token(token);
            return None;
        }
        Some(session)
    }

    pub fn get_by_node(&mut self, node_id: &str) -> Option<ScopedRuntimeSession> {
        let token = self.token_by_node_id.get(node_id)?.clone();
        self.authenticate(&token)
    }

    pub fn revoke_node(&mut self, node_id: &str) {
        if let Some(token) = self.token_by_node_id.remove(node_id) {
            self.sessions_by_token.remove(&token);
        }
    }

    pub fn revoke_all(&mut self) {
        self.sessions_by_token.clear();
        self.token_by_node_id.clear();
    }

    fn revoke_token(&mut self, token: &str) {
        if let Some(session) = self.sessions_by_token.remove(token) {
            self.token_by_node_id.remove(&session.orchestrator_node_id);
        }
    }
}

#[derive(Clone, Default)]
pub struct AppState {
    pub bridge_port: Arc<Mutex<Option<u16>>>,
    pub sessions_authority: Arc<Mutex<ScopedSessionAuthority>>,
    pub runtime_sessions_mirror: Arc<Mutex<HashMap<String, Value>>>,
    pub runtime_command_resolvers:
        Arc<Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>>,
    pub dispatched_missions: Arc<Mutex<HashSet<String>>>,
    pub minimize_to_close: Arc<Mutex<bool>>,
    pub is_quitting: Arc<Mutex<bool>>,
    pub zoom_level: Arc<Mutex<f64>>,
}

impl AppState {
    pub fn bridge_url(&self) -> Option<String> {
        self.bridge_port
            .lock()
            .unwrap()
            .map(|p| format!("http://127.0.0.1:{}", p))
    }
}
