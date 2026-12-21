mod build_locales;

fn main() {
    build_locales::generate();
    // GCC 16 WinLibs adds a second manifest via its endfile spec. Override
    // only that token and preserve the rest of the toolchain's own spec.
    if std::env::var("TARGET").is_ok_and(|t| t.ends_with("windows-gnu")) {
        if let Ok(result) = std::process::Command::new("gcc").arg("-dumpspecs").output() {
            let specs = String::from_utf8_lossy(&result.stdout);
            if let Some(end) = specs.lines().skip_while(|s| *s != "*endfile:").nth(1) {
                let marker = "%{!shared:%:if-exists(default-manifest.o%s)}";
                if end.contains(marker) {
                    let path = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap())
                        .join("folby.specs");
                    std::fs::write(&path, format!("*endfile:\n{}\n\n", end.replace(marker, "")))
                        .unwrap();
                    println!("cargo:rustc-link-arg=-specs={}", path.display());
                }
            }
        }
    }
    let windows =
        tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).unwrap()
}
