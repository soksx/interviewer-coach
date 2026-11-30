//! Which apps are using the microphone, from the registry: the same data behind the taskbar's
//! microphone indicator.

use winreg::RegKey;
use winreg::enums::HKEY_CURRENT_USER;

const STORE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";

/// Lowercased names of the apps using the microphone right now: store package names
/// ("msteams_8wekyb3d8bbwe") and desktop executable names without ".exe".
pub fn users() -> Vec<String> {
    // A stop time of 0 with a non-zero start time means "started and not stopped yet".
    let in_use = |key: &RegKey| {
        key.get_value::<u64, _>("LastUsedTimeStop").is_ok_and(|stop| stop == 0)
            && key.get_value::<u64, _>("LastUsedTimeStart").is_ok_and(|start| start != 0)
    };
    let mut users = Vec::new();
    let Ok(store) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(STORE) else { return users };
    // Store apps are direct subkeys named after their package ("MSTeams_8wekyb3d8bbwe").
    for name in store.enum_keys().flatten() {
        if name != "NonPackaged" && store.open_subkey(&name).is_ok_and(|k| in_use(&k)) {
            users.push(name.to_lowercase());
        }
    }
    // Desktop apps are under NonPackaged, named by their path with '#' for '\'.
    if let Ok(desktop) = store.open_subkey("NonPackaged") {
        for name in desktop.enum_keys().flatten() {
            if desktop.open_subkey(&name).is_ok_and(|k| in_use(&k)) {
                let exe = name.rsplit('#').next().unwrap_or(&name).to_lowercase();
                users.push(exe.trim_end_matches(".exe").to_string());
            }
        }
    }
    users
}
