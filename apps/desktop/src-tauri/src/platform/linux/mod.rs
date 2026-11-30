//! Linux, and any system without its own folder: the defaults of [`Platform`].
//!
//! No system glass, and calls cannot be detected (there is no common way to ask who is using
//! the microphone), so the interface offers to start listening by hand.

use super::{Platform, Shortcuts};

pub struct Linux;

impl Platform for Linux {
    fn shortcuts(&self) -> Shortcuts {
        Shortcuts::from_json(include_str!("shortcuts.json"))
    }
}
