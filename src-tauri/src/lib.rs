use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::path::Path;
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

        // 1. Exact ZD-xxx folder prefix match (compatible with existing 资料库 structure)
        for seg in &parts[..parts.len().saturating_sub(1)] {
            if let Some(found) = extract_zd_code(seg) {
                sid = Some(found);
                match_type = "code".to_string();
                break;
            }
        }

        // 2. Fallback: fuzzy match station short/full name against path segments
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

        // Match D01-D28 category code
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .invoke_handler(tauri::generate_handler![scan_docs_folder, reveal_in_explorer])
        .run(tauri::generate_context!())
        .expect("error while running solar ops workbench");
}
