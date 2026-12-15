//! Tiny JSON settings file in the app's data folder, the same shape as the
//! Electron app's (`serverUrl`, `recent`).

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub server_url: Option<String>,
    pub recent: Vec<String>,
}

pub struct SettingsStore {
    file: PathBuf,
    pub data: Settings,
}

impl SettingsStore {
    pub fn open(dir: &Path) -> Self {
        let file = dir.join("settings.json");
        // First run, or a damaged file: start fresh.
        let data = fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Self { file, data }
    }

    fn save(&self) {
        if let Some(dir) = self.file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let tmp = self.file.with_extension("json.tmp");
        let Ok(json) = serde_json::to_string_pretty(&self.data) else {
            return;
        };
        if fs::write(&tmp, json).is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
            }
            let _ = fs::rename(&tmp, &self.file);
        }
    }

    /// Remember a server, most recent first.
    pub fn remember_server(&mut self, url: &str) {
        let mut recent = vec![url.to_string()];
        recent.extend(self.data.recent.iter().filter(|u| *u != url).cloned());
        recent.truncate(5);
        self.data = Settings {
            server_url: Some(url.to_string()),
            recent,
        };
        self.save();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_servers_most_recent_first_and_survives_restart() {
        let dir = std::env::temp_dir().join(format!("comms-settings-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut s = SettingsStore::open(&dir);
        assert_eq!(s.data, Settings::default());
        for u in [
            "http://a", "http://b", "http://a", "http://c", "http://d", "http://e", "http://f",
        ] {
            s.remember_server(u);
        }
        let again = SettingsStore::open(&dir);
        assert_eq!(again.data.server_url.as_deref(), Some("http://f"));
        assert_eq!(
            again.data.recent,
            ["http://f", "http://e", "http://d", "http://c", "http://a"]
        );
        // Reads the Electron app's file as is.
        fs::write(
            dir.join("settings.json"),
            r#"{"serverUrl":"http://x","recent":["http://x"],"bounds":{"width":1}}"#,
        )
        .unwrap();
        assert_eq!(
            SettingsStore::open(&dir).data.server_url.as_deref(),
            Some("http://x")
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
