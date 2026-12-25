fn main() {
    println!("cargo:rerun-if-changed=icons/icon.png");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/icon.icns");
    // Without an app manifest, Tauri lets every local window call every custom
    // command. This list makes each command require a capability grant.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "ensure_backend",
            "restart_backend",
            "get_auth_token",
            "prepare_for_update",
            "updates_managed_by_flatpak",
            "fetch_update",
            "install_update",
            "native_pdf_export",
            "native_pdf_preview_ready",
            "native_pdf_save",
            "native_pdf_failed",
            "native_pdf_cancel",
        ]),
    ))
    .expect("failed to run the Tauri build script");
}
