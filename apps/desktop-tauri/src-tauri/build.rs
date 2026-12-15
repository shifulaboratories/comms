fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "set_badge",
            "focus_window",
            "notify",
            "connect_state",
            "connect_discover",
            "connect_use",
            "connect_retry",
            "connect_change",
        ]),
    ))
    .expect("failed to run tauri-build");
}
