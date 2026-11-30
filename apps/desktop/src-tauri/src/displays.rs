//! Multi-display support: listing displays and placing the overlay on one of them.
//!
//! Displays are identified by the physical position of their top-left corner ("x:y"), which is
//! unique and stable while the display arrangement does not change.

use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

/// Gap, in logical pixels, between a docked panel and the edges of the display.
const MARGIN: f64 = 12.0;

#[derive(serde::Serialize, Clone)]
pub struct DisplayInfo {
    pub id: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub primary: bool,
}

pub fn display_id(x: i32, y: i32) -> String {
    format!("{x}:{y}")
}

fn info(monitor: &tauri::Monitor, primary: Option<(i32, i32)>) -> DisplayInfo {
    let pos = monitor.position();
    let size = monitor.size();
    DisplayInfo {
        id: display_id(pos.x, pos.y),
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        scale: monitor.scale_factor(),
        primary: primary == Some((pos.x, pos.y)),
    }
}

pub fn displays(window: &WebviewWindow) -> Result<Vec<DisplayInfo>, String> {
    let primary = window.primary_monitor().map_err(|e| e.to_string())?.map(|m| (m.position().x, m.position().y));
    let mut all: Vec<DisplayInfo> =
        window.available_monitors().map_err(|e| e.to_string())?.iter().map(|m| info(m, primary)).collect();
    // Left to right, then top to bottom: the order people number their displays in.
    all.sort_by_key(|d| (d.x, d.y));
    Ok(all)
}

/// The display containing a physical point, if any.
pub fn display_at(displays: &[DisplayInfo], x: i32, y: i32) -> Option<&DisplayInfo> {
    displays.iter().find(|d| x >= d.x && x < d.x + d.width as i32 && y >= d.y && y < d.y + d.height as i32)
}

#[tauri::command]
pub fn list_displays(window: WebviewWindow) -> Result<Vec<DisplayInfo>, String> {
    displays(&window)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Anchor {
    /// Flush with the top edge, horizontally centred: the bar and the panels that hang from it.
    TopCenter,
    /// Full-height panel along the right or left edge, for code and diagrams.
    Right,
    Left,
}

/// Interface zoom that suits a display, from its size in logical pixels (after system scaling).
/// The design is drawn for a 1920x1080 display; larger displays get a proportionally larger
/// interface and smaller ones a smaller one, within sensible limits and in 5% steps.
pub fn auto_zoom(logical_width: f64, logical_height: f64) -> f64 {
    let fit = (logical_width / 1920.0).min(logical_height / 1080.0);
    ((fit.clamp(0.8, 1.75) * 20.0).round()) / 20.0
}

/// Moves and resizes the overlay. `display` is a display id; when it is missing or no longer
/// connected, the display the window is currently on is used. `height` of 0 means "as tall as
/// the display allows". Sizes are logical pixels, so the panel looks the same on every display
/// regardless of its scaling. `zoom` scales the whole interface (window and contents); without
/// it, the zoom is chosen from the display's resolution. Returns the id of the display used.
#[tauri::command]
pub fn place_window(
    window: WebviewWindow,
    platform: tauri::State<'_, crate::platform::Injected>,
    display: Option<String>,
    anchor: Anchor,
    width: f64,
    height: f64,
    zoom: Option<f64>,
) -> Result<String, String> {
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let wanted = display.and_then(|id| monitors.iter().find(|m| display_id(m.position().x, m.position().y) == id).cloned());
    let monitor = match wanted {
        Some(m) => m,
        None => window
            .current_monitor()
            .map_err(|e| e.to_string())?
            .or(window.primary_monitor().map_err(|e| e.to_string())?)
            .ok_or("No display found")?,
    };

    let dpi = monitor.scale_factor();
    let zoom = zoom.filter(|z| z.is_finite() && *z > 0.0).unwrap_or_else(|| {
        auto_zoom(monitor.size().width as f64 / dpi, monitor.size().height as f64 / dpi)
    });
    let _ = window.set_zoom(zoom);
    // From here on, one logical pixel of the design is `scale` physical pixels.
    let scale = dpi * zoom;
    // The work area excludes the taskbar / dock, so a docked panel never sits under it.
    let area = monitor.work_area();
    let (ax, ay) = (area.position.x as f64, area.position.y as f64);
    let (aw, ah) = (area.size.width as f64, area.size.height as f64);
    let margin = MARGIN * dpi;

    let w = (width * scale).min(aw - 2.0 * margin);
    let top_center = matches!(anchor, Anchor::TopCenter);
    let max_h = if top_center { ah - margin } else { ah - 2.0 * margin };
    let h = if height <= 0.0 { max_h } else { (height * scale).min(max_h) };
    let (x, y) = match anchor {
        // Attached to the top edge, or floating below it where the platform asks for a gap.
        Anchor::TopCenter => (ax + (aw - w) / 2.0, ay + platform.bar_gap() * dpi),
        Anchor::Right => (ax + aw - w - margin, ay + margin),
        Anchor::Left => (ax + margin, ay + margin),
    };

    let position = PhysicalPosition::new(x.round() as i32, y.round() as i32);
    let size = PhysicalSize::new(w.round() as u32, h.round() as u32);
    // Move first so the window takes the target display's scaling, then size it; the second
    // move corrects for the OS rescaling the window when it crosses displays.
    window.set_position(position).map_err(|e| e.to_string())?;
    window.set_size(size).map_err(|e| e.to_string())?;
    window.set_position(position).map_err(|e| e.to_string())?;
    Ok(display_id(monitor.position().x, monitor.position().y))
}

#[cfg(test)]
mod tests {
    use super::auto_zoom;

    #[test]
    fn zoom_follows_the_display_resolution() {
        assert_eq!(auto_zoom(1920.0, 1080.0), 1.0);
        // 4K at 100% system scaling: twice the pixels each way, capped.
        assert_eq!(auto_zoom(3840.0, 2160.0), 1.75);
        assert_eq!(auto_zoom(2560.0, 1440.0), 1.35);
        // 4K at 200% system scaling is 1920x1080 logical: no extra zoom.
        assert_eq!(auto_zoom(1920.0, 1080.0), 1.0);
        // Small laptop panel.
        assert_eq!(auto_zoom(1366.0, 768.0), 0.8);
        // Ultrawide: limited by height, not width.
        assert_eq!(auto_zoom(3440.0, 1440.0), 1.35);
    }
}
