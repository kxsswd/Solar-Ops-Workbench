use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

#[derive(Debug, Deserialize)]
pub struct CredEntry {
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct DirectCollectFailure {
    pub id: String,
    pub error: String,
    pub stage: String,
    #[serde(rename = "durationMs")]
    pub duration_ms: u64,
}

#[derive(Debug, Serialize)]
pub struct DirectCollectResult {
    pub platforms: Vec<Value>,
    pub failures: Vec<DirectCollectFailure>,
    pub timings: HashMap<String, u64>,
    #[serde(rename = "lastRefreshAt")]
    pub last_refresh_at: String,
    #[serde(rename = "refreshMessage")]
    pub refresh_message: String,
}

fn parse_num(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s
            .chars()
            .filter(|c| c.is_ascii_digit() || *c == '.' || *c == '-')
            .collect::<String>()
            .parse::<f64>()
            .unwrap_or(0.0),
        _ => 0.0,
    }
}

async fn collect_growatt_direct(username: &str, password: &str) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .cookie_store(true)
        .danger_accept_invalid_certs(true)
        .timeout(Duration::from_secs(25))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))?;

    // 1. 访问登录页获取初始会话 Cookie
    let _ = client
        .get("https://server-cn.growatt.com/login")
        .send()
        .await
        .map_err(|e| format!("无法连接古瑞瓦特服务器: {}", e))?;

    // 2. 提交账号密码登录
    let login_res = client
        .post("https://server-cn.growatt.com/login")
        .header("Referer", "https://server-cn.growatt.com/login")
        .header("X-Requested-With", "XMLHttpRequest")
        .form(&[
            ("account", username),
            ("password", password),
            ("validateCode", ""),
            ("isReadPact", "1"),
        ])
        .send()
        .await
        .map_err(|e| format!("古瑞瓦特登录请求失败: {}", e))?;

    let login_text = login_res.text().await.unwrap_or_default();
    if let Ok(lj) = serde_json::from_str::<Value>(&login_text) {
        if lj.get("result").and_then(|v| v.as_i64()) == Some(0) {
            let msg = lj
                .get("msg")
                .and_then(|v| v.as_str())
                .unwrap_or("账号或密码错误");
            return Err(format!("古瑞瓦特登录失败: {}", msg));
        }
    }

    // 3. 拉取电站列表
    let list_res = client
        .post("https://server-cn.growatt.com/selectPlant/getPlantList")
        .header("Referer", "https://server-cn.growatt.com/index")
        .header("X-Requested-With", "XMLHttpRequest")
        .form(&[("currPage", "1"), ("pageSize", "50")])
        .send()
        .await
        .map_err(|e| format!("拉取古瑞瓦特电站列表失败: {}", e))?;

    let list_json: Value = list_res
        .json()
        .await
        .map_err(|e| format!("解析古瑞瓦特电站列表失败（可能需要内置浏览器直采）: {}", e))?;

    let datas = list_json
        .get("datas")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "古瑞瓦特未返回电站列表，请尝试点击该平台的「内置浏览器直采」".to_string())?;

    let mut stations = Vec::new();
    let mut total_power = 0.0;
    let mut total_today = 0.0;
    let mut total_cap = 0.0;
    let mut normal_cnt = 0;
    let mut offline_cnt = 0;

    for d in datas {
        let name = d
            .get("plantName")
            .and_then(|v| v.as_str())
            .unwrap_or("古瑞瓦特电站");
        let online_num = parse_num(d.get("onlineNum"));
        let status = if online_num > 0.0 { "normal" } else { "offline" };
        if status == "normal" {
            normal_cnt += 1;
        } else {
            offline_cnt += 1;
        }
        let cap = parse_num(d.get("nominalPower"));
        let power = parse_num(d.get("currentPac"));
        let today_kwh = parse_num(d.get("eToday"));
        total_cap += cap;
        total_power += power;
        total_today += today_kwh;

        stations.push(json!({
            "name": name,
            "status": status,
            "capacityKwp": cap,
            "powerKw": power,
            "todayKwh": today_kwh,
            "alarmCount": 0,
            "devices": [],
            "alarms": []
        }));
    }

    Ok(json!({
        "id": "growatt",
        "name": "古瑞瓦特",
        "short": "古瑞瓦特",
        "fetchStatus": "live",
        "capacityKwp": total_cap,
        "powerKw": total_power,
        "todayKwh": total_today,
        "stationCount": stations.len(),
        "normalCount": normal_cnt,
        "warningCount": 0,
        "offlineCount": offline_cnt,
        "alarmCount": 0,
        "alarms": [],
        "stations": stations
    }))
}

pub async fn run_direct_collect(creds_json: String) -> Result<DirectCollectResult, String> {
    let creds: HashMap<String, CredEntry> =
        serde_json::from_str(&creds_json).map_err(|e| format!("凭据解析失败: {}", e))?;

    let mut platforms = Vec::new();
    let mut failures = Vec::new();
    let mut timings = HashMap::new();

    // 1. 纯 HTTP 直连：古瑞瓦特
    if let Some(c) = creds.get("growatt") {
        if !c.username.trim().is_empty() && !c.password.trim().is_empty() {
            let t0 = Instant::now();
            match collect_growatt_direct(c.username.trim(), c.password.trim()).await {
                Ok(val) => {
                    timings.insert("growatt".to_string(), t0.elapsed().as_millis() as u64);
                    platforms.push(val);
                }
                Err(err) => {
                    let ms = t0.elapsed().as_millis() as u64;
                    timings.insert("growatt".to_string(), ms);
                    failures.push(DirectCollectFailure {
                        id: "growatt".to_string(),
                        error: err,
                        stage: "login".to_string(),
                        duration_ms: ms,
                    });
                }
            }
        }
    }

    // 2. 其余已填账号但依赖前端 JS 加密/验证码的平台，给出清晰引导使用手机内置浏览器直采
    let webview_platforms = [
        ("huawei", "华为智能光伏"),
        ("isolarcloud", "阳光云"),
        ("ginlong", "锦浪云"),
        ("goodwe", "固德威（总）"),
        ("hopewind", "禾望云"),
        ("zhihui", "智慧光伏"),
        ("greenpower", "华鹰游艇"),
        ("we-goodwe", "固德威 WE 计量"),
    ];

    for (pid, pname) in webview_platforms {
        if let Some(c) = creds.get(pid) {
            if !c.username.trim().is_empty() && !c.password.trim().is_empty() {
                failures.push(DirectCollectFailure {
                    id: pid.to_string(),
                    error: format!("{} 登录含前端加密或验证码，请点该平台卡片的「内置浏览器直采」完成一次登录抓取", pname),
                    stage: "webview".to_string(),
                    duration_ms: 0,
                });
            }
        }
    }

    let ok_count = platforms.len();
    let msg = if ok_count > 0 {
        format!(
            "手机直连已更新 {} 个平台；其余加密/验证码平台可点卡片上的「内置浏览器直采」独立抓取",
            ok_count
        )
    } else {
        "请点击各平台卡片上的「内置浏览器直采」直接在手机内登录抓取（自动填充已保存账号密码）".to_string()
    };

    Ok(DirectCollectResult {
        platforms,
        failures,
        timings,
        last_refresh_at: "".to_string(),
        refresh_message: msg,
    })
}
