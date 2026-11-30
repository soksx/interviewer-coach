//! macOS: a capsule floating below the menu bar with the system's glass behind it, a menu bar
//! template icon, no Dock icon, and call detection from Core Audio.

mod microphone;

use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::{AppHandle, Manager, WebviewWindow, Wry};
use tauri_plugin_liquid_glass::{GlassMaterialVariant, LiquidGlassConfig, LiquidGlassExt};

use super::{Glass, Platform, Shortcuts, TrayImage};

pub struct MacOs;

impl Platform for MacOs {
    /// Control+Shift, not Command: a global shortcut is taken away from every other app, and
    /// Command+Shift+S is "Save As" almost everywhere. H instead of the backslash, which sits
    /// on a different key on every keyboard layout.
    fn shortcuts(&self) -> Shortcuts {
        Shortcuts::from_json(include_str!("shortcuts.json"))
    }

    fn shortcut_symbols(&self) -> bool {
        true
    }

    fn plugins(&self, builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
        builder.plugin(tauri_plugin_liquid_glass::init())
    }

    /// An overlay utility: no Dock icon and no entry in the app switcher.
    fn setup(&self, app: &mut tauri::App) {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }

    /// macOS 26+: Liquid Glass, through `tauri-plugin-liquid-glass` (it uses the private
    /// `NSGlassEffectView` class, which is why the app enables `macOSPrivateApi`). Older macOS:
    /// the plugin falls back to a vibrancy view; if that fails too, Tauri's own vibrancy.
    fn set_glass(&self, window: &WebviewWindow, enabled: bool, radius: f64) -> Glass {
        let glass = window.app_handle().liquid_glass();
        let config = LiquidGlassConfig {
            enabled,
            corner_radius: radius,
            // The tint comes from the page itself, so the opacity setting keeps working.
            tint_color: None,
            // "Regular" keeps more contrast behind text than "Clear".
            variant: GlassMaterialVariant::Regular,
        };
        let applied = glass.set_effect(window, config).is_ok();
        if !enabled {
            let _ = window.set_effects(None);
            return Glass::None;
        }
        if applied {
            return if glass.is_supported() { Glass::Liquid } else { Glass::Blur };
        }
        let effects = EffectsBuilder::new().effect(Effect::HudWindow).state(EffectState::Active).radius(radius).build();
        if window.set_effects(effects).is_ok() { Glass::Blur } else { Glass::None }
    }

    /// Menu bar icons are monochrome templates that the system tints for light and dark bars.
    fn tray_icon(&self, _app: &AppHandle) -> Option<TrayImage> {
        Some(TrayImage { image: tauri::include_image!("src/platform/macos/tray-template.png"), template: true })
    }

    fn detects_meetings(&self) -> bool {
        true
    }

    fn microphone_users(&self) -> Vec<String> {
        microphone::users()
    }

    fn bar_gap(&self) -> f64 {
        6.0
    }

    fn capture_in_points(&self) -> bool {
        true
    }
}
