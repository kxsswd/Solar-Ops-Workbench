use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::io::Write;
use std::path::Path;
use tauri::{Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use walkdir::WalkDir;

#[derive(Debug, Deserialize)]
pub struct StationHint {
    pub id: String,
    pub short: String,
    pub full: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDocFile {
    pub id: String,
    pub sid: String,
    pub code: String,
    pub name: String,
    pub sub: String,
    pub updated: String,
    pub size: u64,
    pub abs_path: String,
    pub rel_path: String,
    pub ext: String,
    pub match_type: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub root_path: String,
    pub scanned_at: String,
    pub total_files: usize,
    pub matched_files: usize,
    pub files: Vec<LocalDocFile>,
}

#[derive(Serialize)]
struct UpdateCheckResult {
    version: String,
    current_version: String,
    notes: String,
    release_url: String,
    windows_exe: String,
    android_apk: String,
}

#[derive(Serialize, Clone)]
struct DownloadProgressPayload {
    downloaded: u64,
    total: u64,
    percent: u8,
}

fn extract_zd_code(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    if bytes.len() >= 4 && (segment.starts_with("ZD-") || segment.starts_with("zd-")) {
        let digits: String = segment[3..].chars().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return Some(format!("ZD-{}", digits));
        }
    }
    None
}

fn extract_doc_code(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    if bytes.len() >= 3
        && (bytes[0] == b'D' || bytes[0] == b'd')
        && bytes[1].is_ascii_digit()
        && bytes[2].is_ascii_digit()
    {
        return Some(format!("D{}{}", bytes[1] as char, bytes[2] as char));
    }
    None
}

fn infer_doc_code_from_text(text: &str) -> Option<String> {
    let rules: &[(&str, &[&str])] = &[
        ("D01", &["备案", "发改", "立项"]),
        ("D02", &["接入方案", "批复意见", "接入系统"]),
        ("D03", &["业主营业执照", "用电方执照"]),
        ("D04", &["不动产", "产权证", "房产证", "土地证"]),
        ("D05", &["EMC", "能源管理", "节能服务"]),
        ("D06", &["屋顶租赁", "租赁合同", "场地租赁"]),
        ("D07", &["EPC", "总承包", "施工合同"]),
        ("D08", &["荷载", "结构安全", "加固"]),
        ("D09", &["图纸", "电气图", "平面图", "竣工图", "CAD"]),
        ("D10", &["竣工报告", "竣工验收"]),
        ("D11", &["并网通知单", "国网并网"]),
        ("D12", &["购售电", "售电合同"]),
        ("D13", &["保险", "保单", "财产险"]),
        ("D14", &["项目公司营业执照", "工商档案"]),
        ("D15", &["并网验收", "验收资料"]),
        ("D16", &["调度协议", "并网调度"]),
        ("D17", &["结算", "电费单", "抄表"]),
        ("D18", &["现场照片", "航拍", "巡检照片"]),
        ("D19", &["环评", "环保"]),
        ("D20", &["函件", "告知书", "联系函"]),
        ("D21", &["工作票", "操作票"]),
        ("D22", &["巡检", "消缺", "运维记录"]),
        ("D23", &["试验", "认证", "检测报告"]),
        ("D24", &["资质", "人员证书", "电工证"]),
        ("D25", &["移交"]),
        ("D26", &["经营分析", "运行分析"]),
        ("D27", &["专项合同"]),
        ("D28", &["补贴", "政府申报"]),
    ];
    let upper = text.to_uppercase();
    for (code, keywords) in rules {
        for kw in *keywords {
            if upper.contains(&kw.to_uppercase()) {
                return Some((*code).to_string());
            }
        }
    }
    None
}

#[tauri::command]
fn scan_docs_folder(root_path: String, stations: Vec<StationHint>) -> Result<ScanResult, String> {
    let root = Path::new(&root_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("所选目录不存在或无法访问: {}", root_path));
    }

    let mut total_files = 0usize;
    let mut files: Vec<LocalDocFile> = Vec::new();

    for entry in WalkDir::new(root).follow_links(false).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let file_name = match path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        if file_name.starts_with('_') || file_name.starts_with("~$") || file_name.starts_with('.') {
            continue;
        }
        let rel = match path.strip_prefix(root) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let parts: Vec<String> = rel
            .components()
            .filter_map(|c| c.as_os_str().to_str().map(|s| s.to_string()))
            .collect();
        if parts.iter().any(|p| p == "_trash" || p == ".git" || p == "node_modules") {
            continue;
        }
        total_files += 1;

        let rel_posix = parts.join("/");
        let mut sid: Option<String> = None;
        let mut match_type = String::new();

        for seg in &parts[..parts.len().saturating_sub(1)] {
            if let Some(found) = extract_zd_code(seg) {
                sid = Some(found);
                match_type = "code".to_string();
                break;
            }
        }

        if sid.is_none() {
            let dir_joined = parts[..parts.len().saturating_sub(1)].join("/");
            for st in &stations {
                if !st.short.is_empty() && dir_joined.contains(&st.short) {
                    sid = Some(st.id.clone());
                    match_type = "name".to_string();
                    break;
                }
                if let Some(full) = &st.full {
                    if !full.is_empty() && dir_joined.contains(full) {
                        sid = Some(st.id.clone());
                        match_type = "name".to_string();
                        break;
                    }
                }
            }
        }

        let sid = match sid {
            Some(s) => s,
            None => continue,
        };

        let mut code: Option<String> = None;
        for seg in &parts[..parts.len().saturating_sub(1)] {
            if let Some(found) = extract_doc_code(seg) {
                code = Some(found);
                break;
            }
        }
        if code.is_none() {
            code = infer_doc_code_from_text(&rel_posix);
        }
        let code = code.unwrap_or_else(|| "OTHER".to_string());

        let sub = if parts.len() > 3 {
            parts[2..parts.len() - 1].join("/")
        } else {
            "源文件".to_string()
        };

        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let updated = meta
            .modified()
            .ok()
            .map(|t| {
                let dt: DateTime<Local> = t.into();
                dt.format("%Y-%m-%d").to_string()
            })
            .unwrap_or_else(|| "—".to_string());

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        let mut hasher = Sha1::new();
        hasher.update(rel_posix.as_bytes());
        let id = format!("{:x}", hasher.finalize())[..16].to_string();

        files.push(LocalDocFile {
            id,
            sid,
            code,
            name: file_name,
            sub,
            updated,
            size: meta.len(),
            abs_path: path.to_string_lossy().to_string(),
            rel_path: rel_posix,
            ext,
            match_type,
        });
    }

    files.sort_by(|a, b| {
        a.sid
            .cmp(&b.sid)
            .then_with(|| a.code.cmp(&b.code))
            .then_with(|| a.name.cmp(&b.name))
    });

    let matched_files = files.len();
    Ok(ScanResult {
        root_path,
        scanned_at: Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        total_files,
        matched_files,
        files,
    })
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .args(["/select,", &path])
            .spawn()
            .map_err(|e| format!("无法打开资源管理器: {}", e))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("仅 Windows 桌面端支持定位本地文件夹".to_string())
    }
}

#[tauri::command]
async fn check_app_update(repo: String, fallback_version_url: String) -> Result<UpdateCheckResult, String> {
    let client = reqwest::Client::builder()
        .user_agent(format!("SolarOpsWorkbench/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;

    let api_url = format!("https://api.github.com/repos/{}/releases/latest", repo.trim());
    if let Ok(resp) = client.get(&api_url).send().await {
        if resp.status().is_success() {
            if let Ok(rel) = resp.json::<serde_json::Value>().await {
                let tag = rel["tag_name"].as_str().unwrap_or("").trim_start_matches('v').to_string();
                if !tag.is_empty() {
                    let mut windows_exe = String::new();
                    let mut android_apk = String::new();
                    if let Some(assets) = rel["assets"].as_array() {
                        for a in assets {
                            let name = a["name"].as_str().unwrap_or("").to_lowercase();
                            let url = a["browser_download_url"].as_str().unwrap_or("").to_string();
                            if name.ends_with(".exe") && windows_exe.is_empty() {
                                windows_exe = url;
                            } else if name.ends_with(".apk") && android_apk.is_empty() {
                                android_apk = url;
                            }
                        }
                    }
                    return Ok(UpdateCheckResult {
                        version: tag,
                        current_version: env!("CARGO_PKG_VERSION").to_string(),
                        notes: rel["body"].as_str().unwrap_or("").to_string(),
                        release_url: rel["html_url"].as_str().unwrap_or("").to_string(),
                        windows_exe,
                        android_apk,
                    });
                }
            }
        }
    }

    let resp = client
        .get(fallback_version_url.trim())
        .send()
        .await
        .map_err(|e| format!("无法连接更新源: {e}"))?;
    let val: serde_json::Value = resp.json().await.map_err(|e| format!("解析版本清单失败: {e}"))?;
    Ok(UpdateCheckResult {
        version: val["version"].as_str().unwrap_or(env!("CARGO_PKG_VERSION")).trim_start_matches('v').to_string(),
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        notes: val["notes"].as_str().unwrap_or("").to_string(),
        release_url: val["release_url"].as_str().unwrap_or("").to_string(),
        windows_exe: val["windows_exe"].as_str().unwrap_or("").to_string(),
        android_apk: val["android_apk"].as_str().unwrap_or("").to_string(),
    })
}

#[tauri::command]
async fn download_and_run_windows_installer(
    app: tauri::AppHandle,
    url: String,
    version: String,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent(format!("SolarOpsWorkbench/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(&url).send().await.map_err(|e| format!("下载安装包失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载返回异常状态码: {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(0);
    let safe_ver: String = version.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-').collect();
    let dest = std::env::temp_dir().join(format!("SolarOpsWorkbench-Setup-{safe_ver}.exe"));
    let mut file = std::fs::File::create(&dest).map_err(|e| format!("无法写入临时文件: {e}"))?;
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;

    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("读取下载流失败: {e}"))? {
        file.write_all(&chunk).map_err(|e| format!("写入安装包失败: {e}"))?;
        downloaded += chunk.len() as u64;
        let pct = if total > 0 { ((downloaded.saturating_mul(100)) / total).min(100) as u8 } else { 0 };
        if pct != last_pct {
            last_pct = pct;
            let _ = app.emit("update-download-progress", DownloadProgressPayload { downloaded, total, percent: pct });
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    let _ = app.emit("update-download-progress", DownloadProgressPayload { downloaded, total: total.max(downloaded), percent: 100 });

    #[cfg(target_os = "windows")]
    {
        let launched = std::process::Command::new(&dest).spawn().is_ok()
            || std::process::Command::new("cmd")
                .args(["/C", "start", "", &dest.to_string_lossy()])
                .spawn()
                .is_ok();
        if !launched {
            return Err(format!("无法启动安装程序，请手动运行: {}", dest.to_string_lossy()));
        }
        app.exit(0);
    }

    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
async fn download_android_apk_in_app(
    app: tauri::AppHandle,
    url: String,
    version: String,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent(format!("SolarOpsWorkbench/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(&url).send().await.map_err(|e| format!("下载 APK 失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载返回异常状态码: {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(0);
    let safe_ver: String = version.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-').collect();
    let filename = format!("SolarOpsWorkbench-v{safe_ver}.apk");

    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(cache) = app.path().app_cache_dir() {
        candidates.push(cache.join("updates").join(&filename));
        candidates.push(cache.join(&filename));
    }
    if let Ok(data) = app.path().app_data_dir() {
        candidates.push(data.join("updates").join(&filename));
    }
    if let Ok(dl) = app.path().download_dir() {
        candidates.push(dl.join(&filename));
    }
    candidates.push(std::env::temp_dir().join(&filename));

    let mut dest_and_file: Option<(std::path::PathBuf, std::fs::File)> = None;
    let mut last_err = String::new();
    for cand in candidates {
        if let Some(parent) = cand.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match std::fs::File::create(&cand) {
            Ok(f) => { dest_and_file = Some((cand, f)); break; }
            Err(e) => { last_err = e.to_string(); }
        }
    }
    let (dest, mut file) = dest_and_file.ok_or_else(|| format!("无法创建本地 APK 文件: {last_err}"))?;

    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("读取 APK 数据流失败: {e}"))? {
        file.write_all(&chunk).map_err(|e| format!("写入 APK 失败: {e}"))?;
        downloaded += chunk.len() as u64;
        let pct = if total > 0 { ((downloaded.saturating_mul(100)) / total).min(100) as u8 } else { 0 };
        if pct != last_pct {
            last_pct = pct;
            let _ = app.emit("update-download-progress", DownloadProgressPayload { downloaded, total, percent: pct });
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    let _ = app.emit("update-download-progress", DownloadProgressPayload { downloaded, total: total.max(downloaded), percent: 100 });

    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| format!("无法打开链接: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            scan_docs_folder,
            reveal_in_explorer,
            check_app_update,
            download_and_run_windows_installer,
            download_android_apk_in_app,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running solar ops workbench");
}
