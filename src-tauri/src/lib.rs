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
    #[serde(default)]
    project_company: String,
    #[serde(default)]
    owner: String,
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
    speed_bps: u64,
    channel: String,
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
        ("D01", &["立项", "备案", "核准", "发改", "环评", "能评"]),
        ("D02", &["接入系统", "电网接入", "接网意见", "供电方案", "接入批复"]),
        ("D03", &["购售电", "并网调度", "供用电合同", "电费结算协议", "电网合同"]),
        ("D04", &["屋顶租赁", "屋顶协议", "场地租赁", "能源管理", "emc", "租赁合同", "合作协议"]),
        ("D05", &["设计图纸", "施工图", "竣工图", "电气主接线", "图纸", "cad", "dwg", "布置图"]),
        ("D06", &["组件", "逆变器", "出厂检验", "合格证", "设备清册", "检测报告", "质保书"]),
        ("D07", &["并网验收", "竣工验收", "启动验收", "验收报告", "验收单", "移交"]),
        ("D08", &["电表", "计量", "检定证书", "倍率", "底码", "抄表", "互感器"]),
        ("D09", &["保险单", "财产险", "机器损坏险", "保单", "投保"]),
        ("D10", &["epc", "总承包", "施工合同", "工程合同", "质保金"]),
        ("D11", &["运维协议", "运维合同", "代维", "巡检记录", "消缺", "清洗"]),
        ("D12", &["安全", "应急预案", "消防", "防雷", "接地"]),
        ("D13", &["荷载", "结构复核", "屋面鉴定", "加固", "厂房产权", "房产证"]),
        ("D14", &["发票", "结算单", "电费单", "对账单", "付款"]),
        ("D15", &["照片", "航拍", "现场图", "铭牌"]),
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
    for pat in ["ZD-", "ZD"] {
        if let Some(idx) = upper.find(pat) {
            let digits: String = upper[idx + pat.len()..]
                .chars()
                .take(3)
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if digits.len() >= 2 {
                return Some(format!("ZD-{:0>3}", digits));
            }
        }
    }
    None
}

fn normalize_station_text(s: &str) -> String {
    let mut cleaned = String::with_capacity(s.len());
    for c in s.to_lowercase().chars() {
        if c.is_whitespace()
            || matches!(
                c,
                '（' | '）' | '(' | ')' | '[' | ']' | '【' | '】' | '-' | '_' | '.' | '·' | '/' | '\\' | '、' | ',' | '，'
            )
        {
            continue;
        }
        cleaned.push(c);
    }
    let mut out = cleaned;
    for suffix in [
        "分布式光伏发电项目",
        "分布式光伏电站",
        "分布式光伏",
        "光伏发电项目",
        "光伏电站",
        "光伏项目",
        "发电项目",
        "有限责任公司",
        "股份有限公司",
        "有限公司",
        "公司",
        "mwp",
        "kwp",
        "mw",
        "kw",
        "一期",
        "二期",
        "三期",
        "项目",
        "场站",
        "电站",
        "资料库",
        "资料",
    ] {
        out = out.replace(suffix, "");
    }
    out.chars().filter(|c| !c.is_ascii_digit()).collect()
}

fn bigram_overlap_score(haystack: &str, needle: &str) -> f64 {
    let n_chars: Vec<char> = needle.chars().collect();
    if n_chars.len() < 2 {
        return 0.0;
    }
    let mut hits: usize = 0;
    let total = n_chars.len() - 1;
    for win in n_chars.windows(2) {
        let bg: String = win.iter().collect();
        if haystack.contains(&bg) {
            hits += 1;
        }
    }
    hits as f64 / total as f64
}

fn match_station_for_path(
    rel_path: &str,
    root_name: &str,
    stations: &[StationHint],
) -> (String, String) {
    let full_probe = format!("{}/{}", root_name, rel_path);

    if let Some(code) = detect_station_code(&full_probe) {
        if let Some(st) = stations.iter().find(|s| s.id.eq_ignore_ascii_case(&code)) {
            return (st.id.clone(), "code".to_string());
        }
        return (code, "code".to_string());
    }

    let path_lower = full_probe.to_lowercase();
    let path_norm = normalize_station_text(&full_probe);

    for st in stations {
        let short_raw = st.short.trim().to_lowercase();
        let short_norm = normalize_station_text(&st.short);
        if short_raw.chars().count() >= 2 && path_lower.contains(&short_raw) {
            return (st.id.clone(), "name".to_string());
        }
        if short_norm.chars().count() >= 2 && path_norm.contains(&short_norm) {
            return (st.id.clone(), "name".to_string());
        }
        let full_norm = normalize_station_text(&st.full);
        if full_norm.chars().count() >= 3 && path_norm.contains(&full_norm) {
            return (st.id.clone(), "name".to_string());
        }
    }

    for st in stations {
        let comp_norm = normalize_station_text(&st.project_company);
        if comp_norm.chars().count() >= 3 && path_norm.contains(&comp_norm) {
            return (st.id.clone(), "company".to_string());
        }
        let owner_norm = normalize_station_text(&st.owner);
        if owner_norm.chars().count() >= 3 && path_norm.contains(&owner_norm) {
            return (st.id.clone(), "company".to_string());
        }
    }

    let mut best_sid: Option<String> = None;
    let mut best_score: f64 = 0.0;
    for st in stations {
        let mut s_best = 0.0_f64;
        for cand in [&st.short, &st.full, &st.owner, &st.project_company] {
            let cn = normalize_station_text(cand);
            if cn.chars().count() >= 2 {
                let sc = bigram_overlap_score(&path_norm, &cn);
                if sc > s_best {
                    s_best = sc;
                }
            }
        }
        if s_best >= 0.65 && s_best > best_score {
            best_score = s_best;
            best_sid = Some(st.id.clone());
        }
    }
    if let Some(sid) = best_sid {
        return (sid, "fuzzy".to_string());
    }

    let top_folder = rel_path
        .split('/')
        .next()
        .filter(|s| !s.is_empty() && !s.contains('.'))
        .unwrap_or(if root_name.is_empty() { "未分类" } else { root_name })
        .to_string();
    (top_folder, "folder".to_string())
}

fn scan_single_root_into(
    root_path: &str,
    station_list: &[StationHint],
    seen_paths: &mut std::collections::HashSet<String>,
    files: &mut Vec<LocalDocFileOut>,
    total_files: &mut usize,
) -> Result<(), String> {
    let root = Path::new(root_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("目录不存在或无法访问: {}", root_path));
    }
    let root_name = root
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();

    for entry in WalkDir::new(root)
        .max_depth(8)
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
        let abs_str = path.to_string_lossy().to_string();
        let dedupe_key = abs_str.to_lowercase();
        if !seen_paths.insert(dedupe_key) {
            continue;
        }
        *total_files += 1;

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

        let (sid, match_type) = match_station_for_path(&rel_path, &root_name, station_list);
        let code = detect_doc_code(&name)
            .or_else(|| detect_doc_code(&rel_path))
            .unwrap_or_else(|| "其他".to_string());

        files.push(LocalDocFileOut {
            id: format!("doc-{}", *total_files),
            sid,
            code,
            name,
            sub,
            updated: "".to_string(),
            size,
            abs_path: abs_str,
            rel_path,
            ext,
            match_type,
        });
    }
    Ok(())
}

#[tauri::command]
fn scan_docs_folder(
    root_path: String,
    stations: Option<Vec<StationHint>>,
) -> Result<ScanDocsResponse, String> {
    let station_list = stations.unwrap_or_default();
    let mut files = Vec::new();
    let mut seen_paths = std::collections::HashSet::new();
    let mut total_files: usize = 0;
    scan_single_root_into(&root_path, &station_list, &mut seen_paths, &mut files, &mut total_files)?;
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
fn scan_docs_folders(
    root_paths: Vec<String>,
    stations: Option<Vec<StationHint>>,
) -> Result<ScanDocsResponse, String> {
    let valid_roots: Vec<String> = root_paths
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if valid_roots.is_empty() {
        return Err("请至少添加一个本地资料库目录".to_string());
    }
    let station_list = stations.unwrap_or_default();
    let mut files = Vec::new();
    let mut seen_paths = std::collections::HashSet::new();
    let mut total_files: usize = 0;
    let mut ok_roots: Vec<String> = Vec::new();
    let mut last_err = String::new();

    for rp in &valid_roots {
        match scan_single_root_into(rp, &station_list, &mut seen_paths, &mut files, &mut total_files) {
            Ok(()) => ok_roots.push(rp.clone()),
            Err(e) => last_err = e,
        }
    }
    if ok_roots.is_empty() {
        return Err(if last_err.is_empty() {
            "所选目录均无法访问".to_string()
        } else {
            last_err
        });
    }

    let matched_files = files.len();
    Ok(ScanDocsResponse {
        root_path: ok_roots.join(" ; "),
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

    let expected_ver = env!("CARGO_PKG_VERSION");
    if let Ok(resp) = client.get(&health_url).send().await {
        if resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            if txt.contains("embedded-local-collector") {
                let running_ver = serde_json::from_str::<serde_json::Value>(&txt)
                    .ok()
                    .and_then(|v| v.get("version").and_then(|s| s.as_str()).map(|s| s.to_string()))
                    .unwrap_or_default();
                if running_ver == expected_ver {
                    return Ok(EmbeddedCollectorStatus {
                        ok: true,
                        embedded: true,
                        url,
                        message: format!("本地内置采集引擎运行中 (v{})", running_ver),
                    });
                }
                // 检测到旧版内置采集引擎残留，先优雅关闭再拉起新版
                let shutdown_url = format!("{}/api/shutdown", url);
                let _ = client.post(&shutdown_url).send().await;
                tokio::time::sleep(std::time::Duration::from_millis(600)).await;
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
fn local_zhihui_url(app: AppHandle) -> Option<String> {
    let path = app.path().app_data_dir().ok()?
        .join("collector-data").join("data").join("platforms.local.json");
    let raw = std::fs::read_to_string(path).ok()?;
    let config: serde_json::Value = serde_json::from_str(raw.trim_start_matches('\u{feff}')).ok()?;
    config.get("zhihuiUrl")?.as_str().map(str::to_owned)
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

#[derive(Clone)]
struct ProbeHit {
    channel: String,
    url: String,
    total: u64,
    supports_range: bool,
    probe_ms: u64,
}

fn build_download_candidates(url: &str, mirror_prefix: Option<&str>) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let is_github = url.starts_with("https://github.com/") || url.starts_with("http://github.com/");
    if is_github {
        if let Some(raw) = mirror_prefix {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                let normalized = if trimmed.ends_with('/') {
                    trimmed.to_string()
                } else {
                    format!("{}/", trimmed)
                };
                out.push(("自定义加速镜像".to_string(), format!("{}{}", normalized, url)));
            }
        }
        out.push((
            "ghfast.top 加速节点".to_string(),
            format!("https://ghfast.top/{}", url),
        ));
        out.push((
            "gh-proxy.com 加速节点".to_string(),
            format!("https://gh-proxy.com/{}", url),
        ));
        out.push((
            "ghproxy.net 加速节点".to_string(),
            format!("https://ghproxy.net/{}", url),
        ));
        out.push((
            "gh.llkk.cc 加速节点".to_string(),
            format!("https://gh.llkk.cc/{}", url),
        ));
        out.push(("GitHub 官方直连".to_string(), url.to_string()));
    } else {
        out.push(("直连下载".to_string(), url.to_string()));
    }
    out
}

fn parse_total_from_content_range(val: &str) -> Option<u64> {
    val.rsplit('/').next()?.trim().parse::<u64>().ok()
}

fn is_html_content_type(headers: &reqwest::header::HeaderMap) -> bool {
    headers
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_lowercase().contains("text/html"))
        .unwrap_or(false)
}

async fn probe_fastest_candidates(candidates: Vec<(String, String)>) -> Vec<ProbeHit> {
    let client = match reqwest::Client::builder()
        .user_agent("Solar-Ops-Workbench-Updater/2.0")
        .connect_timeout(std::time::Duration::from_secs(5))
        .timeout(std::time::Duration::from_secs(7))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
    {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };

    let total_candidates = candidates.len();
    let hits: std::sync::Arc<Mutex<Vec<ProbeHit>>> = std::sync::Arc::new(Mutex::new(Vec::new()));
    let done_count = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));

    for (channel, cand_url) in candidates {
        let client = client.clone();
        let hits = hits.clone();
        let done_count = done_count.clone();
        tauri::async_runtime::spawn(async move {
            let started = std::time::Instant::now();
            if let Ok(mut resp) = client
                .get(&cand_url)
                .header(reqwest::header::RANGE, "bytes=0-65535")
                .send()
                .await
            {
                let status = resp.status();
                if !is_html_content_type(resp.headers())
                    && (status == reqwest::StatusCode::PARTIAL_CONTENT || status.is_success())
                {
                    let (total, supports_range) = if status == reqwest::StatusCode::PARTIAL_CONTENT {
                        let parsed = resp
                            .headers()
                            .get(reqwest::header::CONTENT_RANGE)
                            .and_then(|v| v.to_str().ok())
                            .and_then(parse_total_from_content_range)
                            .unwrap_or(0);
                        // 读取 64KB 探测包以测出真实吞吐耗时
                        while let Ok(Some(_)) = resp.chunk().await {}
                        (parsed, parsed > 0)
                    } else {
                        let len = resp.content_length().unwrap_or(0);
                        let accept_ranges = resp
                            .headers()
                            .get(reqwest::header::ACCEPT_RANGES)
                            .and_then(|v| v.to_str().ok())
                            .map(|s| s.to_lowercase().contains("bytes"))
                            .unwrap_or(false);
                        let _ = resp.chunk().await;
                        (len, accept_ranges && len > 0)
                    };

                    // 排除异常极小文本页（真实安装包均大于 100KB）
                    if total == 0 || total >= 100_000 {
                        let probe_ms = started.elapsed().as_millis() as u64;
                        if let Ok(mut guard) = hits.lock() {
                            guard.push(ProbeHit {
                                channel,
                                url: cand_url,
                                total,
                                supports_range,
                                probe_ms,
                            });
                        }
                    }
                }
            }
            done_count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        });
    }

    let wait_start = std::time::Instant::now();
    let mut first_hit_at: Option<std::time::Instant> = None;
    loop {
        let finished = done_count.load(std::sync::atomic::Ordering::SeqCst);
        let hit_len = hits.lock().map(|g| g.len()).unwrap_or(0);
        if hit_len > 0 && first_hit_at.is_none() {
            first_hit_at = Some(std::time::Instant::now());
        }
        if finished >= total_candidates {
            break;
        }
        if let Some(t0) = first_hit_at {
            if t0.elapsed() >= std::time::Duration::from_millis(1200) {
                break;
            }
        }
        if wait_start.elapsed() >= std::time::Duration::from_secs(8) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    }

    let mut list = hits.lock().map(|g| g.clone()).unwrap_or_default();
    list.sort_by(|a, b| {
        let a_custom = a.channel == "自定义加速镜像";
        let b_custom = b.channel == "自定义加速镜像";
        b_custom
            .cmp(&a_custom)
            .then_with(|| a.probe_ms.cmp(&b.probe_ms))
    });
    list
}

async fn download_chunked_with_progress(
    app: &AppHandle,
    hit: &ProbeHit,
    dest: &Path,
) -> Result<(), String> {
    use std::io::Write;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::Arc;

    const CONCURRENCY: usize = 6;
    let total = hit.total;
    if total == 0 {
        return Err("文件大小未知，无法启用多线程分片".to_string());
    }

    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建临时目录失败: {}", e))?;
    }

    let parts_dir = dest.with_extension("parts");
    let _ = std::fs::remove_dir_all(&parts_dir);
    std::fs::create_dir_all(&parts_dir).map_err(|e| format!("创建分片目录失败: {}", e))?;

    let chunk_size = (total + CONCURRENCY as u64 - 1) / CONCURRENCY as u64;
    let mut ranges: Vec<(usize, u64, u64)> = Vec::new();
    for i in 0..CONCURRENCY {
        let start = i as u64 * chunk_size;
        if start >= total {
            break;
        }
        let end = ((i as u64 + 1) * chunk_size - 1).min(total - 1);
        ranges.push((i, start, end));
    }

    let client = reqwest::Client::builder()
        .user_agent("Solar-Ops-Workbench-Updater/2.0")
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|e| format!("初始化分片下载器失败: {}", e))?;

    let downloaded_atomic = Arc::new(AtomicU64::new(0));
    let done_flag = Arc::new(AtomicBool::new(false));
    let channel_label = format!("{} ({}线程加速)", hit.channel, ranges.len());

    // 启动定时进度与实时网速上报任务
    let emitter_app = app.clone();
    let emitter_dl = downloaded_atomic.clone();
    let emitter_done = done_flag.clone();
    let emitter_channel = channel_label.clone();
    let emitter_handle = tauri::async_runtime::spawn(async move {
        let mut prev_dl: u64 = 0;
        let mut prev_time = std::time::Instant::now();
        let mut ema_speed: f64 = 0.0;
        while !emitter_done.load(Ordering::Relaxed) {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            if emitter_done.load(Ordering::Relaxed) {
                break;
            }
            let now = std::time::Instant::now();
            let dl = emitter_dl.load(Ordering::Relaxed).min(total);
            let dt = now.duration_since(prev_time).as_secs_f64();
            if dt >= 0.2 {
                let inst = (dl.saturating_sub(prev_dl) as f64) / dt;
                ema_speed = if ema_speed <= 0.1 {
                    inst
                } else {
                    ema_speed * 0.65 + inst * 0.35
                };
                prev_dl = dl;
                prev_time = now;
            }
            let percent = ((dl as f64 / total as f64) * 100.0).min(99.0) as u8;
            let _ = emitter_app.emit(
                "update-download-progress",
                DownloadProgressPayload {
                    downloaded: dl,
                    total,
                    percent,
                    speed_bps: ema_speed as u64,
                    channel: emitter_channel.clone(),
                },
            );
        }
    });

    let mut handles = Vec::with_capacity(ranges.len());
    for (idx, start, end) in ranges {
        let client = client.clone();
        let url = hit.url.clone();
        let part_path = parts_dir.join(format!("part_{}.bin", idx));
        let dl_counter = downloaded_atomic.clone();
        let expected_len = end - start + 1;

        let handle = tauri::async_runtime::spawn(async move {
            let mut last_err = String::new();
            for attempt in 0..3 {
                if attempt > 0 {
                    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                }
                let mut written: u64 = 0;
                let res: Result<(), String> = async {
                    let mut resp = client
                        .get(&url)
                        .header(reqwest::header::RANGE, format!("bytes={}-{}", start, end))
                        .send()
                        .await
                        .map_err(|e| format!("分片 {} 请求失败: {}", idx, e))?;

                    let status = resp.status();
                    if is_html_content_type(resp.headers()) {
                        return Err(format!("分片 {} 返回了异常网页内容", idx));
                    }
                    if status != reqwest::StatusCode::PARTIAL_CONTENT {
                        return Err(format!("分片 {} 不支持 Range，状态 {}", idx, status));
                    }

                    let mut file = std::fs::File::create(&part_path)
                        .map_err(|e| format!("创建分片文件失败: {}", e))?;
                    while let Some(chunk) = resp
                        .chunk()
                        .await
                        .map_err(|e| format!("分片 {} 读取流中断: {}", idx, e))?
                    {
                        file.write_all(&chunk)
                            .map_err(|e| format!("写入分片文件失败: {}", e))?;
                        let n = chunk.len() as u64;
                        written += n;
                        dl_counter.fetch_add(n, Ordering::Relaxed);
                    }
                    file.flush()
                        .map_err(|e| format!("刷盘分片文件失败: {}", e))?;
                    if written != expected_len {
                        return Err(format!(
                            "分片 {} 大小不完整 ({}/{})",
                            idx, written, expected_len
                        ));
                    }
                    Ok(())
                }
                .await;

                match res {
                    Ok(()) => return Ok(part_path),
                    Err(e) => {
                        if written > 0 {
                            dl_counter.fetch_sub(written, Ordering::Relaxed);
                        }
                        last_err = e;
                    }
                }
            }
            Err(last_err)
        });
        handles.push(handle);
    }

    let mut part_paths: Vec<std::path::PathBuf> = Vec::with_capacity(handles.len());
    let mut first_err: Option<String> = None;
    for handle in handles {
        match handle.await {
            Ok(Ok(p)) => part_paths.push(p),
            Ok(Err(e)) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
            }
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(format!("下载线程异常: {}", e));
                }
            }
        }
    }

    done_flag.store(true, Ordering::Relaxed);
    let _ = emitter_handle.await;

    if let Some(err) = first_err {
        let _ = std::fs::remove_dir_all(&parts_dir);
        return Err(err);
    }

    // 顺序合并全部分片
    let tmp_dest = dest.with_extension("merging");
    {
        let mut out_file = std::fs::File::create(&tmp_dest)
            .map_err(|e| format!("创建合并安装包失败: {}", e))?;
        for part_path in &part_paths {
            let mut part_file = std::fs::File::open(part_path)
                .map_err(|e| format!("读取分片文件失败: {}", e))?;
            std::io::copy(&mut part_file, &mut out_file)
                .map_err(|e| format!("合并安装包失败: {}", e))?;
        }
        out_file
            .flush()
            .map_err(|e| format!("写入最终安装包失败: {}", e))?;
    }
    let _ = std::fs::remove_dir_all(&parts_dir);

    let merged_len = std::fs::metadata(&tmp_dest).map(|m| m.len()).unwrap_or(0);
    if merged_len != total {
        let _ = std::fs::remove_file(&tmp_dest);
        return Err(format!("安装包校验不完整 ({}/{})", merged_len, total));
    }
    if dest.exists() {
        let _ = std::fs::remove_file(dest);
    }
    std::fs::rename(&tmp_dest, dest).map_err(|e| format!("保存安装包失败: {}", e))?;

    let _ = app.emit(
        "update-download-progress",
        DownloadProgressPayload {
            downloaded: total,
            total,
            percent: 100,
            speed_bps: 0,
            channel: channel_label,
        },
    );
    Ok(())
}

async fn download_single_stream_with_progress(
    app: &AppHandle,
    channel: &str,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    use std::io::Write;

    let client = reqwest::Client::builder()
        .user_agent("Solar-Ops-Workbench-Updater/2.0")
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(300))
        .redirect(reqwest::redirect::Policy::limited(10))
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
    if is_html_content_type(resp.headers()) {
        return Err("镜像节点返回了网页而非安装包".to_string());
    }

    let total = resp.content_length().unwrap_or(0);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建临时目录失败: {}", e))?;
    }
    let tmp_dest = dest.with_extension("downloading");
    let mut file =
        std::fs::File::create(&tmp_dest).map_err(|e| format!("创建安装包文件失败: {}", e))?;
    let mut downloaded: u64 = 0;
    let mut last_emit = std::time::Instant::now();
    let mut prev_dl: u64 = 0;
    let mut ema_speed: f64 = 0.0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取下载流失败: {}", e))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("写入文件失败: {}", e))?;
        downloaded += chunk.len() as u64;
        let now = std::time::Instant::now();
        let dt = now.duration_since(last_emit).as_secs_f64();
        if dt >= 0.25 || (total > 0 && downloaded == total) {
            if dt >= 0.1 {
                let inst = (downloaded.saturating_sub(prev_dl) as f64) / dt;
                ema_speed = if ema_speed <= 0.1 {
                    inst
                } else {
                    ema_speed * 0.65 + inst * 0.35
                };
            }
            prev_dl = downloaded;
            last_emit = now;
            let percent = if total > 0 {
                ((downloaded as f64 / total as f64) * 100.0).min(100.0) as u8
            } else {
                0
            };
            let _ = app.emit(
                "update-download-progress",
                DownloadProgressPayload {
                    downloaded,
                    total,
                    percent,
                    speed_bps: ema_speed as u64,
                    channel: channel.to_string(),
                },
            );
        }
    }
    file.flush()
        .map_err(|e| format!("写入文件刷盘失败: {}", e))?;
    drop(file);

    if total > 0 && downloaded != total {
        let _ = std::fs::remove_file(&tmp_dest);
        return Err(format!("安装包下载不完整 ({}/{})", downloaded, total));
    }
    if dest.exists() {
        let _ = std::fs::remove_file(dest);
    }
    std::fs::rename(&tmp_dest, dest).map_err(|e| format!("保存安装包失败: {}", e))?;

    let _ = app.emit(
        "update-download-progress",
        DownloadProgressPayload {
            downloaded,
            total: if total > 0 { total } else { downloaded },
            percent: 100,
            speed_bps: 0,
            channel: channel.to_string(),
        },
    );
    Ok(())
}

async fn download_file_with_progress(
    app: &AppHandle,
    url: &str,
    dest: &Path,
    mirror_prefix: Option<&str>,
) -> Result<(), String> {
    let candidates = build_download_candidates(url, mirror_prefix);
    let _ = app.emit(
        "update-download-progress",
        DownloadProgressPayload {
            downloaded: 0,
            total: 0,
            percent: 0,
            speed_bps: 0,
            channel: "正在测速优选最快加速节点…".to_string(),
        },
    );

    let hits = probe_fastest_candidates(candidates.clone()).await;
    let mut last_err = String::from("所有下载节点均不可用");

    if !hits.is_empty() {
        for hit in &hits {
            let res = if hit.supports_range && hit.total >= 2 * 1024 * 1024 {
                match download_chunked_with_progress(app, hit, dest).await {
                    Ok(()) => Ok(()),
                    Err(_) => {
                        download_single_stream_with_progress(app, &hit.channel, &hit.url, dest).await
                    }
                }
            } else {
                download_single_stream_with_progress(app, &hit.channel, &hit.url, dest).await
            };
            match res {
                Ok(()) => return Ok(()),
                Err(e) => {
                    last_err = format!("{} 失败: {}", hit.channel, e);
                }
            }
        }
    }

    // 兜底：若探测全部超时，按顺序直接尝试各候选节点
    for (channel, cand_url) in candidates {
        match download_single_stream_with_progress(app, &channel, &cand_url, dest).await {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = format!("{} 失败: {}", channel, e);
            }
        }
    }

    Err(format!("下载安装包失败，请重试或改用浏览器下载（{}）", last_err))
}

#[tauri::command]
async fn download_and_run_windows_installer(
    app: AppHandle,
    url: String,
    filename: String,
    mirror_prefix: Option<String>,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let safe_name = if filename.trim().is_empty() {
            "SolarOpsWorkbench-Setup.exe".to_string()
        } else {
            filename
        };
        let dest = std::env::temp_dir().join("solar_ops_update").join(safe_name);
        download_file_with_progress(&app, &url, &dest, mirror_prefix.as_deref()).await?;
        std::process::Command::new(&dest)
            .spawn()
            .map_err(|e| format!("拉起安装程序失败: {}", e))?;
        return Ok(dest.to_string_lossy().to_string());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, url, filename, mirror_prefix);
        Err("仅 Windows 桌面端支持自动运行安装包".to_string())
    }
}

#[tauri::command]
async fn download_android_apk_in_app(
    app: AppHandle,
    url: String,
    filename: String,
    mirror_prefix: Option<String>,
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
    download_file_with_progress(&app, &url, &dest, mirror_prefix.as_deref()).await?;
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
            scan_docs_folders,
            reveal_in_explorer,
            ensure_embedded_collector,
            bridge_http,
            local_zhihui_url,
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
