//! Meeting detection.
//!
//! A meeting is considered to be in progress when a known meeting app (see `targets.json`) is
//! using the microphone. The OS knows which apps are using the microphone right now, so no
//! app-specific integration is needed; how to ask is the platform's business (see
//! `Platform::microphone_users`). Where it cannot be asked, only the running meeting apps are
//! reported.

use tauri::WebviewWindow;

use crate::displays::{self, DisplayInfo};
use crate::platform::Injected;

#[derive(serde::Deserialize, serde::Serialize, Clone)]
pub struct MeetingTarget {
    pub id: String,
    pub label: String,
    pub processes: Vec<String>,
    /// Lowercase macOS bundle identifiers. Helper processes ("<id>.helper") count as the app.
    #[serde(default, rename = "bundleIds")]
    pub bundle_ids: Vec<String>,
    /// Lowercase fragments of the window titles the app shows while the user shares their screen.
    #[serde(default, rename = "shareTitles")]
    pub share_titles: Vec<String>,
    /// Lowercase fragments of the call window's title. Browsers run many windows, so one of these
    /// must match ("Meet - abc-defg-hij"); empty for meeting apps, whose largest window is the call.
    #[serde(default, rename = "windowTitles")]
    pub window_titles: Vec<String>,
}

pub fn targets() -> Vec<MeetingTarget> {
    serde_json::from_str(include_str!("targets.json")).unwrap_or_default()
}

#[derive(serde::Serialize, Default)]
pub struct MeetingStatus {
    /// The meeting app that is in a call right now, if any.
    active: Option<MeetingTarget>,
    /// Id of the display that app's window is on, so the coach can sit next to it.
    display: Option<String>,
    /// True when a meeting app shows its "you are sharing" window.
    sharing: bool,
    /// False on platforms where calls cannot be detected.
    supported: bool,
}

fn matches(target: &MeetingTarget, user: &str) -> bool {
    // Desktop apps match on the exact executable name; store packages contain it as a prefix.
    target.processes.iter().any(|p| user == p || (user.contains('_') && user.starts_with(p.as_str())))
        // macOS: the app's bundle identifier, or one of its helpers ("com.google.chrome.helper").
        || target.bundle_ids.iter().any(|b| user.strip_prefix(b.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('.')))
}

/// Whether any meeting app is showing its screen-sharing indicator window.
fn is_sharing(all: &[MeetingTarget]) -> bool {
    let Ok(windows) = xcap::Window::all() else { return false };
    windows.iter().filter_map(|w| w.title().ok()).map(|t| t.to_lowercase()).any(|title| {
        all.iter().flat_map(|t| &t.share_titles).any(|fragment| title.contains(fragment.as_str()))
    })
}

/// Process ids of every running process of `target`.
fn pids_of(target: &MeetingTarget) -> std::collections::HashSet<u32> {
    let Ok(mut system) = sysinfo::System::new() else { return Default::default() };
    system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    system
        .processes()
        .iter()
        .filter(|(_, p)| {
            let name = p.name().to_string_lossy().to_lowercase();
            target.processes.iter().any(|t| name.trim_end_matches(".exe") == t)
        })
        .map(|(pid, _)| pid.as_u32())
        .collect()
}

fn area(w: &xcap::Window) -> u64 {
    w.width().unwrap_or(0) as u64 * w.height().unwrap_or(0) as u64
}

/// The window that shows the call: for a browser, the largest window whose title names a
/// meeting; for a meeting app, its largest window. Minimized windows do not count.
fn call_window(target: &MeetingTarget) -> Option<xcap::Window> {
    let pids = pids_of(target);
    xcap::Window::all()
        .ok()?
        .into_iter()
        .filter(|w| w.pid().is_ok_and(|pid| pids.contains(&pid)) && !w.is_minimized().unwrap_or(true))
        .filter(|w| {
            let title = w.title().unwrap_or_default().to_lowercase();
            target.window_titles.is_empty() || target.window_titles.iter().any(|t| title.contains(t.as_str()))
        })
        .max_by_key(area)
}

/// The call window of whichever known meeting app has one open, preferring `active`.
pub fn meeting_window(active: Option<&str>) -> Option<xcap::Window> {
    let mut all = targets();
    all.sort_by_key(|t| Some(t.id.as_str()) != active);
    all.iter().find_map(call_window)
}

/// The display holding the call window of `target`.
fn display_of(target: &MeetingTarget, displays: &[DisplayInfo]) -> Option<String> {
    let w = call_window(target)?;
    let (x, y, width, height) = (w.x().ok()?, w.y().ok()?, w.width().ok()?, w.height().ok()?);
    displays::display_at(displays, x + width as i32 / 2, y + height as i32 / 2).map(|d| d.id.clone())
}

/// Polled by the UI every few seconds; cheap unless a meeting is in progress.
#[tauri::command]
pub async fn meeting_status(window: WebviewWindow, platform: tauri::State<'_, Injected>) -> Result<MeetingStatus, String> {
    let all = displays::displays(&window)?;
    let platform = platform.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let users = platform.microphone_users();
        let known = targets();
        let sharing = is_sharing(&known);
        let active = known.into_iter().find(|t| users.iter().any(|u| matches(t, u)));
        let display = active.as_ref().and_then(|t| display_of(t, &all));
        MeetingStatus { active, display, sharing, supported: platform.detects_meetings() }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Which known meeting apps are running. Add an app by adding an entry to `targets.json`.
#[tauri::command]
pub fn detect_meeting_apps() -> Vec<MeetingTarget> {
    let Ok(mut system) = sysinfo::System::new() else { return Vec::new() };
    system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let running: std::collections::HashSet<String> = system
        .processes()
        .values()
        .map(|p| p.name().to_string_lossy().to_lowercase().trim_end_matches(".exe").to_string())
        .collect();
    targets().into_iter().filter(|t| t.processes.iter().any(|p| running.contains(p))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_desktop_executables_and_store_packages() {
        let all = targets();
        let find = |user: &str| all.iter().find(|t| matches(t, user)).map(|t| t.id.as_str());
        assert_eq!(find("zoom"), Some("zoom"));
        assert_eq!(find("chrome"), Some("meet-chrome"));
        assert_eq!(find("msteams_8wekyb3d8bbwe"), Some("teams"));
        // macOS reports bundle identifiers; browsers capture from a helper process.
        assert_eq!(find("us.zoom.xos"), Some("zoom"));
        assert_eq!(find("com.google.chrome.helper"), Some("meet-chrome"));
        assert_eq!(find("com.microsoft.teams2"), Some("teams"));
        assert_eq!(find("com.google.chromeremotedesktop"), None);
        // Recording tools and this app itself must not count as a meeting.
        assert_eq!(find("interviewer-coach"), None);
        assert_eq!(find("obs64"), None);
    }

    /// Reads the live system state: `cargo test -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn reports_live_microphone_users() {
        println!("apps using the microphone now: {:?}", crate::platform::native().microphone_users());
        println!("meeting apps running: {:?}", detect_meeting_apps().iter().map(|t| t.label.clone()).collect::<Vec<_>>());
    }
}
