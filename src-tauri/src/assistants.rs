//! How the window knows an assistant is connected. Each `gnom mcp` process keeps one small file
//! saying which client started it, what it is doing and what it did; the window reads the folder.
//! One file per process, so no two writers share one.
//!
//! A file is not proof of life, since a killed process leaves its own behind. So the process also
//! holds a lock for as long as it runs, and the system lets go of it however the process ends.

use crate::store::write_json;
use serde::{Deserialize, Serialize};
use std::fs::{self, File, TryLockError};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How long a finished session's activity stays readable.
const KEEP: Duration = Duration::from_secs(60 * 60);
const RECENT: usize = 20;

/// One tool call. Times are Unix milliseconds.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub tool: String,
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub ok: Option<bool>,
    /// What came of it, or how far it is, in a few words.
    pub detail: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct Session {
    id: String,
    client: String,
    connected_at: u64,
    current: Vec<Event>,
    recent: Vec<Event>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    pub id: String,
    pub client: String,
    pub connected_at: u64,
    pub current: Vec<Event>,
}

#[derive(Serialize, Debug)]
pub struct Done {
    pub client: String,
    #[serde(flatten)]
    pub event: Event,
}

#[derive(Serialize, Default, Debug)]
pub struct Assistants {
    pub connected: Vec<Connected>,
    /// Finished calls, newest first, from these and recently ended sessions.
    pub recent: Vec<Done>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn clip(text: &str, limit: usize) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= limit {
        return line;
    }
    line.chars().take(limit - 1).chain(['…']).collect()
}

/// The client's name for a person, from what it calls itself over MCP.
pub fn client_name(name: &str, title: Option<&str>) -> String {
    let known = match name.trim() {
        "claude-code" => "Claude Code",
        // What Claude Desktop calls itself.
        "claude-ai" => "Claude Desktop",
        "" => title.unwrap_or("An assistant"),
        other => title.filter(|t| !t.trim().is_empty()).unwrap_or(other),
    };
    clip(known, 40)
}

/// The writing side, held by one `gnom mcp` process. It is only for show, so a full disk or a
/// read-only folder never fails the call it reports on.
pub struct Presence {
    path: PathBuf,
    session: Mutex<Session>,
    _alive: File,
}

impl Presence {
    pub fn open(data_dir: &Path, client: String) -> Option<Arc<Self>> {
        let dir = data_dir.join("assistants");
        fs::create_dir_all(&dir).ok()?;
        let connected_at = now_ms();
        let id = format!("{connected_at:x}-{:x}", std::process::id());
        let path = dir.join(format!("{id}.json"));
        let alive = File::create(path.with_extension("lock")).ok()?;
        alive.lock().ok()?;
        let session = Mutex::new(Session { id, client, connected_at, current: vec![], recent: vec![] });
        let p = Arc::new(Presence { path, session, _alive: alive });
        p.save(&p.session.lock().unwrap());
        Some(p)
    }

    fn save(&self, session: &Session) {
        let _ = write_json(&self.path, session);
    }

    pub fn begin(self: &Arc<Self>, tool: &str) -> Job {
        let mut s = self.session.lock().unwrap();
        let started_at = now_ms();
        let id = format!("{}-{started_at:x}-{}", s.id, s.current.len() + s.recent.len());
        s.current.push(Event { id: id.clone(), tool: tool.into(), started_at, ended_at: None, ok: None, detail: None });
        self.save(&s);
        Job { presence: self.clone(), id, ended: false }
    }
}

/// One call being reported on. Dropped without `end`, it counts as stopped.
pub struct Job {
    presence: Arc<Presence>,
    id: String,
    ended: bool,
}

impl Job {
    pub fn progress(&self, detail: &str) {
        let mut s = self.presence.session.lock().unwrap();
        if let Some(e) = s.current.iter_mut().find(|e| e.id == self.id) {
            e.detail = Some(clip(detail, 200));
        }
        self.presence.save(&s);
    }

    pub fn end(mut self, ok: bool, detail: &str) {
        self.finish(ok, detail);
    }

    fn finish(&mut self, ok: bool, detail: &str) {
        if std::mem::replace(&mut self.ended, true) {
            return;
        }
        let mut s = self.presence.session.lock().unwrap();
        let Some(i) = s.current.iter().position(|e| e.id == self.id) else { return };
        let mut e = s.current.remove(i);
        e.ended_at = Some(now_ms());
        e.ok = Some(ok);
        e.detail = Some(clip(detail, 200)).filter(|d| !d.is_empty());
        s.recent.insert(0, e);
        s.recent.truncate(RECENT);
        self.presence.save(&s);
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        self.finish(false, "Stopped");
    }
}

/// Whether the process that wrote this session still holds its lock. Readers take a shared one,
/// so two windows looking at once never mistake each other for the process.
fn alive(session: &Path) -> bool {
    File::open(session.with_extension("lock")).is_ok_and(|f| matches!(f.try_lock_shared(), Err(TryLockError::WouldBlock)))
}

/// Who is connected now, and what was done lately. Clears out old files.
pub fn read(data_dir: &Path) -> Assistants {
    let mut out = Assistants::default();
    let Ok(entries) = fs::read_dir(data_dir.join("assistants")) else { return out };
    for path in entries.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")) {
        let connected = alive(&path);
        let age = fs::metadata(&path).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).unwrap_or_default();
        if !connected && age > KEEP {
            let _ = fs::remove_file(&path);
            let _ = fs::remove_file(path.with_extension("lock"));
            continue;
        }
        let Some(s) = fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Session>(&b).ok()) else { continue };
        out.recent.extend(s.recent.into_iter().map(|event| Done { client: s.client.clone(), event }));
        if connected {
            out.connected.push(Connected { id: s.id, client: s.client, connected_at: s.connected_at, current: s.current });
        }
    }
    out.connected.sort_by_key(|c| c.connected_at);
    out.recent.sort_by_key(|d| std::cmp::Reverse(d.event.ended_at));
    out.recent.truncate(RECENT);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("gnom-assistants-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    /// Reads until `connected` sessions are left. Another test starting git shares every open
    /// file with it for an instant, so a lock let go of can look held a moment longer.
    fn settle(dir: &Path, connected: usize) -> Assistants {
        let mut seen = read(dir);
        for _ in 0..100 {
            if seen.connected.len() == connected {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
            seen = read(dir);
        }
        seen
    }

    #[test]
    fn names_the_clients_people_know() {
        assert_eq!(client_name("claude-code", None), "Claude Code");
        assert_eq!(client_name("claude-ai", Some("x")), "Claude Desktop");
        assert_eq!(client_name("cursor-vscode", Some("Cursor")), "Cursor");
        assert_eq!(client_name("zed", Some(" ")), "zed");
        assert_eq!(client_name("", None), "An assistant");
        assert_eq!(client_name("a\nb", None), "a b");
        assert_eq!(client_name(&"x".repeat(90), None).chars().count(), 40);
    }

    #[test]
    fn shows_a_session_while_it_lives_and_its_work_after() {
        let dir = temp("life");
        let p = Presence::open(&dir, "Claude Code".into()).unwrap();
        let job = p.begin("scan");
        job.progress("1,200 files");
        let seen = read(&dir);
        assert_eq!(seen.connected.len(), 1);
        assert_eq!(seen.connected[0].client, "Claude Code");
        assert_eq!(seen.connected[0].current[0].detail.as_deref(), Some("1,200 files"));
        assert!(seen.recent.is_empty());

        job.end(true, "4 GB");
        drop(p.begin("containers"));
        let seen = read(&dir);
        assert!(seen.connected[0].current.is_empty());
        let mut done: Vec<_> = seen.recent.iter().map(|d| (d.event.tool.as_str(), d.event.ok, d.event.detail.as_deref())).collect();
        done.sort();
        assert_eq!(done, [("containers", Some(false), Some("Stopped")), ("scan", Some(true), Some("4 GB"))]);

        drop(p);
        let seen = settle(&dir, 0);
        assert!(seen.connected.is_empty(), "a process that let go of its lock is gone");
        assert_eq!(seen.recent.len(), 2);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn clears_out_sessions_that_ended_long_ago() {
        let dir = temp("old");
        drop(Presence::open(&dir, "Old".into()).unwrap());
        let live = Presence::open(&dir, "Quiet".into()).unwrap();
        let long_ago = SystemTime::now() - KEEP * 2;
        for f in fs::read_dir(dir.join("assistants")).unwrap().flatten().filter(|f| f.path().extension().unwrap() == "json") {
            File::options().write(true).open(f.path()).unwrap().set_modified(long_ago).unwrap();
        }
        let seen = settle(&dir, 1);
        assert_eq!(seen.connected.iter().map(|c| c.client.as_str()).collect::<Vec<_>>(), ["Quiet"]);
        assert_eq!(fs::read_dir(dir.join("assistants")).unwrap().count(), 2);
        drop(live);
        fs::remove_dir_all(&dir).unwrap();
    }
}
