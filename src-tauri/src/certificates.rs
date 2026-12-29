use std::{fs, path::{Path, PathBuf}};

const FOLDER_NAME: &str = "Mighty Builders Certificates";

fn certificate_dir() -> Result<PathBuf, String> {
    let documents = dirs::document_dir().ok_or_else(|| "Documents folder is unavailable.".to_string())?;
    let destination = documents.join(FOLDER_NAME);
    fs::create_dir_all(&destination).map_err(|error| format!("Could not create certificate folder: {error}"))?;
    Ok(destination)
}

fn safe_filename(filename: &str) -> Result<String, String> {
    let stem = filename.strip_suffix(".png").or_else(|| filename.strip_suffix(".PNG")).ok_or_else(|| "Certificate filename is invalid.".to_string())?;
    let clean: String = stem.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' { ch } else { '-' }).collect();
    if clean.is_empty() || clean == "-" {
        return Err("Certificate filename is invalid.".to_string());
    }
    Ok(format!("{clean}.png"))
}

#[tauri::command]
pub fn export_certificate(filename: String, bytes: Vec<u8>) -> Result<String, String> {
    if bytes.len() < 8 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" { return Err("Certificate data is not a PNG image.".to_string()); }
    let destination = certificate_dir()?.join(safe_filename(&filename)?);
    fs::write(&destination, bytes).map_err(|error| format!("Could not write certificate: {error}"))?;
    Ok(destination.to_string_lossy().into_owned())
}

pub fn open_folder() -> Result<(), String> {
    let destination = certificate_dir()?;
    open_path(&destination)
}

#[cfg(target_os = "windows")]
fn open_path(path: &Path) -> Result<(), String> {
    std::process::Command::new("explorer.exe").arg(path).spawn().map(|_| ()).map_err(|error| format!("Could not open certificate folder: {error}"))
}

#[cfg(target_os = "macos")]
fn open_path(path: &Path) -> Result<(), String> {
    std::process::Command::new("open").arg(path).spawn().map(|_| ()).map_err(|error| format!("Could not open certificate folder: {error}"))
}

#[cfg(all(unix, not(any(target_os = "macos", target_os = "android", target_os = "ios"))))]
fn open_path(path: &Path) -> Result<(), String> {
    std::process::Command::new("xdg-open").arg(path).spawn().map(|_| ()).map_err(|error| format!("Could not open certificate folder: {error}"))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn open_path(_path: &Path) -> Result<(), String> {
    Err("Opening the certificate folder is not supported on mobile.".to_string())
}
