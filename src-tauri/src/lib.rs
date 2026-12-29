mod assistants;
mod clean;
mod deps;
mod docker;
mod guard;
mod mcp;
mod model;
mod neighbours;
mod rules;
mod scan;
mod store;

use model::{Finding, ScanOptions, ScanResult, ScanSettings};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
struct AppState {
    counters: Arc<scan::Counters>,
    /// Paths the last scan reported. `clean` refuses anything else, so a UI bug
    /// can never turn into deleting an arbitrary folder.
    allowed: Mutex<HashSet<String>>,
    scanning: AtomicBool,
}

fn allow_findings(state: &AppState, result: &ScanResult) {
    let mut allowed = state.allowed.lock().unwrap();
    allowed.clear();
    allowed.extend(result.findings.iter().map(|f: &Finding| scan::key(std::path::Path::new(&f.path))));
}

/// Restores the previous session's results (and re-arms deletion for exactly those paths).
#[tauri::command]
fn load_last_scan(state: State<'_, AppState>) -> Option<ScanResult> {
    let result = store::load_scan(&store::dir()?)?;
    allow_findings(&state, &result);
    Some(result)
}

/// Persists the UI's copy after a clean, so removed items stay removed on next launch.
#[tauri::command]
fn save_scan(result: ScanResult) -> Result<(), String> {
    store::save_scan(&store::dir().ok_or("No app data folder")?, &result)
}

/// The window keeps its settings to itself; the connector runs in another process and needs
/// the folders to scan and, above all, the ones never to scan.
#[tauri::command]
fn share_scan_settings(settings: ScanSettings) -> Result<(), String> {
    store::save_settings(&store::dir().ok_or("No app data folder")?, &settings)
}

/// Assistants connected to `gnom mcp`, and what they did lately.
#[tauri::command]
fn connected_assistants() -> assistants::Assistants {
    store::dir().map(|d| assistants::read(&d)).unwrap_or_default()
}

/// This program's path, for the command that connects an assistant to it.
#[tauri::command]
fn program_path() -> Option<String> {
    std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn default_roots() -> Vec<String> {
    dirs::home_dir().map(|h| vec![h.to_string_lossy().into_owned()]).unwrap_or_default()
}

#[tauri::command]
async fn start_scan(app: AppHandle, state: State<'_, AppState>, opts: ScanOptions) -> Result<ScanResult, String> {
    if state.scanning.swap(true, Ordering::SeqCst) {
        return Err("A scan is already running".into());
    }
    let counters = state.counters.clone();
    counters.reset();
    let done = Arc::new(AtomicBool::new(false));
    {
        let (c, done, app) = (counters.clone(), done.clone(), app.clone());
        std::thread::spawn(move || {
            while !done.load(Ordering::Relaxed) {
                let _ = app.emit("scan-progress", c.snapshot());
                std::thread::sleep(Duration::from_millis(150));
            }
        });
    }
    let c = counters.clone();
    let result = tauri::async_runtime::spawn_blocking(move || scan::run(&opts, &c)).await;
    done.store(true, Ordering::Relaxed);
    state.scanning.store(false, Ordering::SeqCst);
    let result = result.map_err(|e| e.to_string())?;
    allow_findings(&state, &result);
    if let Err(e) = store::dir().ok_or("No app data folder".to_string()).and_then(|d| store::save_scan(&d, &result)) {
        eprintln!("could not cache scan: {e}");
    }
    Ok(result)
}

#[tauri::command]
fn cancel_scan(state: State<'_, AppState>) {
    state.counters.cancel.store(true, Ordering::Relaxed);
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CleanOutcome {
    path: String,
    ok: bool,
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CleanItem {
    path: String,
    size: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CleanProgress {
    freed: u64,
    total: u64,
    index: usize,
    count: usize,
    current: String,
}

#[tauri::command]
async fn clean_paths(app: AppHandle, state: State<'_, AppState>, items: Vec<CleanItem>, to_trash: bool) -> Result<Vec<CleanOutcome>, String> {
    let allowed: HashSet<String> = state.allowed.lock().unwrap().clone();
    let total: u64 = items.iter().map(|i| i.size).sum();
    let count = items.len();
    let freed = Arc::new(AtomicU64::new(0));
    let current = Arc::new(Mutex::new((0usize, String::new())));
    let done = Arc::new(AtomicBool::new(false));
    {
        let (app, freed, current, done) = (app.clone(), freed.clone(), current.clone(), done.clone());
        std::thread::spawn(move || {
            while !done.load(Ordering::Relaxed) {
                let (index, path) = current.lock().unwrap().clone();
                let _ = app.emit("clean-progress", CleanProgress { freed: freed.load(Ordering::Relaxed), total, index, count, current: path });
                std::thread::sleep(Duration::from_millis(120));
            }
        });
    }
    let (f, c) = (freed.clone(), current.clone());
    let outcomes = tauri::async_runtime::spawn_blocking(move || {
        items
            .into_iter()
            .enumerate()
            .map(|(i, item)| {
                *c.lock().unwrap() = (i, item.path.clone());
                let before = f.load(Ordering::Relaxed);
                let res = if allowed.contains(&scan::key(std::path::Path::new(&item.path))) {
                    clean::remove(&PathBuf::from(&item.path), to_trash, item.size, &f)
                } else {
                    Err("Not part of the last scan; rescan first.".into())
                };
                // Sizes come from the scan; settle each finished item on its scanned size so the bar ends at 100%.
                if res.is_ok() {
                    let counted = f.load(Ordering::Relaxed) - before;
                    if counted < item.size {
                        f.fetch_add(item.size - counted, Ordering::Relaxed);
                    }
                }
                CleanOutcome { path: item.path, ok: res.is_ok(), error: res.err() }
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| e.to_string());
    done.store(true, Ordering::Relaxed);
    let outcomes = outcomes?;
    let _ = app.emit("clean-progress", CleanProgress { freed: freed.load(Ordering::Relaxed), total, index: count, count, current: String::new() });
    let mut allowed = state.allowed.lock().unwrap();
    for o in outcomes.iter().filter(|o| o.ok) {
        allowed.remove(&scan::key(std::path::Path::new(&o.path)));
    }
    Ok(outcomes)
}

#[tauri::command]
async fn run_cache_command(id: String) -> Result<String, String> {
    let command = rules::cache_command(&id).ok_or("No clean command for this cache")?;
    tauri::async_runtime::spawn_blocking(move || clean::run_shell(command, None)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn docker_report() -> Result<docker::DockerReport, String> {
    tauri::async_runtime::spawn_blocking(docker::report).await.map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DockerActionArgs {
    kind: String,
    #[serde(default)]
    ids: Vec<String>,
}

#[tauri::command]
async fn docker_action(args: DockerActionArgs) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || docker::action(&args.kind, &args.ids)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn check_deps(project: String) -> Result<deps::DepReport, String> {
    tauri::async_runtime::spawn_blocking(move || deps::check(&PathBuf::from(project))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    clean::reveal(&PathBuf::from(path))
}

/// Deep node_modules / target trees recurse a lot; give the walker roomy stacks.
fn roomy_stacks() {
    let _ = rayon::ThreadPoolBuilder::new().stack_size(8 << 20).build_global();
}

/// Serves an assistant over stdin and stdout until it disconnects.
pub fn serve_assistant() {
    roomy_stacks();
    let code = match mcp::serve() {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("gnom mcp: {e}");
            1
        }
    };
    // A scan may still be walking; nobody is left to read its result.
    std::process::exit(code);
}

/// The GitHub page of an app Settings links to. The window sends a name, never
/// a URL, so nothing else can be opened.
fn app_page(app: &str) -> Option<&'static str> {
    match app {
        "fujin" => Some("https://github.com/arbxz/fujin"),
        "kodo" => Some("https://github.com/arbxz/kodo"),
        _ => None,
    }
}

#[tauri::command]
fn open_app_page(app: String) -> Result<(), String> {
    let url = app_page(&app).ok_or("Unknown app")?;
    #[cfg(windows)]
    let r = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(url).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    roomy_stacks();
    let mut builder = tauri::Builder::default().manage(AppState::default());

    // Self-updater + process (relaunch after install) are desktop-only; mobile
    // stores handle their own updates.
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init());
    }

    builder
        .invoke_handler(tauri::generate_handler![
            default_roots,
            load_last_scan,
            save_scan,
            share_scan_settings,
            connected_assistants,
            program_path,
            start_scan,
            cancel_scan,
            clean_paths,
            run_cache_command,
            docker_report,
            docker_action,
            check_deps,
            reveal,
            open_app_page
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    #[test]
    fn opens_only_known_app_pages() {
        assert_eq!(super::app_page("fujin"), Some("https://github.com/arbxz/fujin"));
        assert_eq!(super::app_page("kodo"), Some("https://github.com/arbxz/kodo"));
        assert_eq!(super::app_page("https://example.com"), None);
    }

    // NSIS stretches or refuses an image of the wrong size or format, and only
    // on the Windows runner, so check them here. Re-render them with
    // installer/render.mjs.
    #[test]
    fn installer_images_exist_at_the_sizes_the_installer_wants() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let nsis = &conf["bundle"]["windows"]["nsis"];
        let size = |key: &str| -> (u32, u32) {
            let path = nsis[key].as_str().unwrap_or_else(|| panic!("nsis.{key} is not set"));
            let bytes = std::fs::read(root.join(path)).unwrap_or_else(|e| panic!("nsis.{key}: {e}"));
            assert!(bytes.starts_with(b"BM"), "nsis.{key} is not a BMP");
            assert_eq!(u16::from_le_bytes([bytes[28], bytes[29]]), 24, "nsis.{key} is not a 24-bit BMP");
            let at = |i: usize| u32::from_le_bytes(bytes[i..i + 4].try_into().unwrap());
            (at(18), at(22))
        };
        assert_eq!(size("headerImage"), (150, 57));
        assert_eq!(size("uninstallerHeaderImage"), (150, 57));
        assert_eq!(size("sidebarImage"), (164, 314));
        for key in ["installerIcon", "uninstallerIcon"] {
            assert!(root.join(nsis[key].as_str().unwrap()).is_file(), "nsis.{key} is missing");
        }
    }
}
