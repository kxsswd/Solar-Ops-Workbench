mod mobile_collector;

use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, RunEvent};
use walkdir::WalkDir;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

struct CollectorProcess(Mutex<Option<std::process::Child>>);

#[derive(serde::Deserialize)]
struct StationHint {
    id: String,
    short: String,
    full: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalDocFileOut {
    id: String,
    sid: String,
    code: String,
    name: String,
    sub: String,
    updated: String,
    size: u64,
    abs_path: String,
    rel_path: String,
    ext: String,
    match_type: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanDocsResponse {
    root_path: String,
    scanned_at: String,
    total_files: usize,
    matched_files: usize,
    files: Vec<LocalDocFileOut>,
}

#[derive(Serialize)]
struct UpdateCheckResult {
    has_update: bool,
    current_version: String,
    latest_version: String,
    release_url: String,
    download_url: String,
    asset_name: String,
    notes: String,
}

#[derive(Serialize, Clone)]
struct DownloadProgressPayload {
    downloaded: u64,
    total: u64,
    percent: u8,
}

#[derive(Serialize)]
struct EmbeddedCollectorStatus {
    ok: bool,
    embedded: bool,
    url: String,
    message: String,
}

fn detect_doc_code(name: &str) -> Option<String> {
    let upper = name.to_uppercase();
    for i in 1..=28 {
        let code = format!("D{:02}", i);
        if upper.contains(&code) {
            return Some(code);
        }
    }
    let rules: &[(&str, &[&str])] = &[
        ("D01", &["立项", "备案", "核准"]),
        ("D02", &["接入系统", "电网接入", "接网意见", "供电方案"]),
        ("D03", &["购售电", "并网调度", "供用电合同"]),
        ("D04", &["屋顶租赁", "屋顶协议", "场地租赁", "能源管理", "emc"]),
        ("D05", &["设计图纸", "施工图", "竣工图", "电气主接线"]),
        ("D06", &["组件", "逆变器", "出厂检验", "合格证", "设备清册"]),
        ("D07", &["并网验收", "竣工验收", "启动验收"]),
        ("D08", &["电表", "计量", "检定证书", "倍率"]),
        ("D09", &["保险单", "财产险", "机器损坏险"]),
        ("D10", &["epc", "总承包", "施工合同", "质保"]),
        ("D11", &["运维协议", "运维合同", "代维"]),
        ("D12", &["安全", "应急预案", "消防"]),
        ("D13", &["荷载", "结构复核", "屋面鉴定"]),
    ];
    let lower = name.to_lowercase();
    for (code, keywords) in rules {
        for kw in *keywords {
            if lower.contains(kw) {
                return Some((*code).to_string());
            }
        }
    }
    None
}

fn detect_station_code(rel: &str) -> Option<String> {
    let upper = rel.to_uppercase();
    if let Some(idx) = upper.find("ZD-") {
        let rest = &upper[idx..];
        let code: String = rest
            .chars()
            .take(6)
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-')
            .collect();
        if code.len() >= 5 {
            return Some(code);
        }
    }
    None
}

fn match_station_for_path(rel_path: &str, stations: &[StationHint]) -> (String, String) {
    if let Some(code) = detect_station_code(rel_path) {
        if let Some(st) = stations.iter().find(|s| s.id.eq_ignore_ascii_case(&code)) {
            return (st.id.clone(), "code".to_string());
        }
        return (code, "code".to_string());
    }
    let rel_lower = rel_path.to_lowercase();
    for st in stations {
        let short_clean = st.short.trim().to_lowercase();
        if short_clean.chars().count() >= 2 && rel_lower.contains(&short_clean) {
            return (st.id.clone(), "name".to_string());
        }
        let full_clean = st.full.trim().to_lowercase();
        if full_clean.chars().count() >= 3 && rel_lower.contains(&full_clean) {
            return (st.id.clone(), "name".to_string());
        }
    }
    // 使用一级子目录名作为分组标识，避免未导入台账时文件不可见
    let top_folder = rel_path.split('/').next().unwrap_or("未分类").to_string();
    (top_folder, "folder".to_string())
}

#[tauri::command]
fn scan_docs_folder(
    root_path: String,
    stations: Option<Vec<StationHint>>,
) -> Result<ScanDocsResponse, String> {
    let root = Path::new(&root_path);
    if !root.exists() || !root.is_dir() {
        return Err("所选目录不存在或无法访问".to_string());
    }
    let station_list = stations.unwrap_or_default();
    let mut files = Vec::new();
    let mut total_files: usize = 0;

    for entry in WalkDir::new(root)
        .max_depth(6)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("~$") || name.starts_with('.') {
            continue;
        }
        total_files += 1;

        let rel_path = path
            .strip_prefix(root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        let ext = path
            .extension()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let meta = entry.metadata().ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let sub = path
            .parent()
            .and_then(|p| p.strip_prefix(root).ok())
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();

        let (sid, match_type) = match_station_for_path(&rel_path, &station_list);
        let code = detect_doc_code(&name)
            .or_else(|| detect_doc_code(&rel_path))
            .unwrap_or_else(|| "其他".to_string());

        files.push(LocalDocFileOut {
            id: format!("doc-{}", total_files),
            sid,
            code,
            name,
            sub,
            updated: "".to_string(),
            size,
            abs_path: path.to_string_lossy().to_string(),
            rel_path,
            ext,
            match_type,
        });
    }

    let matched_files = files.len();
    Ok(ScanDocsResponse {
        root_path,
        scanned_at: "刚刚".to_string(),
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
        Err("仅 Windows 桌面端支持打开本地文件目录".to_string())
    }
}

#[tauri::command]
async fn ensure_embedded_collector(app: AppHandle) -> Result<EmbeddedCollectorStatus, String> {
    let url = "http://127.0.0.1:18787".to_string();
    let health_url = format!("{}/api/health", url);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .map_err(|e| e.to_string())?;

    if let Ok(resp) = client.get(&health_url).send().await {
        if resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            if txt.contains("embedded-local-collector") {
                return Ok(EmbeddedCollectorStatus {
                    ok: true,
                    embedded: true,
                    url,
                    message: "本地内置采集引擎运行中".to_string(),
                });
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let res_dir = app
            .path()
            .resource_dir()
            .map_err(|e| format!("无法获取应用资源目录: {}", e))?;

        let bundled_node = res_dir.join("resources").join("node").join("node.exe");
        let bundled_bridge = res_dir
            .join("resources")
            .join("collector")
            .join("local-bridge.mjs");

        let alt_bridge = res_dir.join("collector").join("local-bridge.mjs");
        let bridge_path = if bundled_bridge.exists() {
            bundled_bridge
        } else if alt_bridge.exists() {
            alt_bridge
        } else {
            return Err("未找到内置采集引擎文件（collector/local-bridge.mjs）".to_string());
        };

        let node_exe = if bundled_node.exists() {
            bundled_node.to_string_lossy().to_string()
        } else {
            "node".to_string()
        };

        let data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("无法获取本机应用数据目录: {}", e))?
            .join("collector-data");
        std::fs::create_dir_all(&data_dir).map_err(|e| format!("创建采集数据目录失败: {}", e))?;

        let work_cwd = bridge_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .to_path_buf();

        let mut cmd = std::process::Command::new(&node_exe);
        cmd.arg(&bridge_path)
            .current_dir(&work_cwd)
            .env("SOLAR_DATA_DIR", data_dir.to_string_lossy().to_string())
            .env("PORT", "18787")
            .creation_flags(0x08000000); // CREATE_NO_WINDOW

        let child = cmd
            .spawn()
            .map_err(|e| format!("启动内置采集引擎失败 ({}): {}", node_exe, e))?;

        if let Some(state) = app.try_state::<CollectorProcess>() {
            if let Ok(mut guard) = state.0.lock() {
                if let Some(mut old) = guard.take() {
                    let _ = old.kill();
                }
                *guard = Some(child);
            }
        }

        for _ in 0..20 {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            if let Ok(resp) = client.get(&health_url).send().await {
                if resp.status().is_success() && resp.text().await.unwrap_or_default().contains("embedded-local-collector") {
                    return Ok(EmbeddedCollectorStatus {
                        ok: true,
                        embedded: true,
                        url,
                        message: "已自动拉起内置采集引擎（零外部依赖）".to_string(),
                    });
                }
            }
        }

        return Err("内置采集引擎启动超时，请检查防火墙是否拦截本机 18787 端口".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Ok(EmbeddedCollectorStatus {
            ok: false,
            embedded: false,
            url,
            message: "移动端使用手机本机直采模式，无需桌面内置 Node 引擎".to_string(),
        })
    }
}


#[derive(Serialize)]
struct BridgeHttpResponse {
    status: u16,
    ok: bool,
    body: String,
}

#[tauri::command]
async fn bridge_http(
    method: String,
    url: String,
    body: Option<String>,
    token: Option<String>,
) -> Result<BridgeHttpResponse, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|e| format!("创建本地请求客户端失败: {}", e))?;

    let mut req = match method.to_uppercase().as_str() {
        "POST" => client.post(&url),
        "PUT" => client.put(&url),
        "DELETE" => client.delete(&url),
        _ => client.get(&url),
    };

    req = req.header("Content-Type", "application/json");
    if let Some(tk) = token {
        if !tk.trim().is_empty() {
            req = req.header("X-Solar-Token", tk);
        }
    }
    if let Some(b) = body {
        req = req.body(b);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("连接本地采集引擎失败 ({}): {}", url, e))?;
    let status = resp.status().as_u16();
    let ok = resp.status().is_success();
    let text = resp.text().await.unwrap_or_default();
    Ok(BridgeHttpResponse {
        status,
        ok,
        body: text,
    })
}

#[tauri::command]
async fn native_direct_collect(
    creds_json: String,
) -> Result<mobile_collector::DirectCollectResult, String> {
    mobile_collector::run_direct_collect(creds_json).await
}

fn parse_ver(v: &str) -> Vec<u32> {
    v.trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .split('.')
        .map(|s| s.parse::<u32>().unwrap_or(0))
        .collect()
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let a = parse_ver(latest);
    let b = parse_ver(current);
    let len = a.len().max(b.len());
    for i in 0..len {
        let va = *a.get(i).unwrap_or(&0);
        let vb = *b.get(i).unwrap_or(&0);
        if va > vb {
            return true;
        }
        if va < vb {
            return false;
        }
    }
    false
}

#[tauri::command]
async fn check_app_update(
    repo: String,
    current_version: String,
    platform: String,
) -> Result<UpdateCheckResult, String> {
    let client = reqwest::Client::builder()
        .user_agent("Solar-Ops-Workbench-Updater/2.0")
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("创建网络客户端失败: {}", e))?;

    let api_url = format!("https://api.github.com/repos/{}/releases/latest", repo);
    let resp = client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("检查更新失败，请检查网络: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub Releases 接口返回状态 {}", resp.status()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("解析版本信息失败: {}", e))?;

    let tag = json["tag_name"]
        .as_str()
        .unwrap_or(&current_version)
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();
    let release_url = json["html_url"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let notes = json["body"].as_str().unwrap_or("").to_string();

    let mut download_url = String::new();
    let mut asset_name = String::new();
    if let Some(assets) = json["assets"].as_array() {
        let mut candidates: HashMap<&str, (String, String)> = HashMap::new();
        for asset in assets {
            let name = asset["name"].as_str().unwrap_or("");
            let url = asset["browser_download_url"].as_str().unwrap_or("");
            let lower = name.to_lowercase();
            if lower.ends_with(".exe") {
                candidates.insert("windows", (name.to_string(), url.to_string()));
            } else if lower.ends_with(".apk") {
                candidates.insert("android", (name.to_string(), url.to_string()));
            }
        }
        if let Some((n, u)) = candidates.get(platform.as_str()) {
            asset_name = n.clone();
            download_url = u.clone();
        }
    }

    Ok(UpdateCheckResult {
        has_update: is_newer_version(&tag, &current_version),
        current_version,
        latest_version: tag,
        release_url,
        download_url,
        asset_name,
        notes,
    })
}

async fn download_file_with_progress(
    app: &AppHandle,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("Solar-Ops-Workbench-Updater/2.0")
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("初始化下载器失败: {}", e))?;

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("下载安装包失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("下载失败，服务器返回 {}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建临时目录失败: {}", e))?;
    }
    let mut file =
        std::fs::File::create(dest).map_err(|e| format!("创建安装包文件失败: {}", e))?;
    let mut downloaded: u64 = 0;
    let mut last_percent: u8 = 0;

    use std::io::Write;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取下载流失败: {}", e))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("写入文件失败: {}", e))?;
        downloaded += chunk.len() as u64;
        let percent = if total > 0 {
            ((downloaded as f64 / total as f64) * 100.0).min(100.0) as u8
        } else {
            0
        };
        if percent != last_percent || downloaded == total {
            last_percent = percent;
            let _ = app.emit(
                "update-download-progress",
                DownloadProgressPayload {
                    downloaded,
                    total,
                    percent,
                },
            );
        }
    }
    Ok(())
}

#[tauri::command]
async fn download_and_run_windows_installer(
    app: AppHandle,
    url: String,
    filename: String,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let safe_name = if filename.trim().is_empty() {
            "SolarOpsWorkbench-Setup.exe".to_string()
        } else {
            filename
        };
        let dest = std::env::temp_dir().join("solar_ops_update").join(safe_name);
        download_file_with_progress(&app, &url, &dest).await?;
        std::process::Command::new(&dest)
            .spawn()
            .map_err(|e| format!("拉起安装程序失败: {}", e))?;
        return Ok(dest.to_string_lossy().to_string());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, url, filename);
        Err("仅 Windows 桌面端支持自动运行安装包".to_string())
    }
}

#[tauri::command]
async fn download_android_apk_in_app(
    app: AppHandle,
    url: String,
    filename: String,
) -> Result<String, String> {
    let safe_name = if filename.trim().is_empty() {
        "solar-ops-workbench-update.apk".to_string()
    } else {
        filename
    };
    let base_dir = app
        .path()
        .cache_dir()
        .or_else(|_| app.path().app_cache_dir())
        .map_err(|e| format!("无法获取缓存目录: {}", e))?;
    let dest = base_dir.join("updates").join(safe_name);
    download_file_with_progress(&app, &url, &dest).await?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("无法打开链接: {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(CollectorProcess(Mutex::new(None)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            scan_docs_folder,
            reveal_in_explorer,
            ensure_embedded_collector,
            bridge_http,
            native_direct_collect,
            check_app_update,
            download_and_run_windows_installer,
            download_android_apk_in_app,
            open_external_url
        ])
        .build(tauri::generate_context!())
        .expect("error while building Solar Ops Workbench");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<CollectorProcess>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                    }
                }
            }
        }
    });
}
