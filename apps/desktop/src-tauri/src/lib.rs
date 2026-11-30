mod audio;
mod capture;
mod displays;
mod library;
mod meeting;
mod platform;

use std::path::{Path, PathBuf};

use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use platform::{Glass, Injected, Shortcuts};

// ---- window ---------------------------------------------------------------

/// "Stream safe": asks the OS compositor to leave this window out of every screen capture
/// (screen share, recording, screenshots). Uses the documented OS switch
/// (`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` on Windows, `NSWindow.sharingType` on
/// macOS), so it works for any meeting app without touching that app's process.
///
/// Returns whether the window is actually hidden from capture after the call.
#[tauri::command]
fn set_stream_safe(window: WebviewWindow, enabled: bool) -> Result<bool, String> {
    let effective = enabled && stream_safe_allowed();
    window.set_content_protected(effective).map_err(|e| e.to_string())?;
    Ok(effective)
}

/// Debug builds never hide the window, so it stays visible over remote desktop tools that work
/// by capturing the screen (Sunshine/Moonlight, RDP alternatives, screen recorders).
/// `COACH_STREAM_SAFE=1` re-enables hiding in a debug build, to test it; `COACH_STREAM_SAFE=0`
/// disables it in a release build.
fn stream_safe_allowed() -> bool {
    match std::env::var("COACH_STREAM_SAFE").as_deref() {
        Ok("1") => true,
        Ok("0") => false,
        _ => !cfg!(debug_assertions),
    }
}

/// Puts the operating system's own glass material behind the window and reports which one.
#[tauri::command]
fn set_native_glass(window: WebviewWindow, platform: tauri::State<'_, Injected>, enabled: bool, radius: f64) -> Glass {
    platform.set_glass(&window, enabled, radius)
}

fn toggle_visible(window: &WebviewWindow) {
    if window.is_visible().unwrap_or(true) {
        let _ = window.hide();
    } else {
        let _ = window.show();
        let _ = window.set_always_on_top(true);
    }
}

/// Closes the app: the window has no title bar, so the interface offers this itself.
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

// ---- settings ---------------------------------------------------------------

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

const MODEL_KEY_VARS: [(&str, &str); 6] = [
    ("anthropic", "ANTHROPIC_API_KEY"),
    ("openai", "OPENAI_API_KEY"),
    ("openrouter", "OPENROUTER_API_KEY"),
    ("google", "GEMINI_API_KEY"),
    ("groq", "GROQ_API_KEY"),
    ("custom", "COACH_API_KEY"),
];

/// Returns the saved settings JSON, with API keys from the environment filled in as defaults.
#[tauri::command]
fn load_config(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let mut config: serde_json::Value = std::fs::read_to_string(config_path(&app)?)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    let empty = |v: Option<&serde_json::Value>| v.and_then(|v| v.as_str()).is_none_or(str::is_empty);
    if empty(config.get("deepgramKey")) && let Ok(value) = std::env::var("DEEPGRAM_API_KEY") {
        config["deepgramKey"] = value.into();
    }
    // Model provider keys live in `keys`, by provider id (see the engine's provider registry).
    if !config.get("keys").is_some_and(serde_json::Value::is_object) {
        config["keys"] = serde_json::json!({});
    }
    for (provider, var) in MODEL_KEY_VARS {
        if empty(config["keys"].get(provider)) && let Ok(value) = std::env::var(var) {
            config["keys"][provider] = value.into();
        }
    }
    Ok(config)
}

#[tauri::command]
fn save_config(app: tauri::AppHandle, config: serde_json::Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    std::fs::write(config_path(&app)?, text).map_err(|e| e.to_string())
}

// ---- files ---------------------------------------------------------------------

/// Guides, CVs and job offers are text; anything larger than this is not one of them.
const MAX_IMPORT_BYTES: u64 = 400_000;

/// Reads a text file the user picked: an interview guide, a CV, a job offer.
#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    let path = Path::new(&path);
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_IMPORT_BYTES {
        return Err(format!("{} is too large ({} KB).", path.display(), size / 1000));
    }
    std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Writes a file the user chose in a save dialog: the interview report.
#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("{path}: {e}"))
}

// ---- app ------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Everything specific to the operating system comes from here, and is handed to the
    // commands as managed state.
    let platform = platform::native();
    let keys = platform.shortcuts();
    let shortcut = |keys: &str| keys.parse::<Shortcut>().unwrap_or_else(|e| panic!("invalid shortcut {keys}: {e}"));
    let (hide, collapse, snapshot) = (shortcut(&keys.hide), shortcut(&keys.collapse), shortcut(&keys.snapshot));
    let tooltip = format!("Interviewer Coach ({} to show or hide)", Shortcuts::label(&keys.hide, platform.shortcut_symbols()));
    let at_setup = platform.clone();

    platform
        .plugins(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let Some(window) = app.get_webview_window("main") else { return };
                    if shortcut == &hide {
                        toggle_visible(&window);
                    } else if shortcut == &collapse {
                        let _ = window.emit("hotkey", "collapse");
                    } else if shortcut == &snapshot {
                        let _ = window.emit("hotkey", "snapshot");
                    }
                })
                .build(),
        )
        .manage(audio::AudioState::default())
        .manage(platform.clone())
        .setup(move |app| {
            at_setup.setup(app);
            // The window is created protected (see tauri.conf.json); lift that where hiding is not allowed.
            if !stream_safe_allowed()
                && let Some(window) = app.get_webview_window("main")
            {
                let _ = window.set_content_protected(false);
            }
            for shortcut in [hide, collapse, snapshot] {
                if let Err(e) = app.global_shortcut().register(shortcut) {
                    eprintln!("could not register {shortcut:?}: {e}");
                }
            }
            if let Some(icon) = at_setup.tray_icon(app.handle()) {
                // Right-click on the tray icon offers a way out even when the bar is hidden.
                let quit = tauri::menu::MenuItem::with_id(app, "quit", "Quit Interviewer Coach", true, None::<&str>)?;
                let menu = tauri::menu::Menu::with_items(app, &[&quit])?;
                TrayIconBuilder::new()
                    .icon(icon.image)
                    .icon_as_template(icon.template)
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| {
                        if event.id().as_ref() == "quit" {
                            app.exit(0);
                        }
                    })
                    .tooltip(&tooltip)
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event
                            && let Some(window) = tray.app_handle().get_webview_window("main")
                        {
                            toggle_visible(&window);
                        }
                    })
                    .build(app)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            quit_app,
            set_stream_safe,
            set_native_glass,
            load_config,
            save_config,
            read_text,
            write_text,
            library::library_list,
            library::library_read,
            library::library_write,
            library::library_delete,
            library::library_path,
            meeting::detect_meeting_apps,
            meeting::meeting_status,
            displays::list_displays,
            displays::place_window,
            capture::capture_screen,
            capture::capture_meeting,
            audio::start_audio,
            audio::stop_audio,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_writes_text_files() {
        let file = std::env::temp_dir().join(format!("coach-text-test-{}.md", std::process::id()));
        let path = file.to_string_lossy().into_owned();
        write_text(path.clone(), "# Report".into()).unwrap();
        assert_eq!(read_text(path).unwrap(), "# Report");
        assert!(read_text("/does/not/exist".into()).is_err());
    }
}
