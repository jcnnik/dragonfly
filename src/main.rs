//! Dragonfly, a launcher. The page in `ui/` is the launcher; this program shows it in a window and does what a page cannot (`darner.rs`).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod darner;
mod ini;

use std::borrow::Cow;
use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows};
use tao::window::{Icon, ResizeDirection, WindowBuilder};
use wry::http::{Request, Response};
use wry::{WebContext, WebViewBuilder};

enum Do {
    /// Something for the page: its handler and what it gets.
    Tell(&'static str, Value),
    Window(String),
}

const PAGE: &str = "http://app.localhost/";

fn asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    Some(match path {
        "/" => ("text/html; charset=utf-8", include_bytes!("../ui/index.html")),
        "/style.css" => ("text/css; charset=utf-8", include_bytes!("../ui/style.css")),
        "/app.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/app.js")),
        "/wing.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/wing.js")),
        "/catalog.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/catalog.js")),
        "/catalog.json" => ("application/json", include_bytes!("../ui/catalog.json")),
        "/mona.woff2" => ("font/woff2", include_bytes!("../ui/mona.woff2")),
        _ => return None,
    })
}

fn serve(request: &Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let (status, (kind, body)) = asset(request.uri().path()).map_or((404, ("text/plain", &b""[..])), |a| (200, a));
    let made = Response::builder()
        .status(status)
        .header("Content-Type", kind)
        .header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
        .body(Cow::Borrowed(body));
    made.unwrap_or_default()
}

/// What the page asks for: `{ id, cmd, args }`. The answer goes back under the same id.
fn answer(cmd: &str, a: &Value, tell: &EventLoopProxy<Do>) -> darner::R<Value> {
    let word = |i: usize| a[i].as_str().unwrap_or_default();
    let done = |r: darner::R<()>| r.map(|()| Value::Null);
    match cmd {
        "state" => darner::state(),
        "configure" => done(darner::configure(word(0), a[1].clone())),
        "set" => done(darner::set(word(0), &a[1])),
        "play" => {
            let tell = tell.clone();
            darner::play(move |why| drop(tell.send_event(Do::Tell("failed", json!(why))))).map(Value::from)
        }
        "releases" => darner::releases(),
        "install" => done(darner::install(&a[0], word(1), |bytes| drop(tell.send_event(Do::Tell("download", json!(bytes)))))),
        "selfRelease" => darner::newest_self(),
        "updateSelf" => {
            darner::update_self(&a[0], |bytes| drop(tell.send_event(Do::Tell("download", json!(bytes)))))?;
            let _ = tell.send_event(Do::Window("close".into()));
            Ok(Value::Null)
        }
        "sources" => darner::sources(word(0), &a[1].as_array().into_iter().flatten().filter_map(|p| p.as_str().map(str::to_owned)).collect::<Vec<_>>()),
        "catalog" => darner::catalog(word(0)),
        "keepCatalog" => done(darner::keep_catalog(word(0), &a[1])),
        "runtimes" => darner::runtimes(),
        "fetchRuntime" if word(0) == "neural" => done(darner::fetch_neural(|bytes| drop(tell.send_event(Do::Tell("fetching", json!(bytes)))))),
        "fetchRuntime" => done(darner::fetch_runtime(word(0), |line| drop(tell.send_event(Do::Tell("fetching", json!(line)))))),
        "takeNeural" => {
            let Some(file) = rfd::FileDialog::new().set_title("Choose nvngx_dlssnr.dll").add_filter("DLSS 5", &["dll"]).pick_file() else { return Ok(json!(false)) };
            darner::take_neural(&file).map(|()| json!(true))
        }
        "mods" => darner::mods(),
        "turnMod" => done(darner::turn_mod(Path::new(word(0)), word(1), a[2] == true)),
        "achievements" => Ok(darner::achievements()),
        "logs" => Ok(darner::log_list()),
        "log" => darner::log(word(0)).map(Value::from),
        "zipLogs" => darner::zip_logs().map(Value::from),
        "open" => done(darner::open(word(0))),
        "pick" => {
            let game = word(0) == "game";
            let title = if game { "Choose the game folder (with game_scarlett_master.exe)" } else { "Choose the folder of the build (with darner.exe)" };
            let Some(dir) = rfd::FileDialog::new().set_title(title).pick_folder() else { return Ok(json!(false)) };
            if game { darner::choose_game(&dir)? } else { darner::choose_dir(&dir)? }
            Ok(json!(true))
        }
        _ => Err(format!("unknown command {cmd}")),
    }
}

/// Tells the page when Darner starts or ends.
fn watch(tell: EventLoopProxy<Do>) {
    let mut last = "";
    loop {
        let now = darner::Place::find().map_or("off", |p| darner::running(&p));
        if now != last {
            if tell.send_event(Do::Tell("running", json!(now))).is_err() {
                return;
            }
            if now == "game" && !last.is_empty() {
                match darner::config().get("afterStart").and_then(Value::as_str) {
                    Some("keep") => {}
                    Some("close") => drop(tell.send_event(Do::Window("close".into()))),
                    _ => drop(tell.send_event(Do::Window("min".into()))),
                }
            }
            last = now;
        }
        std::thread::sleep(Duration::from_millis(1500));
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    darner::tidy_up();
    let events = EventLoopBuilder::<Do>::with_user_event().build();
    let window = WindowBuilder::new()
        .with_title("Dragonfly")
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_window_icon(Icon::from_resource(1, None).ok())
        .with_inner_size(LogicalSize::new(1240.0, 780.0))
        .with_min_inner_size(LogicalSize::new(1000.0, 640.0))
        .with_visible(false)
        .build(&events)?;
    if let Some(screen) = window.current_monitor() {
        let (s, w) = (screen.size(), window.outer_size());
        let at = |whole: u32, part: u32| whole.saturating_sub(part) as i32 / 2;
        window.set_outer_position(tao::dpi::PhysicalPosition::new(screen.position().x + at(s.width, w.width), screen.position().y + at(s.height, w.height)));
    }

    let tell = events.create_proxy();
    let mut context = WebContext::new(Some(darner::own().join("webview")));
    let page = WebViewBuilder::new_with_web_context(&mut context)
        .with_custom_protocol("app".into(), |_, request| serve(&request))
        .with_url(PAGE)
        .with_navigation_handler(|url| url.starts_with(PAGE))
        .with_background_color((9, 19, 21, 255))
        .with_devtools(cfg!(debug_assertions))
        .with_ipc_handler(move |request| {
            let Ok(ask) = serde_json::from_str::<Value>(request.body()) else { return };
            let cmd = ask["cmd"].as_str().unwrap_or_default().to_owned();
            if cmd == "window" {
                let _ = tell.send_event(Do::Window(ask["args"][0].as_str().unwrap_or_default().into()));
                return;
            }
            let tell = tell.clone();
            std::thread::spawn(move || {
                let said = match answer(&cmd, &ask["args"], &tell) {
                    Ok(v) => json!({ "id": ask["id"], "ok": v }),
                    Err(e) => json!({ "id": ask["id"], "error": e }),
                };
                let _ = tell.send_event(Do::Tell("answer", said));
            });
        })
        .build(&window)?;

    let tell = events.create_proxy();
    std::thread::spawn(move || watch(tell));
    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *flow = ControlFlow::Exit,
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => {
                let _ = page.evaluate_script(&format!("host.maximized({})", window.is_maximized()));
            }
            // (JSON is JavaScript, so what is told can be put there as it is.)
            Event::UserEvent(Do::Tell(what, v)) => drop(page.evaluate_script(&format!("host.{what}({v})"))),
            Event::UserEvent(Do::Window(what)) => match what.as_str() {
                "show" => {
                    window.set_visible(true);
                    window.set_focus();
                }
                "close" => *flow = ControlFlow::Exit,
                "min" => window.set_minimized(true),
                "max" => window.set_maximized(!window.is_maximized()),
                "drag" => drop(window.drag_window()),
                side => {
                    let to = match side {
                        "n" => ResizeDirection::North,
                        "s" => ResizeDirection::South,
                        "e" => ResizeDirection::East,
                        "w" => ResizeDirection::West,
                        "ne" => ResizeDirection::NorthEast,
                        "nw" => ResizeDirection::NorthWest,
                        "se" => ResizeDirection::SouthEast,
                        "sw" => ResizeDirection::SouthWest,
                        _ => return,
                    };
                    let _ = window.drag_resize_window(to);
                }
            },
            _ => {}
        }
    })
}
