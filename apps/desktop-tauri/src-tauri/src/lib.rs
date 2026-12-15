//! Comms Desktop (Tauri): the Comms inbox in its own window, for the people
//! who answer customers. The server (database, iMessage, everything) runs
//! elsewhere, usually on the office Mac with Comms for Mac; this app connects
//! to it.
//!
//! What it adds over a browser tab: an unread badge on the taskbar / dock,
//! notifications that work with the window closed, a tray icon, opening at
//! sign-in, finding the office Mac by itself, and telling you about updates.
//!
//! The same app as `apps/desktop` (Electron), built on the system's own web
//! view so the download is a few MB instead of ~100.

mod badge;
mod servers;
mod settings;

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::menu::{
    CheckMenuItem, CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem,
    SubmenuBuilder,
};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, RunEvent, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_notification::NotificationExt;

use settings::SettingsStore;

const MAIN: &str = "main";
const RELEASES: &str = "https://github.com/shifulaboratories/comms/releases/latest";
const LATEST_API: &str = "https://api.github.com/repos/shifulaboratories/comms/releases/latest";

/// Runs before every page in the window. On the Comms server's pages it
/// offers `window.commsDesktop`, which the web app uses for the taskbar /
/// dock badge and to bring this window forward, and a `Notification` that
/// shows a native one. Our own connect / offline pages load `bridge.js`.
const PAGE_BRIDGE: &str = include_str!("page-bridge.js");

struct State {
    settings: SettingsStore,
    unread: u32,
    retry: Option<tauri::async_runtime::JoinHandle<()>>,
    tray: Option<TrayIcon>,
    login_items: Vec<CheckMenuItem<tauri::Wry>>,
    quitting: bool,
    told_about: Option<String>,
    zoom: f64,
}

type AppState = Mutex<State>;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // One window, one tray icon: a second launch just brings the first forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_window(app)
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            set_badge,
            focus_window,
            notify,
            connect_state,
            connect_discover,
            connect_use,
            connect_retry,
            connect_change,
        ])
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            app.manage::<AppState>(Mutex::new(State {
                settings: SettingsStore::open(&dir),
                unread: 0,
                retry: None,
                tray: None,
                login_items: vec![],
                quitting: false,
                told_about: None,
                zoom: 1.0,
            }));
            let handle = app.handle().clone();
            create_window(&handle)?;
            build_menus(&handle)?;
            set_up_updates(&handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting Comms Desktop");

    app.run(|app, event| match event {
        RunEvent::ExitRequested { .. } => {
            app.state::<AppState>().lock().unwrap().quitting = true;
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_window(app),
        _ => {}
    });
}

// ─── Window ──────────────────────────────────────────────────────────────────

fn create_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let server = server_url(app);
    let start = match &server {
        Some(s) => WebviewUrl::External(join(s, "/inbox")),
        None => WebviewUrl::App("connect.html".into()),
    };
    let nav_app = app.clone();
    let open_app = app.clone();
    let load_app = app.clone();
    let win = WebviewWindowBuilder::new(app, MAIN, start)
        .title("Comms")
        .inner_size(1280.0, 840.0)
        .min_inner_size(720.0, 480.0)
        .background_color(tauri::window::Color(0x17, 0x18, 0x1a, 0xff))
        .visible(false)
        .zoom_hotkeys_enabled(true)
        .initialization_script(PAGE_BRIDGE)
        .on_navigation(move |url| allow_navigation(&nav_app, url))
        .on_new_window(move |url, _features| {
            // Links to anywhere but the Comms server open in the normal browser.
            if is_server_page(&open_app, &url) && !url.path().starts_with("/api/") {
                if let Some(w) = open_app.get_webview_window(MAIN) {
                    let _ = w.navigate(url);
                }
            } else if matches!(url.scheme(), "http" | "https" | "mailto" | "tel" | "sms") {
                open_external(&url);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |_win, payload| {
            // The web view shows its own error page when the server is away;
            // swap it for ours, which reconnects by itself.
            if payload.event() == PageLoadEvent::Finished
                && is_server_page(&load_app, payload.url())
            {
                let app = load_app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(server) = server_url(&app) {
                        if !servers::is_comms(&server, Duration::from_secs(4)).await {
                            show_offline(&app, "Not answering");
                        }
                    }
                });
            }
        })
        .build()?;

    let close_app = app.clone();
    win.on_window_event(move |event| {
        // Closing the window keeps Comms running in the tray so notifications
        // still arrive; Quit (tray menu, ⌘Q) really quits.
        if let WindowEvent::CloseRequested { api, .. } = event {
            let quitting = close_app.state::<AppState>().lock().unwrap().quitting;
            if !quitting {
                api.prevent_close();
                if let Some(w) = close_app.get_webview_window(MAIN) {
                    let _ = w.hide();
                }
            }
        }
    });

    // Started at sign-in: stay in the tray (or dock) until someone clicks.
    let start_hidden = std::env::args().any(|a| a == "--hidden");
    if !start_hidden || server.is_none() {
        let _ = win.show();
        let _ = win.set_focus();
    }
    Ok(win)
}

fn show_window(app: &AppHandle) {
    let win = match app.get_webview_window(MAIN) {
        Some(w) => w,
        None => match create_window(app) {
            Ok(w) => w,
            Err(_) => return,
        },
    };
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}

fn server_url(app: &AppHandle) -> Option<String> {
    app.state::<AppState>()
        .lock()
        .unwrap()
        .settings
        .data
        .server_url
        .clone()
}

fn join(origin: &str, route: &str) -> Url {
    Url::parse(origin)
        .and_then(|o| o.join(route))
        .unwrap_or_else(|_| Url::parse("about:blank").unwrap())
}

fn is_server_page(app: &AppHandle, url: &Url) -> bool {
    match server_url(app) {
        Some(s) => servers::origin_of(url.as_str()).as_deref() == Some(s.as_str()),
        None => false,
    }
}

/// The app's own pages: `tauri://localhost` (Mac, Linux) or
/// `http(s)://tauri.localhost` (Windows).
fn is_own_page(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
}

fn allow_navigation(app: &AppHandle, url: &Url) -> bool {
    let _ = app;
    if is_own_page(url) || matches!(url.scheme(), "http" | "https" | "about" | "data" | "blob") {
        return true;
    }
    if matches!(url.scheme(), "mailto" | "tel" | "sms") {
        open_external(url);
    }
    false
}

fn open_external(url: &Url) {
    let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
}

fn open_server(app: &AppHandle, origin: &str, route: &str) {
    clear_retry(app);
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.navigate(join(origin, route));
    }
}

fn show_connect(app: &AppHandle) {
    clear_retry(app);
    set_unread(app, 0);
    navigate_own(app, "connect.html");
}

fn show_offline(app: &AppHandle, reason: &str) {
    let Some(server) = server_url(app) else {
        return;
    };
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    q.append_pair("server", &server)
        .append_pair("reason", reason);
    navigate_own(app, &format!("offline.html?{}", q.finish()));
    // Come back by itself once the server answers again.
    clear_retry(app);
    let a = app.clone();
    let task = tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(10)).await;
            if servers::is_comms(&server, Duration::from_secs(3)).await {
                // Don't abort ourselves from inside: just go.
                a.state::<AppState>().lock().unwrap().retry = None;
                if let Some(w) = a.get_webview_window(MAIN) {
                    let _ = w.navigate(join(&server, "/inbox"));
                }
                break;
            }
        }
    });
    app.state::<AppState>().lock().unwrap().retry = Some(task);
}

fn clear_retry(app: &AppHandle) {
    if let Some(t) = app.state::<AppState>().lock().unwrap().retry.take() {
        t.abort();
    }
}

/// Our own bundled pages, whatever the platform calls their origin.
fn navigate_own(app: &AppHandle, page: &str) {
    let Some(w) = app.get_webview_window(MAIN) else {
        return;
    };
    let base = if cfg!(windows) {
        "http://tauri.localhost/"
    } else {
        "tauri://localhost/"
    };
    if let Ok(url) = Url::parse(base).and_then(|b| b.join(page)) {
        let _ = w.navigate(url);
    }
}

// ─── Unread badge ────────────────────────────────────────────────────────────

fn set_unread(app: &AppHandle, count: u32) {
    let tray = {
        let state = app.state::<AppState>();
        let mut s = state.lock().unwrap();
        s.unread = count;
        s.tray.clone()
    };
    if let Some(w) = app.get_webview_window(MAIN) {
        #[cfg(windows)]
        {
            let icon = (count > 0).then(|| {
                tauri::image::Image::new_owned(badge::render(count), badge::SIZE, badge::SIZE)
            });
            let _ = w.set_overlay_icon(icon);
        }
        #[cfg(not(windows))]
        {
            let _ = w.set_badge_count((count > 0).then_some(count as i64));
        }
    }
    if let Some(t) = tray {
        let tip = if count > 0 {
            format!("Comms: {} waiting", badge::label(count))
        } else {
            "Comms".into()
        };
        let _ = t.set_tooltip(Some(tip));
    }
}

// ─── Tray & menus ────────────────────────────────────────────────────────────

fn build_menus(app: &AppHandle) -> tauri::Result<()> {
    let login = !cfg!(target_os = "linux");
    if cfg!(target_os = "macos") {
        // The menu bar, with Edit so ⌘C / ⌘V work in the page.
        let mut app_menu = SubmenuBuilder::new(app, "Comms")
            .about(None)
            .separator()
            .item(&MenuItemBuilder::with_id("change", "Change server…").build(app)?);
        if login {
            let item = login_item(app)?;
            app_menu = app_menu.item(&item);
        }
        app_menu = app_menu
            .item(&MenuItemBuilder::with_id("updates", "Check for updates…").build(app)?)
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit();
        let edit = SubmenuBuilder::new(app, "Edit")
            .undo()
            .redo()
            .separator()
            .cut()
            .copy()
            .paste()
            .select_all()
            .build()?;
        let view = SubmenuBuilder::new(app, "View")
            .item(
                &MenuItemBuilder::with_id("reload", "Reload")
                    .accelerator("CmdOrCtrl+R")
                    .build(app)?,
            )
            .separator()
            .item(
                &MenuItemBuilder::with_id("zoom-reset", "Actual Size")
                    .accelerator("CmdOrCtrl+0")
                    .build(app)?,
            )
            .item(
                &MenuItemBuilder::with_id("zoom-in", "Zoom In")
                    .accelerator("CmdOrCtrl+=")
                    .build(app)?,
            )
            .item(
                &MenuItemBuilder::with_id("zoom-out", "Zoom Out")
                    .accelerator("CmdOrCtrl+-")
                    .build(app)?,
            )
            .separator()
            .fullscreen()
            .build()?;
        let go = SubmenuBuilder::new(app, "Go")
            .item(
                &MenuItemBuilder::with_id("back", "Back")
                    .accelerator("CmdOrCtrl+[")
                    .build(app)?,
            )
            .item(
                &MenuItemBuilder::with_id("forward", "Forward")
                    .accelerator("CmdOrCtrl+]")
                    .build(app)?,
            )
            .build()?;
        let window = SubmenuBuilder::new(app, "Window")
            .minimize()
            .item(&PredefinedMenuItem::close_window(app, None)?)
            .build()?;
        let menu = MenuBuilder::new(app)
            .items(&[&app_menu.build()?, &edit, &view, &go, &window])
            .build()?;
        app.set_menu(menu)?;
    } else {
        // Windows and Linux: no menu bar (the Electron app hid it too); the
        // tray has the app's own items, and the web view's own shortcuts
        // (Ctrl+C, Ctrl+R, Ctrl+/-, Alt+←) work as in a browser.
        let mut items = MenuBuilder::new(app)
            .item(&MenuItemBuilder::with_id("open", "Open Comms").build(app)?)
            .item(&MenuItemBuilder::with_id("change", "Change server…").build(app)?);
        if login {
            items = items.item(&login_item(app)?);
        }
        let menu: Menu<tauri::Wry> = items
            .item(&MenuItemBuilder::with_id("updates", "Check for updates…").build(app)?)
            .separator()
            .item(&MenuItemBuilder::with_id("quit", "Quit Comms").build(app)?)
            .build()?;
        let tray = TrayIconBuilder::with_id("comms")
            .icon(tauri::include_image!("icons/tray.png"))
            .tooltip("Comms")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_window(tray.app_handle());
                }
            })
            .build(app)?;
        app.state::<AppState>().lock().unwrap().tray = Some(tray);
    }
    app.on_menu_event(|app, event| on_menu(app, event.id().as_ref()));
    Ok(())
}

fn login_item(app: &AppHandle) -> tauri::Result<CheckMenuItem<tauri::Wry>> {
    let item = CheckMenuItemBuilder::with_id("login", "Open when I sign in")
        .checked(open_at_login(app))
        .build(app)?;
    app.state::<AppState>()
        .lock()
        .unwrap()
        .login_items
        .push(item.clone());
    Ok(item)
}

fn on_menu(app: &AppHandle, id: &str) {
    let win = app.get_webview_window(MAIN);
    match id {
        "open" => show_window(app),
        "change" => {
            show_window(app);
            show_connect(app);
        }
        "login" => {
            let on = !open_at_login(app);
            set_open_at_login(app, on);
        }
        "updates" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { check_for_updates(&app, true).await });
        }
        "quit" => {
            app.state::<AppState>().lock().unwrap().quitting = true;
            app.exit(0);
        }
        "reload" => {
            if let Some(w) = win {
                let _ = w.eval("location.reload()");
            }
        }
        "back" => {
            if let Some(w) = win {
                let _ = w.eval("history.back()");
            }
        }
        "forward" => {
            if let Some(w) = win {
                let _ = w.eval("history.forward()");
            }
        }
        "zoom-in" | "zoom-out" | "zoom-reset" => {
            let zoom = {
                let state = app.state::<AppState>();
                let mut s = state.lock().unwrap();
                s.zoom = match id {
                    "zoom-in" => (s.zoom * 1.1).min(3.0),
                    "zoom-out" => (s.zoom / 1.1).max(0.3),
                    _ => 1.0,
                };
                s.zoom
            };
            if let Some(w) = win {
                let _ = w.set_zoom(zoom);
            }
        }
        _ => {}
    }
}

fn open_at_login(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

fn set_open_at_login(app: &AppHandle, on: bool) {
    if cfg!(target_os = "linux") {
        return;
    }
    let al = app.autolaunch();
    let _ = if on { al.enable() } else { al.disable() };
    let now = open_at_login(app);
    let items = app.state::<AppState>().lock().unwrap().login_items.clone();
    for item in items {
        let _ = item.set_checked(now);
    }
}

// ─── Updates ─────────────────────────────────────────────────────────────────

/// Looks at the latest GitHub release. Installing stays one click away (the
/// download link) until the release carries signed Tauri update bundles.
fn set_up_updates(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            check_for_updates(&app, false).await;
            tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
        }
    });
}

async fn latest_version() -> Result<String, String> {
    let res = reqwest::Client::builder()
        .user_agent(concat!("CommsDesktop/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?
        .get(LATEST_API)
        .header("accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("GitHub said {}", res.status()));
    }
    let body: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    body.get("tag_name")
        .and_then(|t| t.as_str())
        .map(|t| t.trim_start_matches('v').to_string())
        .ok_or_else(|| "no release yet".into())
}

/// `a` is newer than `b`, comparing dotted numbers (pre-release tails ignored).
fn newer(a: &str, b: &str) -> bool {
    let parse = |s: &str| -> Vec<u64> {
        s.split(['-', '+'])
            .next()
            .unwrap_or("")
            .split('.')
            .map(|p| p.parse().unwrap_or(0))
            .collect()
    };
    let (a, b) = (parse(a), parse(b));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (
            a.get(i).copied().unwrap_or(0),
            b.get(i).copied().unwrap_or(0),
        );
        if x != y {
            return x > y;
        }
    }
    false
}

fn download_url() -> String {
    let file = if cfg!(windows) {
        "Comms-Desktop-Tauri-Setup.exe"
    } else if cfg!(target_os = "macos") {
        "Comms-Desktop-Tauri-Mac.dmg"
    } else {
        "Comms-Desktop-Tauri-Linux.AppImage"
    };
    format!("{RELEASES}/download/{file}")
}

async fn check_for_updates(app: &AppHandle, interactive: bool) {
    let current = app.package_info().version.to_string();
    match latest_version().await {
        Ok(latest) if newer(&latest, &current) => {
            if interactive {
                let url = download_url();
                app.dialog()
                    .message(format!(
                        "Comms Desktop {latest} is out (you have {current}). Download it now? Install it over this one; your server and sign-in stay."
                    ))
                    .title("Update available")
                    .buttons(MessageDialogButtons::OkCancelCustom("Download".into(), "Later".into()))
                    .show(move |yes| {
                        if yes {
                            let _ = tauri_plugin_opener::open_url(url, None::<&str>);
                        }
                    });
            } else {
                // Say so once per version, not every six hours.
                let first_time = {
                    let state = app.state::<AppState>();
                    let mut s = state.lock().unwrap();
                    let first = s.told_about.as_deref() != Some(latest.as_str());
                    s.told_about = Some(latest.clone());
                    first
                };
                if first_time {
                    let _ = app
                        .notification()
                        .builder()
                        .title("Comms Desktop update")
                        .body(format!(
                            "Version {latest} is out. Comms menu → Check for updates."
                        ))
                        .show();
                }
            }
        }
        Ok(_) => {
            if interactive {
                app.dialog()
                    .message(format!("Comms is up to date (version {current})."))
                    .show(|_| {});
            }
        }
        Err(err) => {
            if interactive {
                app.dialog()
                    .message(format!("Couldn't check for updates.\n\n{err}"))
                    .kind(MessageDialogKind::Warning)
                    .show(|_| {});
            }
        }
    }
}

// ─── Commands from the Comms server's pages ──────────────────────────────────
//
// Capabilities (capabilities/*.json) already limit which page may call what;
// each command checks the caller again.

fn from_server<R: Runtime>(app: &AppHandle, webview: &tauri::Webview<R>) -> bool {
    webview.label() == MAIN
        && webview
            .url()
            .map(|u| is_server_page(app, &u))
            .unwrap_or(false)
}

fn from_own_page<R: Runtime>(webview: &tauri::Webview<R>) -> bool {
    webview.label() == MAIN && webview.url().map(|u| is_own_page(&u)).unwrap_or(false)
}

/// Number of conversations waiting on you; 0 clears the badge.
#[tauri::command]
fn set_badge(app: AppHandle, webview: tauri::Webview, count: f64) {
    if from_server(&app, &webview) {
        let n = if count.is_finite() && count > 0.0 {
            count.floor().min(1e6) as u32
        } else {
            0
        };
        set_unread(&app, n);
    }
}

/// Show and focus the Comms window.
#[tauri::command]
fn focus_window(app: AppHandle, webview: tauri::Webview) {
    if from_server(&app, &webview) {
        show_window(&app);
    }
}

/// A native notification for the page's `new Notification(…)`.
#[tauri::command]
fn notify(app: AppHandle, webview: tauri::Webview, title: String, body: Option<String>) {
    if !from_server(&app, &webview) {
        return;
    }
    let clip = |s: String, n: usize| s.chars().take(n).collect::<String>();
    let mut n = app.notification().builder().title(clip(title, 200));
    if let Some(b) = body {
        n = n.body(clip(b, 500));
    }
    let _ = n.show();
}

// ─── Commands from the connect and offline screens ───────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectState {
    current: Option<String>,
    recent: Vec<String>,
    open_at_login: Option<bool>,
    platform: &'static str,
    /// `COMMS_SERVER`, for a first run that should connect by itself (an
    /// admin's install script, or the smoke test).
    suggested: Option<String>,
}

#[tauri::command]
fn connect_state(app: AppHandle, webview: tauri::Webview) -> Option<ConnectState> {
    if !from_own_page(&webview) {
        return None;
    }
    let (current, recent) = {
        let s = app.state::<AppState>();
        let s = s.lock().unwrap();
        (
            s.settings.data.server_url.clone(),
            s.settings.data.recent.clone(),
        )
    };
    Some(ConnectState {
        current,
        recent,
        open_at_login: (!cfg!(target_os = "linux")).then(|| open_at_login(&app)),
        platform: std::env::consts::OS,
        suggested: std::env::var("COMMS_SERVER")
            .ok()
            .filter(|s| !s.trim().is_empty()),
    })
}

#[tauri::command]
async fn connect_discover(webview: tauri::Webview) -> Vec<servers::Found> {
    if !from_own_page(&webview) {
        return vec![];
    }
    servers::discover(Duration::from_secs(3)).await
}

#[derive(Serialize)]
struct UseResult {
    ok: bool,
    origin: Option<String>,
}

#[tauri::command]
async fn connect_use(
    app: AppHandle,
    webview: tauri::Webview,
    input: String,
    open_at_login: Option<bool>,
) -> UseResult {
    if !from_own_page(&webview) {
        return UseResult {
            ok: false,
            origin: None,
        };
    }
    let Some(origin) = servers::resolve_server(&input, Duration::from_secs(4)).await else {
        return UseResult {
            ok: false,
            origin: None,
        };
    };
    app.state::<AppState>()
        .lock()
        .unwrap()
        .settings
        .remember_server(&origin);
    if let Some(on) = open_at_login {
        set_open_at_login(&app, on);
    }
    let route = servers::route_from(&input).unwrap_or_else(|| "/inbox".into());
    open_server(&app, &origin, &route);
    UseResult {
        ok: true,
        origin: Some(origin),
    }
}

#[tauri::command]
fn connect_retry(app: AppHandle, webview: tauri::Webview) {
    if !from_own_page(&webview) {
        return;
    }
    if let Some(s) = server_url(&app) {
        open_server(&app, &s, "/inbox");
    }
}

#[tauri::command]
fn connect_change(app: AppHandle, webview: tauri::Webview) {
    if from_own_page(&webview) {
        show_connect(&app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert!(newer("0.2.0", "0.1.9"));
        assert!(newer("1.0.0", "0.9"));
        assert!(newer("0.1.10", "0.1.9"));
        assert!(!newer("0.1.0", "0.1.0"));
        assert!(!newer("0.1.0-beta", "0.1.0"));
        assert!(!newer("0.0.9", "0.1.0"));
    }

    #[test]
    fn own_pages() {
        assert!(is_own_page(
            &Url::parse("tauri://localhost/connect.html").unwrap()
        ));
        assert!(is_own_page(
            &Url::parse("http://tauri.localhost/offline.html?x").unwrap()
        ));
        assert!(!is_own_page(
            &Url::parse("http://office-mac.local:3000/inbox").unwrap()
        ));
    }
}
