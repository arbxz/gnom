//! The user's other apps, fujin and Kodo. gnom never calls them and works the same without them.
//! All it does is look for the files they leave when they run, and tell the assistant, which may
//! be connected to them as well, how they fit together. Each app does this for itself.

use std::path::{Path, PathBuf};

const FUJIN: &str = "- fujin, which watches the user's JavaScript projects (connect it from fujin's Help). Before suggesting a project's node_modules, use project_status: with uncommitted or unpushed work the project is in use, so say so.";
const KODO: &str = "- Kodo, the user's project tracker (connect it from Kodo's Settings). Before suggesting that a stale project be cleared, use project_for_folder with its path and get_brief: a ticket in progress means it isn't finished, so say so.";

/// Where to look. Built from the environment once, so tests can use folders of their own.
pub struct Places {
    pub config: Option<PathBuf>,
    pub cache: Option<PathBuf>,
    pub kodo: Option<PathBuf>,
}

impl Places {
    pub fn here() -> Self {
        let var = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
        // fujin keeps ~/.config and ~/.cache on macOS too, so these are not dirs' own folders.
        let home = |sub: &str| dirs::home_dir().map(|h| h.join(sub));
        let win = |name: &str| if cfg!(windows) { var(name) } else { None };
        Places {
            config: var("XDG_CONFIG_HOME").or_else(|| win("APPDATA")).or_else(|| home(".config")),
            cache: var("XDG_CACHE_HOME").or_else(|| win("LOCALAPPDATA")).or_else(|| home(".cache")),
            kodo: var("KODO_DATA_DIR").or_else(|| dirs::data_dir().map(|d| d.join(if cfg!(target_os = "linux") { "kodo" } else { "Kodo" }))),
        }
    }
}

/// What to add to the connector's instructions; empty when neither app is here. Only checks that
/// a file exists; reads nothing.
pub fn hints(at: &Places) -> String {
    let has = |dir: &Option<PathBuf>, file: &str| dir.as_deref().is_some_and(|d: &Path| d.join(file).is_file());
    let mut found = Vec::new();
    if has(&at.cache, "fujin/ui.json") || has(&at.config, "fujin/monitored.json") || has(&at.config, "fujin/prefs.json") {
        found.push(FUJIN);
    }
    if has(&at.kodo, "kodo.db") {
        found.push(KODO);
    }
    if found.is_empty() {
        return String::new();
    }
    format!(
        "\n\nThe user also has these on this computer, each with its own MCP connection:\n\n{}\n\nIf you don't have an app's tools, carry on without it. Where it would have helped, say once that it can be connected, and don't look for its files or data yourself.",
        found.join("\n")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn names_only_the_apps_that_are_here() {
        let base = std::env::temp_dir().join(format!("gnom-neighbours-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let sub = |s: &str| Some(base.join(s));
        let at = Places { config: sub("config"), cache: sub("cache"), kodo: sub("kodo") };
        assert_eq!(hints(&at), "");

        fs::create_dir_all(base.join("cache/fujin")).unwrap();
        fs::write(base.join("cache/fujin/ui.json"), "{}").unwrap();
        assert!(hints(&at).contains("- fujin") && !hints(&at).contains("- Kodo"));

        fs::create_dir_all(base.join("kodo")).unwrap();
        fs::write(base.join("kodo/kodo.db"), "").unwrap();
        assert!(hints(&at).contains("- fujin") && hints(&at).contains("- Kodo"));
        fs::remove_dir_all(&base).unwrap();
    }
}
