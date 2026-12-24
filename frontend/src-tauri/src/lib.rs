use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DbTreeItem {
    name: String,
    relative_path: String,
    is_json: bool,
    valid: bool,
    piece_count: usize,
    mtime_ms: u128,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DbUploadFile {
    relative_path: String,
    content: String,
}

fn find_db_root() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from("../db"),
        PathBuf::from("../../db"),
        PathBuf::from("d:/GitHub/PPNest/db"),
    ];
    for candidate in candidates {
        if candidate.exists() && candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

fn scan_db_dir(dir: &Path, root: &Path, out: &mut Vec<DbTreeItem>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut entry_list: Vec<_> = entries.flatten().collect();
    entry_list.sort_by_key(|e| e.file_name());

    for entry in entry_list {
        let path = entry.path();
        if path.is_dir() {
            if dir == root && entry.file_name().to_string_lossy().eq_ignore_ascii_case("output") {
                continue;
            }
            scan_db_dir(&path, root, out);
            continue;
        }
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        let is_json = name.to_lowercase().ends_with(".json");
        let mtime_ms = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis())
            .unwrap_or(0);

        let mut valid = false;
        let mut piece_count = 0;
        if is_json {
            if let Ok(raw) = fs::read_to_string(&path) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(arr) = val.get("pieces").and_then(|v| v.as_array()) {
                        valid = !arr.is_empty();
                        piece_count = arr.len();
                    }
                }
            }
        }

        out.push(DbTreeItem {
            name,
            relative_path: format!("db/{rel}"),
            is_json,
            valid,
            piece_count,
            mtime_ms,
        });
    }
}

#[tauri::command]
fn list_db_tree() -> Result<Vec<DbTreeItem>, String> {
    let Some(root) = find_db_root() else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    scan_db_dir(&root, &root, &mut out);
    Ok(out)
}

#[tauri::command]
fn read_db_file(relative_path: String) -> Result<String, String> {
    let root = find_db_root().ok_or_else(|| "db directory not found".to_string())?;
    let trimmed = relative_path
        .trim_start_matches("db/")
        .trim_start_matches("db\\");
    let target = root.join(trimmed);
    let canon_root = root.canonicalize().map_err(|e| e.to_string())?;
    let canon_target = target.canonicalize().map_err(|e| e.to_string())?;
    if !canon_target.starts_with(&canon_root) {
        return Err("Invalid path".to_string());
    }
    fs::read_to_string(canon_target).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_db_folder(files: Vec<DbUploadFile>) -> Result<usize, String> {
    let root = find_db_root().unwrap_or_else(|| PathBuf::from("../db"));
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let canon_root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut saved = 0usize;

    for file in files {
        let trimmed = file.relative_path.trim_start_matches(['/', '\\']);
        let target = canon_root.join(trimmed);
        if !target.starts_with(&canon_root) {
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&target, file.content).map_err(|e| e.to_string())?;
        saved += 1;
    }

    Ok(saved)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DbOutputEntry {
    file_name: String,
    mtime_ms: u128,
    data: serde_json::Value,
}

#[tauri::command]
fn list_db_outputs() -> Result<Vec<DbOutputEntry>, String> {
    let Some(root) = find_db_root() else {
        return Ok(Vec::new());
    };
    let output_dir = root.join("output");
    if !output_dir.exists() {
        return Ok(Vec::new());
    }
    let Ok(entries) = fs::read_dir(&output_dir) else {
        return Ok(Vec::new());
    };
    let mut items = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let file_name = entry.file_name().to_string_lossy().to_string();
        if !file_name.to_lowercase().ends_with(".json") {
            continue;
        }
        let mtime_ms = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis())
            .unwrap_or(0);
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(data) = serde_json::from_str::<serde_json::Value>(&raw) {
                items.push(DbOutputEntry {
                    file_name,
                    mtime_ms,
                    data,
                });
            }
        }
    }
    items.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms));
    Ok(items)
}

#[tauri::command]
fn save_db_output(file_name: String, content: String) -> Result<String, String> {
    let root = find_db_root().unwrap_or_else(|| PathBuf::from("../db"));
    let output_dir = root.join("output");
    fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
    let safe_name = Path::new(&file_name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("output.json");
    let target = output_dir.join(safe_name);
    fs::write(&target, content).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

fn find_nesting_cli_binary() -> Option<PathBuf> {
    if let Ok(env_bin) = std::env::var("NESTING_CLI_BIN") {
        let p = PathBuf::from(env_bin);
        if p.exists() {
            return Some(p);
        }
    }

    let candidates = [
        PathBuf::from("../backend/rust/target/release/nesting-cli.exe"),
        PathBuf::from("../backend/rust/target/release/nesting-cli"),
        PathBuf::from("../../backend/rust/target/release/nesting-cli.exe"),
        PathBuf::from("../../backend/rust/target/release/nesting-cli"),
    ];

    for candidate in candidates {
        if candidate.exists() {
            return Some(candidate);
        }
    }

    None
}

#[tauri::command]
fn run_nesting_backend(
    input_json: String,
    time_limit_sec: u32,
    threads: u32,
) -> Result<String, String> {
    let bin = find_nesting_cli_binary()
        .ok_or_else(|| "nesting-cli binary not found".to_string())?;

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let temp_dir = std::env::temp_dir();
    let in_path = temp_dir.join(format!("ppnest_in_{stamp}.json"));
    let out_path = temp_dir.join(format!("ppnest_out_{stamp}.json"));

    fs::write(&in_path, input_json).map_err(|e| e.to_string())?;

    let output = Command::new(bin)
        .arg(&in_path)
        .arg(&out_path)
        .arg("--time-limit")
        .arg(time_limit_sec.to_string())
        .arg("--threads")
        .arg(threads.to_string())
        .arg("--default-sheet")
        .arg("6000")
        .arg("1500")
        .output()
        .map_err(|e| e.to_string())?;

    let _ = fs::remove_file(&in_path);

    if !output.status.success() {
        let _ = fs::remove_file(&out_path);
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        return Err(if stderr.is_empty() {
            "nesting-cli failed".to_string()
        } else {
            stderr
        });
    }

    let result_json = fs::read_to_string(&out_path).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&out_path);
    Ok(result_json)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_db_tree,
            read_db_file,
            save_db_folder,
            list_db_outputs,
            save_db_output,
            run_nesting_backend
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
