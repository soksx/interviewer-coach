//! The library: interview guides and report templates kept as files, so they can be reused,
//! edited by hand, and shared. By default it lives in the app's data folder; Settings can point
//! it at any folder, such as a repository the team shares (`guides/`, `report-templates/`).

use std::path::{Path, PathBuf};

use tauri::Manager;

/// What a library holds, and the subfolder each kind lives in.
fn subfolder(kind: &str) -> Result<&'static str, String> {
    match kind {
        "guides" => Ok("guides"),
        "report-templates" => Ok("report-templates"),
        _ => Err(format!("unknown library kind: {kind}")),
    }
}

/// A file name the library accepts: letters, digits, dots, dashes and underscores, ending in
/// .md, .yaml or .yml. Nothing that could leave the folder.
fn valid_name(name: &str) -> bool {
    let ok_chars = name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    let ok_ext = [".md", ".yaml", ".yml"].iter().any(|e| name.ends_with(e));
    ok_chars && ok_ext && !name.starts_with('.') && !name.contains("..")
}

fn folder(app: &tauri::AppHandle, root: Option<String>, kind: &str) -> Result<PathBuf, String> {
    let base = match root.filter(|r| !r.trim().is_empty()) {
        Some(root) => PathBuf::from(root),
        None => app.path().app_data_dir().map_err(|e| e.to_string())?.join("library"),
    };
    let dir = base.join(subfolder(kind)?);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(dir)
}

fn file(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if !valid_name(name) {
        return Err(format!("\"{name}\" is not a valid file name (letters, digits, - _ . and .md or .yaml)"));
    }
    Ok(dir.join(name))
}

#[derive(serde::Serialize)]
pub struct Entry {
    name: String,
    /// Last change, in ms since 1970.
    modified: u64,
}

fn list_dir(dir: &Path) -> Vec<Entry> {
    let mut entries: Vec<Entry> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let meta = e.metadata().ok().filter(|m| m.is_file())?;
            let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
            valid_name(&name).then_some(Entry { name, modified })
        })
        .collect();
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    entries
}

#[tauri::command]
pub fn library_list(app: tauri::AppHandle, root: Option<String>, kind: String) -> Result<Vec<Entry>, String> {
    Ok(list_dir(&folder(&app, root, &kind)?))
}

#[tauri::command]
pub fn library_read(app: tauri::AppHandle, root: Option<String>, kind: String, name: String) -> Result<String, String> {
    let path = file(&folder(&app, root, &kind)?, &name)?;
    std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command]
pub fn library_write(app: tauri::AppHandle, root: Option<String>, kind: String, name: String, contents: String) -> Result<(), String> {
    let path = file(&folder(&app, root, &kind)?, &name)?;
    std::fs::write(&path, contents).map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command]
pub fn library_delete(app: tauri::AppHandle, root: Option<String>, kind: String, name: String) -> Result<(), String> {
    let path = file(&folder(&app, root, &kind)?, &name)?;
    std::fs::remove_file(&path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Where a kind of file is kept, to show the user.
#[tauri::command]
pub fn library_path(app: tauri::AppHandle, root: Option<String>, kind: String) -> Result<String, String> {
    Ok(folder(&app, root, &kind)?.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_plain_file_names() {
        assert!(valid_name("backend-senior.md"));
        assert!(valid_name("base_technical.v2.yaml"));
        assert!(!valid_name("../secrets.md"));
        assert!(!valid_name("a/b.md"));
        assert!(!valid_name(".hidden.md"));
        assert!(!valid_name("notes.txt"));
        assert!(subfolder("guides").is_ok() && subfolder("elsewhere").is_err());
    }

    #[test]
    fn lists_library_files_by_name() {
        let dir = std::env::temp_dir().join(format!("coach-library-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("b.md"), "b").unwrap();
        std::fs::write(dir.join("a.yaml"), "a").unwrap();
        std::fs::write(dir.join("ignored.txt"), "x").unwrap();
        let names: Vec<String> = list_dir(&dir).into_iter().map(|e| e.name).collect();
        assert_eq!(names, ["a.yaml", "b.md"]);
    }
}
