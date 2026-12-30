//! What the launcher does with Darner: finds it and its files, changes its settings, starts it and puts other releases in its place.
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::ini;

pub type R<T> = Result<T, String>;

const EXE: &str = "darner.exe";
const GAME: &str = "game_scarlett_master.exe";
/// The title's folder in the data folder, unless there is another one with settings.
const TITLE: &str = "7952987A";
const REPO: &str = "https://git.gtahub.st/TrustNo1/Darner";
const API: &str = "https://git.gtahub.st/api/v1/repos/TrustNo1/Darner/releases?limit=20";
const NO_WINDOW: u32 = 0x0800_0000;
/// How many replaced programs are kept.
const BACKUPS: usize = 3;

fn var(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn local() -> PathBuf {
    var("LOCALAPPDATA").unwrap_or_default()
}

fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Changes of files go one after the other.
fn one() -> MutexGuard<'static, ()> {
    static ONE: Mutex<()> = Mutex::new(());
    ONE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One download at a time. (Settings can be changed meanwhile.)
fn alone() -> R<MutexGuard<'static, ()>> {
    static ALONE: Mutex<()> = Mutex::new(());
    match ALONE.try_lock() {
        Ok(g) => Ok(g),
        Err(std::sync::TryLockError::Poisoned(p)) => Ok(p.into_inner()),
        Err(std::sync::TryLockError::WouldBlock) => Err("A download is already running".into()),
    }
}

// ---- The launcher's own file ----

/// The launcher's folder. (`DRAGONFLY_HOME`: another one, to try things out.)
pub fn own() -> PathBuf {
    var("DRAGONFLY_HOME").unwrap_or_else(|| local().join("dragonfly"))
}

/// Before anything else: takes over the folder of the time before the launcher had its name, and clears away the program an update replaced.
pub fn tidy_up() {
    let before = local().join("darner-launcher");
    if !own().exists() && before.is_dir() {
        let _ = fs::rename(before, own());
    }
    if let Some(old) = std::env::current_exe().ok().map(|e| e.with_extension("old")).filter(|o| o.is_file()) {
        // (The one before may still be closing.)
        std::thread::spawn(move || (0..20).any(|_| fs::remove_file(&old).is_ok() || { std::thread::sleep(Duration::from_millis(500)); false }));
    }
}

pub fn config() -> Map<String, Value> {
    fs::read(own().join("config.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn configure(key: &str, value: Value) -> R<()> {
    let _one = one();
    let mut all = config();
    all.insert(key.into(), value);
    ini::write(&own().join("config.json"), &serde_json::to_string_pretty(&all).map_err(text)?).map_err(text)
}

// ---- Where everything is ----

pub struct Place {
    pub dir: PathBuf,
}

impl Place {
    /// Darner's folder: the one chosen, the one the launcher lies in, or Darner's home.
    pub fn find() -> Option<Self> {
        let chosen = config().get("dir").and_then(Value::as_str).map(PathBuf::from);
        let beside = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.to_path_buf()));
        let has = |d: &PathBuf| d.join(EXE).is_file();
        // (A folder chosen for a first install has no program yet.)
        [chosen.clone(), beside, Some(home())].into_iter().flatten().find(has).or(chosen.filter(|d| d.is_dir())).map(|dir| Self { dir })
    }

    pub fn exe(&self) -> PathBuf {
        self.dir.join(EXE)
    }

    fn native(&self) -> PathBuf {
        self.dir.join("native").join(EXE)
    }

    fn kept(&self) -> PathBuf {
        self.dir.join("launcher-backup")
    }

    /// The game's folder: Darner's own, the one in game-dir.txt, the one the environment names, the one chosen when Darner itself asked (game-folder.txt in its home), or the only one nearby.
    pub fn game(&self) -> Option<PathBuf> {
        let has = |d: &PathBuf| d.join(GAME).is_file();
        let noted = |file: PathBuf| {
            let line = fs::read_to_string(file).ok()?;
            let line = line.trim_start_matches('\u{feff}').lines().next()?.trim().to_owned();
            (!line.is_empty()).then(|| PathBuf::from(line))
        };
        let (noted, asked) = (noted(self.dir.join("game-dir.txt")), noted(home().join("game-folder.txt")));
        let known = [Some(self.dir.clone()), noted.clone(), var("DARNER_GAME_DIR"), asked].into_iter().flatten().find(has);
        // (Without any, the noted one, so that the page can say which is missing.)
        known.or_else(|| self.game_nearby()).or(noted)
    }

    /// The game in a folder in Darner's, beside it or one further up. With more than one the player has to choose.
    fn game_nearby(&self) -> Option<PathBuf> {
        let inside = |d: &Path| fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path()).collect::<Vec<_>>();
        let mut found: Vec<PathBuf> = self.dir.ancestors().take(3).flat_map(|d| [vec![d.to_path_buf()], inside(d)].concat()).filter(|d| d.join(GAME).is_file()).collect();
        found.sort();
        found.dedup();
        (found.len() == 1).then(|| found.remove(0))
    }
}

/// A folder of Darner's: the one the environment names, else the one chosen in its menu (folders.txt).
fn folder(name: &str) -> Option<PathBuf> {
    let picked = || {
        let t = fs::read_to_string(local().join("darner").join("folders.txt")).ok()?;
        t.lines().rev().find_map(|l| Some(PathBuf::from(l.trim().strip_prefix(name)?.trim_start().strip_prefix('=')?.trim())))
    };
    var(name).or_else(picked).filter(|p| !p.as_os_str().is_empty())
}

pub fn home() -> PathBuf {
    folder("DARNER_HOME").unwrap_or_else(|| local().join("darner"))
}

/// The title's folder with its settings.
fn data() -> PathBuf {
    let all = folder("DARNER_DATA_DIR").unwrap_or_else(|| home().join("data"));
    let usual = all.join(TITLE);
    if usual.is_dir() {
        return usual;
    }
    let with_settings = |d: &PathBuf| d.join("settings.ini").is_file();
    fs::read_dir(&all).into_iter().flatten().flatten().map(|e| e.path()).find(with_settings).unwrap_or(usual)
}

/// One of Darner's settings files, by the name the page has for it.
fn file(p: &Place, name: &str) -> R<PathBuf> {
    Ok(match name {
        "settings" => data().join("settings.ini"),
        "menu" => data().join("menu_style.ini"),
        "dlss5" => data().join("dlss5.ini"),
        "controls" => {
            let native = p.dir.join("native");
            let beside = native.ancestors().take(3).map(|d| d.join("controls.ini"));
            var("DARNER_CONTROLS_INI").into_iter().chain(beside).find(|f| f.is_file()).unwrap_or_else(|| data().join("controls.ini"))
        }
        "bindings" => {
            let own = p.dir.join("native").join("bindings.ini");
            var("DARNER_MNK_BINDINGS").unwrap_or_else(|| if own.is_file() { own } else { home().join("bindings.ini") })
        }
        _ => return Err(format!("unknown file {name}")),
    })
}

fn sha256(path: &Path) -> R<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut File::open(path).map_err(text)?, &mut h).map_err(text)?;
    Ok(format!("{:x}", h.finalize()))
}

/// The program's SHA-256, by which its release is known. (Read again only when the file is another one.)
fn sha_of_exe(p: &Place) -> Option<String> {
    static LAST: Mutex<Option<(PathBuf, u64, SystemTime, String)>> = Mutex::new(None);
    let exe = p.exe();
    let m = fs::metadata(&exe).ok()?;
    let at = m.modified().ok()?;
    let mut last = LAST.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((_, _, _, sha)) = last.as_ref().filter(|l| (&l.0, l.1, l.2) == (&exe, m.len(), at)) {
        return Some(sha.clone());
    }
    let sha = sha256(&exe).ok()?;
    *last = Some((exe, m.len(), at, sha.clone()));
    Some(sha)
}

/// The release the program's own logs name for this very file, where the list of releases is not to be had.
fn tag_in_logs(sha: &str) -> Option<String> {
    logs().into_iter().filter(|l| l.0.starts_with("darner-play-")).take(12).find_map(|(name, ..)| {
        let t = fs::read(home().join("logs").join(name)).ok()?;
        let t = String::from_utf8_lossy(&t[..t.len().min(8192)]).into_owned();
        let build = t.split("build ").nth(1)?.split_whitespace().next()?.to_owned();
        t.contains(sha).then_some(build).filter(|b| is_tag(b))
    })
}

fn is_tag(t: &str) -> bool {
    !t.is_empty() && t.len() < 40 && t.starts_with('v') && t.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b)) && !t.contains("..")
}

/// Everything the page shows of Darner.
pub fn state() -> R<Value> {
    let set: BTreeMap<String, String> = std::env::vars().filter(|(k, v)| k.starts_with("DARNER_") && !v.is_empty()).collect();
    let mut out = json!({ "launcher": env!("CARGO_PKG_VERSION"), "config": config(), "env": set });
    let Some(p) = Place::find() else { return Ok(out) };
    let sha = sha_of_exe(&p);
    let mut files = Map::new();
    for name in ["settings", "menu", "controls", "dlss5", "bindings"] {
        let path = file(&p, name)?;
        files.insert(
            name.into(),
            match ini::read(&path) {
                Ok(t) => json!({ "path": path, "there": path.is_file(), "text": if name == "settings" { t.as_str() } else { "" }, "values": ini::entries(&t) }),
                Err(e) => json!({ "path": path, "error": text(e), "values": [] }),
            },
        );
    }
    let game = p.game();
    let more = json!({
        "dir": p.dir, "home": home(), "installed": p.exe().is_file(), "tag": sha.as_deref().and_then(tag_in_logs), "sha": sha, "files": files,
        "game": game, "gameThere": game.as_ref().is_some_and(|g| g.join(GAME).is_file()), "truekeys": p.dir.join("truekeys.ini").is_file(),
        "own": game_values(), "backups": backups(&p).into_iter().map(|b| b.0).collect::<Vec<_>>(), "running": running(&p),
    });
    if let (Value::Object(out), Value::Object(more)) = (&mut out, more) {
        out.extend(more);
    }
    Ok(out)
}

pub fn choose_dir(dir: &Path) -> R<()> {
    configure("dir", json!(dir))
}

/// Notes the game's folder where Darner's own start scripts keep it.
pub fn choose_game(dir: &Path) -> R<()> {
    let p = Place::find().ok_or("Choose the folder of the build first")?;
    if !dir.join(GAME).is_file() {
        return Err(format!("There is no {GAME} in {}", dir.display()));
    }
    ini::write(&p.dir.join("game-dir.txt"), &dir.display().to_string()).map_err(text)
}

// ---- Settings ----

/// Changes lines of one file: `[[section or null, key, value or null], …]`. Null takes the key's line away.
pub fn set(name: &str, changes: &Value) -> R<()> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    let _one = one();
    let path = file(&p, name)?;
    let before = ini::read(&path).map_err(text)?;
    let mut now = before.clone();
    for c in changes.as_array().ok_or("no changes")? {
        let (section, key, value) = (c[0].as_str(), c[1].as_str().unwrap_or_default(), c[2].as_str());
        let word = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
        if !word(key) || !section.is_none_or(word) || value.is_some_and(|v| v.contains(['\n', '\r', ';', '#', '\0'])) {
            return Err(format!("{key} cannot have this value"));
        }
        now = ini::set(&now, section, key, value);
    }
    if now == before {
        return Ok(());
    }
    // The file as it was before the launcher first changed it.
    let first = path.with_extension("ini.before-launcher");
    if path.is_file() && !first.exists() {
        fs::copy(&path, &first).map_err(text)?;
    }
    ini::write(&path, &now).map_err(|e| format!("{}: {e}", path.display()))
}

// ---- Play ----

/// Starts the game without a console window. What Darner says goes to a file, not to a pipe: it may outlive the launcher. If it ends with an error,
/// `failed` gets its last words. The answer: whether there are files for DLSS or FSR, as without a console Darner does not offer to fetch them.
pub fn play(failed: impl FnOnce(String) + Send + 'static) -> R<bool> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    let game = p.game().filter(|g| g.join(GAME).is_file()).ok_or("The game folder is missing")?;
    let said = own().join("last-start.log");
    fs::create_dir_all(own()).map_err(text)?;
    let out = File::create(&said).map_err(text)?;
    let mut c = Command::new(p.exe());
    c.env("DARNER_GAME_DIR", game).current_dir(&p.dir).creation_flags(NO_WINDOW);
    c.stdin(Stdio::null()).stderr(out.try_clone().map_err(text)?).stdout(out);
    let mut c = c.spawn().map_err(|e| format!("darner.exe does not start: {e}"))?;
    std::thread::spawn(move || {
        if c.wait().is_ok_and(|end| !end.success()) {
            failed(last_words(&fs::read(said).unwrap_or_default()));
        }
    });
    let models = [p.dir.join("dlss"), p.dir.clone(), home().join(RUNTIMES[0].2)].iter().any(|d| d.join("nvngx_dlss.dll").is_file());
    Ok(models || home().join(RUNTIMES[1].2).join(RUNTIMES[1].3[0]).is_file())
}

/// The last lines of what a program said, short enough to be shown.
fn last_words(said: &[u8]) -> String {
    let said = String::from_utf8_lossy(said);
    let lines: Vec<&str> = said.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("Press Enter") && !l.contains(" WARN") && !l.contains(" INFO")).collect();
    let words = lines[lines.len().saturating_sub(3)..].join(" ");
    words.chars().skip(words.chars().count().saturating_sub(400)).collect()
}

/// "game": its window is there; "busy": Darner prepares or tidies up; "off".
pub fn running(p: &Place) -> &'static str {
    // (As Windows itself writes them, whatever way the folder was given.)
    let real = |path: &Path| fs::canonicalize(path).ok();
    let (exe, native) = (real(&p.exe()), real(&p.native()));
    let all: Vec<_> = processes().into_iter().filter_map(|(id, path)| Some((id, Some(real(&path)?)))).filter(|(_, path)| *path == exe || *path == native).collect();
    if all.is_empty() {
        return "off";
    }
    let shown = with_windows();
    if all.iter().any(|(id, path)| *path == native && shown.contains(id)) { "game" } else { "busy" }
}

/// The programs called darner.exe that run now.
fn processes() -> Vec<(u32, PathBuf)> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    let mut out = Vec::new();
    // SAFETY: the handles are closed, and the buffers are as long as stated.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return out;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snap, &mut e) != 0;
        while more {
            let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(0);
            if String::from_utf16_lossy(&e.szExeFile[..len]).eq_ignore_ascii_case(EXE) {
                let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, e.th32ProcessID);
                if !h.is_null() {
                    let mut buf = [0u16; 1024];
                    let mut len = buf.len() as u32;
                    if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) != 0 {
                        out.push((e.th32ProcessID, OsString::from_wide(&buf[..len as usize]).into()));
                    }
                    CloseHandle(h);
                }
            }
            more = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
    }
    out
}

/// The processes that have a window to be seen.
fn with_windows() -> Vec<u32> {
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible};
    unsafe extern "system" fn each(w: HWND, all: LPARAM) -> i32 {
        // SAFETY: `all` is the list below, for as long as EnumWindows runs.
        unsafe {
            if IsWindowVisible(w) != 0 {
                let mut id = 0;
                GetWindowThreadProcessId(w, &mut id);
                (*(all as *mut Vec<u32>)).push(id);
            }
        }
        1
    }
    let mut all: Vec<u32> = Vec::new();
    // SAFETY: `each` runs only during this call.
    unsafe { EnumWindows(Some(each), &raw mut all as LPARAM) };
    all
}

// ---- Releases ----

fn curl() -> Command {
    let system = var("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()).join("System32").join("curl.exe");
    let mut c = Command::new(system);
    c.args(["-sSfL", "--proto", "=https", "--connect-timeout", "15", "-A", "dragonfly"]).creation_flags(NO_WINDOW).stdin(Stdio::null());
    c
}

fn get(url: &str) -> R<String> {
    let out = curl().args(["--max-time", "40", url]).output().map_err(|e| format!("curl does not start: {e}"))?;
    if !out.status.success() {
        return Err(format!("No connection: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    String::from_utf8(out.stdout).map_err(text)
}

/// The newest releases, each with the SHA-256 its text names for darner.exe.
pub fn releases() -> R<Value> {
    let all: Value = serde_json::from_str(&get(API)?).map_err(text)?;
    let one = |r: &Value| {
        let body = r["body"].as_str().unwrap_or_default();
        let a = r["assets"].as_array()?.iter().find(|a| a["name"] == EXE)?;
        Some(json!({ "tag": r["tag_name"], "date": r["published_at"], "notes": body, "size": a["size"], "url": a["browser_download_url"], "sha": sum_in(body), "test": r["prerelease"] }))
    };
    Ok(all.as_array().into_iter().flatten().filter(|r| r["draft"] != true).filter_map(one).collect())
}

/// The hash on a line that names the file: "sha256 of darner.exe: <hash>".
fn sum_in(body: &str) -> Option<String> {
    let hash = |w: &&str| w.len() == 64 && w.bytes().all(|c| c.is_ascii_hexdigit());
    body.lines().filter(|l| l.contains(EXE)).find_map(|l| l.split(|c: char| !c.is_ascii_alphanumeric()).find(hash)).map(str::to_lowercase)
}

/// The source files of a release the list of options is made from. One the release does not have is left out.
pub fn sources(tag: &str, paths: &[String]) -> R<Value> {
    if !is_tag(tag) || paths.iter().any(|p| p.contains("..") || p.contains(['?', '#', '%', ' '])) {
        return Err("unknown version".into());
    }
    let get = |p: &String| match get(&format!("{REPO}/raw/tag/{tag}/{p}")) {
        Ok(t) => Ok(Some(t.replace("\r\n", "\n"))),
        Err(e) if e.contains("error: 404") => Ok(None),
        Err(e) => Err(e),
    };
    std::thread::scope(|s| paths.iter().map(|p| (p, s.spawn(move || get(p)))).collect::<Vec<_>>().into_iter().filter_map(|(p, t)| t.join().unwrap_or_else(|_| Err("stopped".into())).transpose().map(|t| Ok((p.clone(), t?)))).collect::<R<BTreeMap<_, _>>>()).map(|m| json!(m))
}

fn catalog_file(tag: &str) -> R<PathBuf> {
    is_tag(tag).then(|| own().join(format!("catalog-{tag}.json"))).ok_or_else(|| "unknown version".into())
}

pub fn catalog(tag: &str) -> R<Value> {
    Ok(fs::read(catalog_file(tag)?).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null))
}

pub fn keep_catalog(tag: &str, c: &Value) -> R<()> {
    ini::write(&catalog_file(tag)?, &c.to_string()).map_err(text)
}

/// The replaced programs, the newest first: release, file.
fn backups(p: &Place) -> Vec<(String, PathBuf)> {
    let mut all: Vec<_> = fs::read_dir(p.kept()).into_iter().flatten().flatten().filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.file_name().into_string().ok()?, e.path()))).collect();
    all.sort_by(|a, b| b.0.cmp(&a.0));
    all.into_iter().filter_map(|(_, name, path)| Some((name.strip_prefix("darner-")?.strip_suffix(".exe")?.to_owned(), path))).collect()
}

/// Puts the release `to` in the place of the program there is (`from`), which is kept. Nothing is put there whose hash is not the release's.
pub fn install(to: &Value, from: &str, progress: impl Fn(u64)) -> R<()> {
    let p = Place::find().ok_or("Choose the folder of the build first")?;
    if running(&p) == "game" {
        return Err("The game is running. Close the game first.".into());
    }
    let _alone = alone()?;
    let field = |k: &str| to[k].as_str().unwrap_or_default();
    let (tag, url, sha, size) = (field("tag"), field("url"), field("sha"), to["size"].as_u64().unwrap_or(0));
    if !is_tag(tag) {
        return Err("unknown version".into());
    }
    let new = p.dir.join("darner.exe.download");
    let kept = backups(&p).into_iter().find(|b| b.0 == tag).map(|b| b.1);
    match kept {
        // Kept from an earlier update; without the release's hash (offline) it counts as it is.
        Some(old) if sha.is_empty() || sha256(&old).is_ok_and(|s| s == sha) => drop(fs::copy(&old, &new).map_err(text)?),
        _ => {
            if sha.len() != 64 {
                return Err(format!("{tag} names no checksum and is not installed"));
            }
            if !url.starts_with(&format!("{REPO}/releases/download/")) {
                return Err("The file is not on Darner's release page".into());
            }
            let done = download(url, &new, None, &progress).and_then(|()| {
                let is = fs::metadata(&new).map_err(text)?.len();
                if is != size || sha256(&new)? != sha {
                    return Err("The checksum does not match. Nothing was changed.".into());
                }
                Ok(())
            });
            if let Err(e) = done {
                let _ = fs::remove_file(&new);
                return Err(e);
            }
        }
    }
    swap(&p, &new, from).inspect_err(|_| drop(fs::remove_file(&new)))?;
    // VI Tools notes the version it installed there; without this it would go on showing the old one.
    let noted = p.dir.join(".vi-tools").join("installed.txt");
    if noted.is_file() {
        let _ = fs::write(noted, tag);
    }
    Ok(())
}

/// Downloads a file, or its bytes from the first to the last of `part`.
fn download(url: &str, to: &Path, part: Option<(u64, u64)>, progress: &impl Fn(u64)) -> R<()> {
    let _ = fs::remove_file(to);
    let mut c = curl();
    if let Some((first, last)) = part {
        c.args(["-r", &format!("{first}-{last}")]);
    }
    let mut c = c.args(["--speed-limit", "1000", "--speed-time", "40", "-o"]).arg(to).arg(url).stderr(Stdio::piped()).spawn().map_err(|e| format!("curl does not start: {e}"))?;
    let status = loop {
        if let Some(s) = c.try_wait().map_err(text)? {
            break s;
        }
        progress(fs::metadata(to).map_or(0, |m| m.len()));
        std::thread::sleep(Duration::from_millis(120));
    };
    if status.success() {
        return Ok(());
    }
    let mut said = String::new();
    let _ = c.stderr.take().map(|mut e| e.read_to_string(&mut said));
    Err(format!("The download stopped: {}", said.trim()))
}

/// The new program takes the old one's name, and the old one goes to the kept ones.
fn swap(p: &Place, new: &Path, from: &str) -> R<()> {
    let exe = p.exe();
    if exe.is_file() {
        fs::create_dir_all(p.kept()).map_err(text)?;
        let name = if is_tag(from) { from.to_owned() } else { sha256(&exe)?[..12].to_owned() };
        let old = p.kept().join(format!("darner-{name}.exe"));
        let _ = fs::remove_file(&old);
        fs::rename(&exe, &old).map_err(|e| format!("darner.exe is locked: {e}"))?;
        // (Its own date is that of its release; the newest kept one is the last replaced.)
        let _ = File::options().write(true).open(&old).and_then(|f| f.set_modified(SystemTime::now()));
        if let Err(e) = fs::rename(new, &exe) {
            let _ = fs::rename(&old, &exe);
            return Err(text(e));
        }
    } else {
        fs::rename(new, &exe).map_err(text)?;
    }
    for (_, old) in backups(p).into_iter().skip(BACKUPS) {
        let _ = fs::remove_file(old);
    }
    Ok(())
}

// ---- The launcher itself ----

const SELF: &str = "https://github.com/jcnnik/dragonfly";
const SELF_API: &str = "https://api.github.com/repos/jcnnik/dragonfly/releases/latest";
const SELF_EXE: &str = "darner-launcher.exe";

/// The newest release of the launcher, with the SHA-256 GitHub lists for its program.
pub fn newest_self() -> R<Value> {
    let r: Value = serde_json::from_str(&get(SELF_API)?).map_err(text)?;
    let a = r["assets"].as_array().into_iter().flatten().find(|a| a["name"] == SELF_EXE).ok_or("no program in the newest release")?;
    let sha = a["digest"].as_str().and_then(|d| d.strip_prefix("sha256:"));
    let version = r["tag_name"].as_str().unwrap_or_default().trim_start_matches('v');
    Ok(json!({ "version": version, "size": a["size"], "url": a["browser_download_url"], "sha": sha, "page": r["html_url"] }))
}

/// Puts the launcher's new program in its place and starts it. The one that runs cannot be written over, but it can be renamed.
pub fn update_self(to: &Value, progress: impl Fn(u64)) -> R<()> {
    let _alone = alone()?;
    let (url, sha) = (to["url"].as_str().unwrap_or_default(), to["sha"].as_str().unwrap_or_default());
    if !url.starts_with(&format!("{SELF}/releases/download/")) || sha.len() != 64 {
        return Err("This release cannot be checked, so it is not installed".into());
    }
    let exe = std::env::current_exe().map_err(text)?;
    let (new, old) = (exe.with_extension("new"), exe.with_extension("old"));
    let done = download(url, &new, None, &progress).and_then(|()| if sha256(&new)? == sha { Ok(()) } else { Err("The checksum does not match. Nothing was changed.".into()) });
    let done = done.and_then(|()| {
        let _ = fs::remove_file(&old);
        fs::rename(&exe, &old).map_err(text)?;
        fs::rename(&new, &exe).and_then(|()| Command::new(&exe).spawn()).map(drop).map_err(|e| {
            let _ = fs::remove_file(&exe);
            let _ = fs::rename(&old, &exe);
            text(e)
        })
    });
    done.inspect_err(|_| drop(fs::remove_file(&new)))
}

// ---- Runtimes: the libraries of NVIDIA, AMD and Intel, which Darner fetches itself ----

/// Name, Darner's command for it, its folder in Darner's, and the files without which it does not count (Darner's `fetched.rs`).
const RUNTIMES: [(&str, &str, &str, &[&str]); 3] = [
    (
        "nvidia",
        "get-dlss",
        "nvidia-sdk\\Streamline\\bin\\x64",
        &["nvngx_dlss.dll", "nvngx_dlssd.dll", "nvngx_dlssg.dll", "sl.interposer.dll", "sl.common.dll", "sl.dlss.dll", "sl.dlss_g.dll", "sl.reflex.dll", "sl.pcl.dll"],
    ),
    ("amd", "get-fsr", "amd-fidelityfx", &["amd_fidelityfx_upscaler_dx12.dll", "amd_fidelityfx_framegeneration_dx12.dll", "amd_fidelityfx_loader_dx12.dll"]),
    ("intel", "get-xess", "intel-xess", &["libxess_fg.dll", "libxell.dll", "libxess.dll"]),
];
/// DLSS 5's library, which Darner does not fetch and NVIDIA's own packages do not have. This is the one NVIDIA signed (310.9.16), which lies as one
/// piece in a public archive: that piece alone is fetched, and counts only with this hash.
const NEURAL_AT: (&str, u64, u64) = ("https://github.com/ShyVortex/dlss-unlocked/releases/download/NR-v0.10.11/dlss-unlocked-standalone-NR-v0.10.11.zip", 546_782_223, 729_391_746);
const NEURAL_SHA: &str = "2bc19bc09a7b89dd44f73e2ac0108fcc586e2154bdd0830f242f4f040e28789f";
/// DLSS 5's library.
const NEURAL: &str = "nvngx_dlssnr.dll";

/// Where DLSS 5's library is, in the order Darner looks.
fn neural(p: &Place) -> Option<PathBuf> {
    [p.dir.join("dlss"), p.dir.clone(), home().join(RUNTIMES[0].2)].into_iter().map(|d| d.join(NEURAL)).find(|f| f.is_file())
}

pub fn runtimes() -> R<Value> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    let mut all: Vec<Value> = RUNTIMES
        .iter()
        .map(|(id, _, dir, files)| {
            let dir = home().join(dir);
            let (there, missing): (Vec<&str>, Vec<&str>) = files.iter().partition(|f| dir.join(f).is_file());
            json!({ "id": id, "dir": dir, "missing": missing, "files": there.iter().map(|f| json!([f, version(&dir.join(f))])).collect::<Vec<_>>() })
        })
        .collect();
    let file = neural(&p);
    all.push(json!({ "id": "neural", "dir": file.as_ref().and_then(|f| f.parent()), "missing": if file.is_some() { vec![] } else { vec![NEURAL] }, "files": file.map(|f| json!([NEURAL, version(&f)])).into_iter().collect::<Vec<_>>() }));
    Ok(json!(all))
}

/// Has Darner fetch the files that are missing. It takes them from their makers and checks each one; `said` gets its words.
pub fn fetch_runtime(id: &str, said: impl Fn(&str)) -> R<()> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    let (_, command, ..) = RUNTIMES.iter().find(|r| r.0 == id).ok_or("unknown runtime")?;
    let _alone = alone()?;
    let mut c = Command::new(p.exe());
    c.args(["--lang", "en", command]).env("DARNER_HOME", home()).current_dir(&p.dir).creation_flags(NO_WINDOW);
    let mut c = c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("darner.exe does not start: {e}"))?;
    // (Both at once: whoever is not read stops when his pipe is full.)
    let errors = c.stderr.take().map(|mut e| std::thread::spawn(move || { let mut b = Vec::new(); let _ = e.read_to_end(&mut b); b }));
    for line in c.stdout.take().into_iter().flat_map(|o| BufReader::new(o).split(b'\n')).map_while(Result::ok) {
        let line = String::from_utf8_lossy(&line).trim().to_owned();
        if !line.is_empty() {
            said(&line);
        }
    }
    let done = c.wait().map_err(text)?;
    if done.success() {
        return Ok(());
    }
    let errors = errors.and_then(|t| t.join().ok()).unwrap_or_default();
    let errors = String::from_utf8_lossy(&errors);
    Err(errors.split(['\n', '\r']).map(str::trim).rfind(|l| l.starts_with("Error") || l.starts_with("error")).unwrap_or("The download did not work").to_owned())
}

/// Fetches DLSS 5's library and puts it beside darner.exe, where Darner looks for it.
pub fn fetch_neural(progress: impl Fn(u64)) -> R<()> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    let _alone = alone()?;
    let (url, first, last) = NEURAL_AT;
    let (packed, new) = (p.dir.join("nvngx_dlssnr.download"), p.dir.join("nvngx_dlssnr.new"));
    let done = download(url, &packed, Some((first, last)), &progress).and_then(|()| {
        // (A server that knows no parts would send the whole archive.)
        if fs::metadata(&packed).map_err(text)?.len() != last - first + 1 {
            return Err("The download is not complete".into());
        }
        let mut from = flate2::read::DeflateDecoder::new(BufReader::new(File::open(&packed).map_err(text)?));
        std::io::copy(&mut from, &mut File::create(&new).map_err(text)?).map_err(text)?;
        if sha256(&new)? != NEURAL_SHA {
            return Err("The checksum does not match. Nothing was changed.".into());
        }
        fs::rename(&new, p.dir.join(NEURAL)).map_err(text)
    });
    let _ = fs::remove_file(&packed);
    let _ = fs::remove_file(&new);
    done
}

/// Puts the player's own copy of DLSS 5's library beside darner.exe.
pub fn take_neural(file: &Path) -> R<()> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    if !file.file_name().is_some_and(|n| n.eq_ignore_ascii_case(NEURAL)) {
        return Err(format!("The file has to be called {NEURAL}"));
    }
    let to = p.dir.join(NEURAL);
    if to.exists() {
        return Err(format!("{} is there already", to.display()));
    }
    fs::copy(file, to).map(drop).map_err(text)
}

/// A library's version, as its maker wrote it in: 310.9.16.
fn version(file: &Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO};
    let name: Vec<u16> = file.as_os_str().encode_wide().chain([0]).collect();
    let root = [u16::from(b'\\'), 0];
    // SAFETY: the buffer is as long as stated and outlives what points into it, which is read only if it is long enough.
    unsafe {
        let len = GetFileVersionInfoSizeW(name.as_ptr(), std::ptr::null_mut());
        let mut info = vec![0u8; len as usize];
        if len == 0 || GetFileVersionInfoW(name.as_ptr(), 0, len, info.as_mut_ptr().cast()) == 0 {
            return None;
        }
        let (mut at, mut size) = (std::ptr::null_mut(), 0);
        if VerQueryValueW(info.as_ptr().cast(), root.as_ptr(), &mut at, &mut size) == 0 || (size as usize) < size_of::<VS_FIXEDFILEINFO>() {
            return None;
        }
        let v: VS_FIXEDFILEINFO = std::ptr::read_unaligned(at.cast());
        let parts = [v.dwFileVersionMS >> 16, v.dwFileVersionMS & 0xFFFF, v.dwFileVersionLS >> 16, v.dwFileVersionLS & 0xFFFF];
        let parts = if parts[3] == 0 { &parts[..3] } else { &parts[..] };
        Some(parts.iter().map(u32::to_string).collect::<Vec<_>>().join("."))
    }
}

// ---- Mods, achievements, logs, folders ----

const OFF: &str = ".off";

fn mod_folders(p: &Place) -> Vec<PathBuf> {
    let mut all = Vec::new();
    for d in [p.dir.join("mods"), local().join("darner").join("mods"), p.dir.join("native").join("mods")] {
        if d.is_dir() && !all.contains(&d) {
            all.push(d);
        }
    }
    all
}

pub fn mods() -> R<Value> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    let mut all = Vec::new();
    for dir in mod_folders(&p) {
        for e in fs::read_dir(&dir).map_err(text)?.flatten().filter(|e| e.path().is_file()) {
            let Ok(name) = e.file_name().into_string() else { continue };
            let plain = name.strip_suffix(OFF).unwrap_or(&name);
            if [".dll", ".asi"].iter().any(|x| plain.to_ascii_lowercase().ends_with(x)) {
                all.push(json!({ "name": plain, "on": plain.len() == name.len(), "dir": dir, "size": e.metadata().map_or(0, |m| m.len()) }));
            }
        }
    }
    all.sort_by_key(|m| m["name"].as_str().unwrap_or_default().to_lowercase());
    Ok(json!(all))
}

/// Darner loads every .dll and .asi: one that is off has another ending.
pub fn turn_mod(dir: &Path, name: &str, on: bool) -> R<()> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    if !mod_folders(&p).iter().any(|d| d == dir) || name.contains(['/', '\\', ':']) {
        return Err("unknown mod".into());
    }
    let (as_on, as_off) = (dir.join(name), dir.join(format!("{name}{OFF}")));
    let (is, to) = if on { (as_off, as_on) } else { (as_on, as_off) };
    if to.exists() {
        return Err(format!("{} is there already", to.display()));
    }
    fs::rename(is, to).map_err(|e| format!("{name}: {e}"))
}

/// Achievements: `[[id, percent, time], …]`.
pub fn achievements() -> Value {
    let t = fs::read_to_string(home().join("Achievements").join("progress.txt")).unwrap_or_default();
    t.lines().filter_map(|l| l.split_whitespace().map(|n| n.parse().ok()).collect::<Option<Vec<u64>>>()).filter(|l| l.len() == 3).map(|l| json!(l)).collect()
}

/// Darner's logs, the newest first: name, bytes, seconds since 1970.
fn logs() -> Vec<(String, u64, u64)> {
    let time = |m: &fs::Metadata| m.modified().ok()?.duration_since(SystemTime::UNIX_EPOCH).ok().map(|d| d.as_secs());
    let mut all: Vec<_> = fs::read_dir(home().join("logs")).into_iter().flatten().flatten().filter_map(|e| {
        let (name, m) = (e.file_name().into_string().ok()?, e.metadata().ok()?);
        (m.is_file() && (name.ends_with(".log") || name.ends_with(".txt"))).then(|| Some((name, m.len(), time(&m)?)))?
    }).collect();
    all.sort_by(|a, b| b.2.cmp(&a.2));
    all
}

pub fn log_list() -> Value {
    json!(logs().into_iter().take(30).collect::<Vec<_>>())
}

/// What the game has for its settings by itself, as far as Darner's last starts say it: "name = value (it had this)" for each one that was changed.
fn game_values() -> BTreeMap<String, String> {
    let mut all = BTreeMap::new();
    // (Each console has its own: only starts since the last change of it count.)
    let since = config().get("consoleAt").and_then(Value::as_u64).unwrap_or(0);
    for (name, ..) in logs().into_iter().filter(|l| l.0.ends_with("-native.log") && l.2 > since).take(3) {
        let mut t = Vec::new();
        let _ = File::open(home().join("logs").join(name)).map(|f| f.take(256 * 1024).read_to_end(&mut t));
        let t = String::from_utf8_lossy(&t);
        let Some(line) = t.split("the engine's first ones: ").nth(1).and_then(|l| l.lines().next()) else { continue };
        for (key, had) in line.split("), ").filter_map(|e| Some((e.split_once(" = ")?.0, e.split_once("(it had ")?.1.trim_end_matches(')')))) {
            all.entry(key.to_owned()).or_insert_with(|| had.to_owned());
        }
    }
    all
}

/// The end of a log.
pub fn log(name: &str) -> R<String> {
    const MOST: u64 = 160 * 1024;
    if !logs().iter().any(|l| l.0 == name) {
        return Err("this log is gone".into());
    }
    let mut f = File::open(home().join("logs").join(name)).map_err(text)?;
    let len = f.metadata().map_err(text)?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(MOST))).map_err(text)?;
    let mut b = Vec::new();
    f.read_to_end(&mut b).map_err(text)?;
    Ok(String::from_utf8_lossy(&b).into_owned())
}

/// Darner's own bundle of logs and settings for a report. Its words say where it is.
pub fn zip_logs() -> R<String> {
    let p = Place::find().ok_or("darner.exe is not there")?;
    let out = Command::new(p.exe()).args(["--lang", "en", "zip-logs"]).current_dir(&p.dir).stdin(Stdio::null()).creation_flags(NO_WINDOW).output().map_err(text)?;
    let said = [out.stdout, out.stderr].concat();
    let said = String::from_utf8_lossy(&said).trim().to_owned();
    if out.status.success() { Ok(said) } else { Err(said) }
}

pub fn open(what: &str) -> R<()> {
    let p = Place::find();
    let path = match (what, &p) {
        (url, _) if url.starts_with("https://") => PathBuf::from(url),
        ("home", _) => home(),
        ("data", _) => data(),
        ("logs", _) => home().join("logs"),
        ("mods", Some(p)) => match mod_folders(p).into_iter().next() {
            Some(d) => d,
            None => {
                let d = local().join("darner").join("mods");
                fs::create_dir_all(&d).map_err(text)?;
                d
            }
        },
        ("darner", Some(p)) => p.dir.clone(),
        ("truekeys", Some(p)) => p.dir.join("truekeys.ini"),
        ("game", Some(p)) => p.game().ok_or("The game folder is missing")?,
        _ => return Err(format!("{what} is not there")),
    };
    show(&path)
}

fn show(path: &Path) -> R<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain([0]).collect::<Vec<u16>>();
    let (verb, file) = (wide("open".as_ref()), wide(path.as_os_str()));
    // SAFETY: both texts end with a nought and live through the call.
    let h = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
    if h as usize > 32 { Ok(()) } else { Err(format!("{} cannot be opened", path.display())) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hash_is_the_one_beside_the_programs_name() {
        let (a, b) = ("a".repeat(64), "B".repeat(64));
        assert_eq!(sum_in(&format!("sha256 of other.zip: {a}\n\nsha256 of darner.exe: {b}\n")), Some(b.to_lowercase()));
        assert_eq!(sum_in(&format!("darner.exe is new\n{a}")), None);
    }

    #[test]
    fn the_last_words_are_the_last_lines() {
        assert_eq!(last_words(b"one\r\ntwo\r\n\r\nthree\r\nfour\r\n"), "two three four");
        assert_eq!(last_words(b""), "");
        assert_eq!(last_words("\u{e4}".repeat(900).as_bytes()).chars().count(), 400);
    }

    #[test]
    fn a_tag_is_no_path() {
        assert!(is_tag("v2026.12.27.01") && is_tag("v2026.12.27.01-test"));
        assert!(!is_tag("v1/../x") && !is_tag("v1..2") && !is_tag("") && !is_tag("v1\\x") && !is_tag("main"));
    }

    #[test]
    fn the_game_is_found_nearby_if_there_is_only_one() {
        let root = std::env::temp_dir().join(format!("dragonfly-game-{}", std::process::id()));
        let p = Place { dir: root.join("Builds").join("Darner") };
        std::env::set_var("DARNER_HOME", &p.dir);
        let (one, two) = (root.join("Game"), root.join("Builds").join("Other"));
        for d in [&p.dir, &one, &two] {
            fs::create_dir_all(d).unwrap();
        }
        assert_eq!(p.game_nearby(), None);
        fs::write(one.join(GAME), "").unwrap();
        assert_eq!(p.game(), Some(one.clone()));
        fs::write(two.join(GAME), "").unwrap();
        assert_eq!(p.game_nearby(), None);
        fs::write(p.dir.join("game-folder.txt"), format!("{}\r\n", one.display())).unwrap();
        assert_eq!(p.game(), Some(one));
        // What is noted counts before what is found, and Darner's own folder before both.
        fs::write(p.dir.join("game-dir.txt"), two.display().to_string()).unwrap();
        assert_eq!(p.game(), Some(two));
        fs::write(p.dir.join(GAME), "").unwrap();
        assert_eq!(p.game(), Some(p.dir.clone()));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_replaced_program_is_kept_and_only_the_last_ones() {
        let dir = std::env::temp_dir().join(format!("dragonfly-swap-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = Place { dir: dir.clone() };
        let new = dir.join("new");
        fs::write(p.exe(), "0").unwrap();
        for n in 1..=5 {
            fs::write(&new, n.to_string()).unwrap();
            swap(&p, &new, &format!("v{}", n - 1)).unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(fs::read_to_string(p.exe()).unwrap(), "5");
        assert_eq!(backups(&p).into_iter().map(|b| b.0).collect::<Vec<_>>(), ["v4", "v3", "v2"]);
        assert_eq!(fs::read_to_string(&backups(&p)[0].1).unwrap(), "4");
        fs::remove_dir_all(dir).unwrap();
    }
}
