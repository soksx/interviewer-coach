use std::env;

fn main() {
    let windows_msvc = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");

    if !windows_msvc {
        tauri_build::build();
        return;
    }

    // Tauri embeds its Windows manifest only in the app binary, so the test
    // binary would start without Common Controls v6 and exit with
    // STATUS_ENTRYPOINT_NOT_FOUND. Link our own manifest into every binary.
    let manifest = env::current_dir()
        .expect("build script has a working directory")
        .join("src/platform/windows/app.manifest");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    println!("cargo:rustc-link-arg=/WX");

    let attributes = tauri_build::Attributes::new()
        .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
