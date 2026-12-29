//! gnom's files on disk, shared by the window and the assistant connector (`gnom mcp`),
//! which run as separate processes.

use crate::model::{ScanResult, ScanSettings};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// The folder Tauri calls the app data dir. The connector has no Tauri app to ask, so it is
/// worked out the same way here; a test keeps the identifier in step with tauri.conf.json.
const IDENTIFIER: &str = "com.arbxz.gnom";

pub fn dir() -> Option<PathBuf> {
    // For trying a dev build without touching the real scan. Never in a release: the saved
    // scan decides what may be deleted.
    #[cfg(debug_assertions)]
    if let Some(d) = std::env::var_os("GNOM_DATA_DIR") {
        return Some(d.into());
    }
    dirs::data_dir().map(|d| d.join(IDENTIFIER))
}

/// Writes then renames, so a reader or a crash never meets half a file. The process id keeps
/// the window and the connector off each other's temporary file.
pub fn write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&tmp, serde_json::to_vec(value).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn scan_file(dir: &Path) -> PathBuf {
    dir.join("last-scan.json")
}

/// The last scan lives on disk so the app reopens on real results instead of an empty screen.
pub fn load_scan(dir: &Path) -> Option<ScanResult> {
    let mut result: ScanResult = serde_json::from_slice(&fs::read(scan_file(dir)).ok()?).ok()?;
    crate::scan::forget_off_limits(&mut result);
    Some(result)
}

pub fn save_scan(dir: &Path, result: &ScanResult) -> Result<(), String> {
    write_json(&scan_file(dir), result)
}

pub fn load_settings(dir: &Path) -> Option<ScanSettings> {
    serde_json::from_slice(&fs::read(dir.join("scan-settings.json")).ok()?).ok()
}

pub fn save_settings(dir: &Path, settings: &ScanSettings) -> Result<(), String> {
    write_json(&dir.join("scan-settings.json"), settings)
}

#[cfg(test)]
mod tests {
    #[test]
    fn identifier_matches_the_app() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], super::IDENTIFIER);
    }
}
