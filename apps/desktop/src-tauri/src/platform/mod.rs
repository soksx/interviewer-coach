//! Everything that differs between operating systems.
//!
//! The rest of the app never asks which system it runs on. It receives a [`Platform`] (as Tauri
//! managed state, see [`Injected`]) and calls it. Each system has its own folder with one
//! implementation; only the one for the build target is compiled:
//!
//! - `macos/`: Liquid Glass, menu bar template icon, Core Audio microphone users, no Dock icon.
//! - `windows/`: acrylic blur, microphone users from the registry.
//! - `linux/`: the defaults below (also used for any other system).
//!
//! To support something new per system: add a method with a default here, and override it in
//! the folders that differ. To add a system: add a folder and a line in [`native`].

use std::sync::Arc;

use tauri::{AppHandle, WebviewWindow, Wry};

#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;
#[cfg(not(any(target_os = "macos", windows)))]
mod linux;

/// How the platform is handed to commands: `tauri::State<'_, Injected>`.
pub type Injected = Arc<dyn Platform>;

/// The implementation for the system this build targets.
pub fn native() -> Injected {
    #[cfg(target_os = "macos")]
    return Arc::new(macos::MacOs);
    #[cfg(windows)]
    return Arc::new(windows::Windows);
    #[cfg(not(any(target_os = "macos", windows)))]
    return Arc::new(linux::Linux);
}

/// Global shortcuts, as "Control+Shift+KeyS": modifiers, then a physical key code.
///
/// Each system keeps them in `<system>/shortcuts.json`. The interface imports the same file to
/// show them, so what is registered and what is displayed cannot disagree.
#[derive(serde::Deserialize, Clone, Debug)]
pub struct Shortcuts {
    pub hide: String,
    pub collapse: String,
    pub snapshot: String,
}

impl Shortcuts {
    pub fn from_json(json: &str) -> Self {
        serde_json::from_str(json).expect("shortcuts.json must define hide, collapse and snapshot")
    }

    /// A shortcut as people read it: "Ctrl+Shift+S", or "⌃⇧S" with `symbols`.
    pub fn label(shortcut: &str, symbols: bool) -> String {
        let parts: Vec<String> = shortcut
            .split('+')
            .map(|part| match (part, symbols) {
                ("Control", true) => "⌃".into(),
                ("Shift", true) => "⇧".into(),
                ("Alt", true) => "⌥".into(),
                ("Super", true) => "⌘".into(),
                ("Control", false) => "Ctrl".into(),
                ("Backslash", _) => "\\".into(),
                (key, _) => key.strip_prefix("Key").unwrap_or(key).into(),
            })
            .collect();
        parts.join(if symbols { "" } else { "+" })
    }
}

/// The icon shown in the tray or menu bar.
pub struct TrayImage {
    pub image: tauri::image::Image<'static>,
    /// A monochrome mask that the system tints itself (macOS menu bar).
    pub template: bool,
}

/// Which system material ended up behind the window.
#[derive(serde::Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
// Each system builds only the variants it has.
#[allow(dead_code)]
pub enum Glass {
    /// Apple's Liquid Glass (macOS 26 and later).
    Liquid,
    /// A blur material: vibrancy on older macOS, acrylic on Windows.
    Blur,
    None,
}

pub trait Platform: Send + Sync {
    /// The global shortcuts to register.
    fn shortcuts(&self) -> Shortcuts;

    /// Whether shortcuts are written with modifier symbols ("⌃⇧S") instead of names.
    fn shortcut_symbols(&self) -> bool {
        false
    }

    /// Registers the Tauri plugins only this system needs.
    fn plugins(&self, builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
        builder
    }

    /// Runs once at startup, before the window is used.
    fn setup(&self, _app: &mut tauri::App) {}

    /// Puts the system's own glass material behind the window, or removes it, and reports
    /// which one is active. `radius` is the window's corner radius in logical pixels.
    fn set_glass(&self, window: &WebviewWindow, _enabled: bool, _radius: f64) -> Glass {
        let _ = window.set_effects(None);
        Glass::None
    }

    /// The tray icon: the app icon unless the system has its own convention.
    fn tray_icon(&self, app: &AppHandle) -> Option<TrayImage> {
        app.default_window_icon().map(|icon| TrayImage { image: icon.clone().to_owned(), template: false })
    }

    /// Whether [`Platform::microphone_users`] works, so calls can be detected.
    fn detects_meetings(&self) -> bool {
        false
    }

    /// Lowercased names of the apps using the microphone right now, in whatever form the system
    /// reports them (executable names, store package names, bundle identifiers). This app's own
    /// capture is left out. `targets.json` lists what to match them against.
    fn microphone_users(&self) -> Vec<String> {
        Vec::new()
    }

    /// Gap, in logical pixels, between the top of the display's work area and the bar.
    /// Zero attaches the bar to the top edge.
    fn bar_gap(&self) -> f64 {
        0.0
    }

    /// Whether the screen-capture library addresses displays in points instead of physical
    /// pixels (they differ on high-density displays).
    fn capture_in_points(&self) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri_plugin_global_shortcut::Shortcut;

    /// Checked for every system on every build, so a typo in another system's file is caught
    /// without having to build there.
    #[test]
    fn every_system_defines_three_distinct_valid_shortcuts() {
        for (system, json) in [
            ("macos", include_str!("macos/shortcuts.json")),
            ("windows", include_str!("windows/shortcuts.json")),
            ("linux", include_str!("linux/shortcuts.json")),
        ] {
            let keys = Shortcuts::from_json(json);
            let all = [&keys.hide, &keys.collapse, &keys.snapshot];
            let parsed: Vec<Shortcut> = all.iter().map(|s| s.parse().unwrap_or_else(|e| panic!("{system}: {s}: {e}"))).collect();
            assert!(parsed[0] != parsed[1] && parsed[1] != parsed[2] && parsed[0] != parsed[2], "{system}: shortcuts repeat");
        }
    }

    #[test]
    fn labels_shortcuts_with_names_or_symbols() {
        assert_eq!(Shortcuts::label("Control+Shift+Backslash", false), "Ctrl+Shift+\\");
        assert_eq!(Shortcuts::label("Control+Shift+KeyH", true), "⌃⇧H");
        assert_eq!(Shortcuts::label("Control+Shift+Space", false), "Ctrl+Shift+Space");
    }

    #[test]
    fn the_native_platform_is_injectable() {
        let platform: Injected = native();
        // Systems that detect calls must be able to list microphone users without panicking.
        if platform.detects_meetings() {
            let _ = platform.microphone_users();
        }
        assert!(platform.bar_gap() >= 0.0);
    }
}
