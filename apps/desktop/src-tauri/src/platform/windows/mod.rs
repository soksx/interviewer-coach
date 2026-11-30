//! Windows: a bar attached to the top edge, optional acrylic blur, and call detection from the
//! microphone-usage registry.

mod microphone;

use tauri::WebviewWindow;
use tauri::window::{Effect, EffectState, EffectsBuilder};

use super::{Glass, Platform, Shortcuts};

pub struct Windows;

impl Platform for Windows {
    fn shortcuts(&self) -> Shortcuts {
        Shortcuts::from_json(include_str!("shortcuts.json"))
    }

    /// Acrylic. It has square corners, which is why the interface leaves it off by default.
    fn set_glass(&self, window: &WebviewWindow, enabled: bool, _radius: f64) -> Glass {
        if !enabled {
            let _ = window.set_effects(None);
            return Glass::None;
        }
        let effects = EffectsBuilder::new().effect(Effect::Acrylic).state(EffectState::Active).build();
        if window.set_effects(effects).is_ok() { Glass::Blur } else { Glass::None }
    }

    fn detects_meetings(&self) -> bool {
        true
    }

    fn microphone_users(&self) -> Vec<String> {
        microphone::users()
    }
}
