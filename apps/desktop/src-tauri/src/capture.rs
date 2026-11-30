//! Screen capture for following what the candidate shares: the call window (where the shared
//! screen appears) or, as a fallback, a whole display.

use base64::Engine;
use xcap::Monitor;
use xcap::image::{DynamicImage, ImageFormat, Rgba, RgbaImage, imageops::FilterType};

/// Longest side sent to the vision model; larger images only add latency.
const MAX_SIDE: u32 = 1568;
/// Side of the grayscale thumbnail used to tell whether the screen changed.
const THUMB_SIDE: u32 = 32;

#[derive(serde::Serialize)]
pub struct Screenshot {
    #[serde(rename = "mediaType")]
    media_type: &'static str,
    base64: String,
    width: u32,
    height: u32,
    /// THUMB_SIDE x THUMB_SIDE grayscale pixels, row by row: a cheap fingerprint of the screen.
    thumb: Vec<u8>,
}

/// Captures one display as a JPEG. `display` is a display id ("x:y" of its top-left corner);
/// without it, the display under the mouse pointer. Falls back to the primary display. Used when
/// the shared screen is not inside a call window (a popped-out share, a second display).
///
/// The overlay's own area is painted over, so the coach never reads (or reacts to) its own
/// output, also in builds where the window is not excluded from capture.
#[tauri::command]
pub async fn capture_screen(
    window: tauri::Window,
    platform: tauri::State<'_, crate::platform::Injected>,
    display: Option<String>,
) -> Result<Screenshot, String> {
    let chosen = display.and_then(|id| {
        let (x, y) = id.split_once(':')?;
        // A point just inside the display's top-left corner.
        Some((x.parse::<i32>().ok()? + 8, y.parse::<i32>().ok()? + 8))
    });
    let point = chosen.or_else(|| window.cursor_position().ok().map(|p| (p.x as i32, p.y as i32)));
    // The window system reports physical pixels. On some platforms the capture library
    // addresses displays in points instead (they differ on high-density displays).
    let in_points = platform.capture_in_points();
    let center = point.map(|(x, y)| {
        let scale = match window.monitor_from_point(x as f64, y as f64) {
            Ok(Some(monitor)) if in_points => monitor.scale_factor(),
            _ if in_points => window.scale_factor().unwrap_or(1.0),
            _ => 1.0,
        };
        ((x as f64 / scale) as i32, (y as f64 / scale) as i32)
    });
    // The overlay's rectangle (x, y, width, height), in the same units.
    let overlay = window.outer_position().ok().zip(window.outer_size().ok()).map(|(pos, size)| {
        let scale = if in_points { window.scale_factor().unwrap_or(1.0) } else { 1.0 };
        (pos.x as f64 / scale, pos.y as f64 / scale, size.width as f64 / scale, size.height as f64 / scale)
    });

    tauri::async_runtime::spawn_blocking(move || {
        let monitors = Monitor::all().map_err(|e| e.to_string())?;
        let monitor = center
            .and_then(|(x, y)| Monitor::from_point(x, y).ok())
            .or_else(|| monitors.iter().find(|m| m.is_primary().unwrap_or(false)).cloned())
            .or_else(|| monitors.into_iter().next())
            .ok_or("No monitor found")?;

        let mut rgba = monitor.capture_image().map_err(|e| e.to_string())?;
        if let (Some((x, y, w, h)), Ok(mx), Ok(my), Ok(mw)) = (overlay, monitor.x(), monitor.y(), monitor.width()) {
            // Image pixels per unit of display coordinates: 2 on a Retina display, 1 otherwise.
            let k = rgba.width() as f64 / mw.max(1) as f64;
            let (left, top) = ((x - mx as f64) * k, (y - my as f64) * k);
            let (x0, y0) = (left.max(0.0) as u32, top.max(0.0) as u32);
            let x1 = ((left + w * k).ceil().max(0.0) as u32).min(rgba.width());
            let y1 = ((top + h * k).ceil().max(0.0) as u32).min(rgba.height());
            for y in y0..y1 {
                for x in x0..x1 {
                    rgba.put_pixel(x, y, Rgba([24, 26, 32, 255]));
                }
            }
        }

        encode(rgba)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Captures only the meeting's call window (Google Meet in a browser, Zoom, Teams...), where the
/// candidate's shared screen is shown. Nothing else on your screen is read: not your notes, not
/// this overlay, not other apps. `active` is the id of the meeting app in a call, tried first.
#[tauri::command]
pub async fn capture_meeting(active: Option<String>) -> Result<Screenshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let window = crate::meeting::meeting_window(active.as_deref()).ok_or("No meeting window found. Keep the call's tab visible in its browser window.")?;
        encode(window.capture_image().map_err(|e| e.to_string())?)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A capture as a downscaled JPEG plus its fingerprint.
fn encode(rgba: RgbaImage) -> Result<Screenshot, String> {
    let mut img = DynamicImage::ImageRgba8(rgba);
    let thumb = img.resize_exact(THUMB_SIDE, THUMB_SIDE, FilterType::Triangle).to_luma8().into_raw();
    if img.width().max(img.height()) > MAX_SIDE {
        img = img.resize(MAX_SIDE, MAX_SIDE, FilterType::Triangle);
    }
    let rgb = DynamicImage::ImageRgb8(img.to_rgb8());
    let mut bytes = std::io::Cursor::new(Vec::new());
    rgb.write_to(&mut bytes, ImageFormat::Jpeg).map_err(|e| e.to_string())?;
    Ok(Screenshot {
        media_type: "image/jpeg",
        base64: base64::engine::general_purpose::STANDARD.encode(bytes.into_inner()),
        width: rgb.width(),
        height: rgb.height(),
        thumb,
    })
}
