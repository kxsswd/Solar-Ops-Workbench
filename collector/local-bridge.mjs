import { createSchedule } from "./schedule.mjs";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { saveLocalCredentials } from "./secure-credentials.mjs";
import { BROWSER_PATH } from "./browser-path.mjs";
import {
  appendAlarms,
  readAlarmHistory,
  recordTelemetry,
  readTelemetryHistory,
  appendWeMeteringHistory,
  readWeMeteringHistory,
} from "./ops-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = process.env.SOLAR_DATA_DIR || __dirname;
const DATA_DIR = path.join(WORK_DIR, "data");
const SNAPSHOT_FILE = path.join(DATA_DIR, "snapshot.json");
const RESULT_FILE = path.join(DATA_DIR, "refresh-result.json");
const CAPTCHA_STATE_FILE = path.join(DATA_DIR, "captcha-state.json");
const CAPTCHA_ANSWER_FILE = path.join(DATA_DIR, "captcha-answer.json");
const CAPTCHA_RESULT_FILE = path.join(DATA_DIR, "captcha-result.json");
const PORT = Number(process.env.PORT || 18787);
const API_TOKEN = process.env.SOLAR_API_TOKEN || "";
const BRIDGE_VERSION = "1.1.1";

fs.mkdirSync(DATA_DIR, { recursive: true });

let refreshing = false;
let lastError = null;
let lastStartedAt = null;
let lastFinishedAt = null;
let recentLogs = [];
let captchaProc = null;
const schedule = createSchedule(path.join(DATA_DIR, "schedule.json"));

function pushLog(line) {
  const clean = String(line || "").trim();
  if (!clean) return;
  recentLogs.push(clean);
  if (recentLogs.length > 40) recentLogs = recentLogs.slice(-40);
}

function getLanUrls() {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family === "IPv4" && !info.internal) {
        urls.push(`http://${info.address}:${PORT}`);
      }
    }
  }
  return urls;
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Private-Network": "true",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Solar-Token",
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 5 * 1024 * 1024) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

function checkAuth(req) {
  if (!API_TOKEN) return true;
  const header = req.headers["x-solar-token"] || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return header === API_TOKEN;
}

function mergeCaptchaResultIntoSnapshot(platform) {
  if (!fs.existsSync(CAPTCHA_RESULT_FILE)) return false;
  try {
    const resObj = JSON.parse(fs.readFileSync(CAPTCHA_RESULT_FILE, "utf8"));
    if (!resObj?.ok || !resObj.data || resObj.platform !== platform) return false;
    let snap = { meta: {}, platforms: [] };
    if (fs.existsSync(SNAPSHOT_FILE)) {
      snap = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
      if (!snap || typeof snap !== "object" || Array.isArray(snap) || (snap.platforms != null && !Array.isArray(snap.platforms))) return false;
    }
    if (!snap.meta) snap.meta = {};
    if (!Array.isArray(snap.platforms)) snap.platforms = [];

    const fetchedAt = resObj.fetchedAt || new Date().toISOString();
    if (platform === "we-goodwe") {
      snap.wePlatform = resObj.data;
      try {
        appendWeMeteringHistory(resObj.data, fetchedAt);
      } catch {}
    } else {
      const idx = snap.platforms.findIndex((p) => p.id === platform);
      const merged = { id: platform, ...resObj.data, fetchStatus: "live" };
      if (idx >= 0) snap.platforms[idx] = { ...snap.platforms[idx], ...merged };
      else snap.platforms.push(merged);
    }
    if (platform !== "we-goodwe") snap.meta.lastRefreshAt = fetchedAt;
    snap.meta.generatedAt = fetchedAt;
    fs.writeFileSync(SNAPSHOT_FILE + ".tmp", JSON.stringify(snap, null, 2), "utf8");
    fs.renameSync(SNAPSHOT_FILE + ".tmp", SNAPSHOT_FILE);
    if (platform === "we-goodwe") return true;
    const fresh = { partial: true, platforms: snap.platforms.filter(p => p.id === platform) };
    appendAlarms(fresh, fetchedAt);
    recordTelemetry(fresh, fetchedAt);
    return true;
  } catch {
    pushLog("验证码采集结果写入失败，请检查本地快照和历史文件");
    return false;
  }
}

function triggerRefreshProcess(platforms = null, scheduled = false) {
  if (refreshing || captchaProc) return false;
  refreshing = true;
  lastStartedAt = new Date().toISOString();
  lastError = null;
  recentLogs = [];

  const childEnv = {
    ...process.env,
    SOLAR_DATA_DIR: WORK_DIR,
  };
  if (Array.isArray(platforms) && platforms.length) {
    childEnv.REFRESH_ONLY = platforms.join(",");
  }

  const child = spawn(process.execPath, [path.join(__dirname, "refresh.mjs")], {
    cwd: __dirname,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stderr = "";
  child.stdout.on("data", (d) => {
    for (const line of d.toString().split(/\r?\n/)) pushLog(line);
  });
  child.stderr.on("data", (d) => {
    const text = d.toString();
    stderr += text.slice(-1500);
    for (const line of text.split(/\r?\n/)) pushLog(`[ERR] ${line}`);
  });
  child.on("error", () => { lastError = "采集子进程启动失败"; });
  child.on("close", (code) => {
    refreshing = false;
    lastFinishedAt = new Date().toISOString();
    if (code !== 0) lastError ||= "采集进程退出，代码 " + code;
    else {
      try {
        const result = JSON.parse(fs.readFileSync(RESULT_FILE, "utf8"));
        const failed = (result.failures || []).map(f => f.id + " (" + f.stage + ")");
        if (result.weOk === false) failed.push("WE 会话失效或读取失败");
        if (failed.length) lastError = "未完成：" + failed.join("、");
      } catch { lastError = "无法读取采集结果"; }
    }
    if (scheduled) {
      try { schedule.finish(lastError); } catch { pushLog("调度结果未能保存"); }
    }
  });
  return true;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {});
  }
  if (!checkAuth(req)) {
    return sendJson(res, 401, { ok: false, error: "API Token 校验失败" });
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

  if (url.pathname === "/api/health") {
    let lastResult = null;
    if (fs.existsSync(RESULT_FILE)) {
      try {
        lastResult = JSON.parse(fs.readFileSync(RESULT_FILE, "utf8"));
      } catch {}
    }
    return sendJson(res, 200, {
      ok: true,
      version: BRIDGE_VERSION,
      mode: "embedded-local-collector",
      refreshing,
      schedule: schedule.get(),
      snapshotRevision: fs.existsSync(SNAPSHOT_FILE) ? fs.statSync(SNAPSHOT_FILE).mtimeMs : 0,
      lastStartedAt,
      lastFinishedAt,
      lastError,
      hasSnapshot: fs.existsSync(SNAPSHOT_FILE),
      browserDetected: BROWSER_PATH || "系统默认 Edge/Chromium",
      lanUrls: getLanUrls(),
      logs: recentLogs.slice(-15),
      lastResult,
    });
  }

  if (url.pathname === "/api/schedule") {
    if (req.method === "GET") return sendJson(res, 200, schedule.get());
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    // The Tauri native HTTP client has no browser Origin. Reject cross-site writes even via localhost.
    if (req.method !== "POST" || !local || req.headers.origin || !/^application\/json\b/i.test(req.headers["content-type"] || "")) {
      return sendJson(res, 403, { error: "仅限本机客户端设置调度" });
    }
    try {
      schedule.configure((await readBody(req)).autoRefreshMinutes);
      return sendJson(res, 200, schedule.get());
    } catch { return sendJson(res, 400, { error: "间隔无效或配置写入失败" }); }
  }

  if (url.pathname === "/api/shutdown" && req.method === "POST") {
    const remote = req.socket?.remoteAddress || "";
    if (!remote.includes("127.0.0.1") && !remote.includes("::1") && !remote.includes("::ffff:127.0.0.1")) {
      return sendJson(res, 403, { ok: false, error: "仅允许本机关闭采集引擎" });
    }
    sendJson(res, 200, { ok: true, message: "正在关闭旧版采集引擎" });
    setTimeout(() => process.exit(0), 120);
    return;
  }

  if (url.pathname === "/api/snapshot" && req.method === "GET") {
    if (!fs.existsSync(SNAPSHOT_FILE)) {
      return sendJson(res, 404, { ok: false, error: "尚无本地采集快照，请先点击一键本地直采" });
    }
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
      raw.alarmHistory = readAlarmHistory({ days: 90, limit: 1200 }).records;
      raw.telemetryHistory = readTelemetryHistory(true);
      raw.weMeteringHistory = readWeMeteringHistory({ days: 180, limit: 1000 }).records;
    } catch { return sendJson(res, 500, {error: "快照或历史读取失败，原文件已保留"}); }
    return sendJson(res, 200, raw);
  }

  if (url.pathname === "/api/we-history" && req.method === "GET") {
    const date = (url.searchParams.get("date") || "").trim();
    const days = Number(url.searchParams.get("days") || 180) || 180;
    const limit = Number(url.searchParams.get("limit") || 1000) || 1000;
    return sendJson(res, 200, { ok: true, ...readWeMeteringHistory({ date, days, limit }) });
  }

  if (url.pathname === "/api/credentials/sync" && req.method === "POST") {
    try {
      const body = await readBody(req);
      if (!body || typeof body.platforms !== "object") {
        return sendJson(res, 400, { ok: false, error: "缺少 platforms 凭据对象" });
      }
      saveLocalCredentials(body.platforms);
      return sendJson(res, 200, { ok: true, message: "凭据已保存至本机采集引擎（仅本地存储）" });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  if (url.pathname === "/api/refresh" && req.method === "POST") {
    if (refreshing) {
      return sendJson(res, 202, { ok: true, refreshing: true, message: "采集任务正在运行中" });
    }
    let body = {};
    try {
      body = await readBody(req);
    } catch {}

    const platforms = Array.isArray(body?.platforms) && body.platforms.length ? body.platforms : null;
    if (!triggerRefreshProcess(platforms)) return sendJson(res, 409, { error: "采集或验证码会话正在运行" });
    return sendJson(res, 202, { ok: true, refreshing: true, startedAt: lastStartedAt });
  }

  if (url.pathname === "/api/captcha/start" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const platform = String(body?.platform || "").trim();
      if (!["zhihui", "greenpower", "we-goodwe"].includes(platform)) {
        return sendJson(res, 400, { ok: false, error: "不支持的验证码平台" });
      }
      if (refreshing) return sendJson(res, 409, { error: "后台采集中，请稍后重试" });
      if (captchaProc) {
        const previous = captchaProc;
        if (previous.platform !== platform) return sendJson(res, 409, { error: "另一验证码会话正在运行" });
        previous.kill();
        await new Promise(resolve => previous.once("close", resolve));
        if (refreshing || captchaProc) return sendJson(res, 409, { error: "采集中，请稍后重试" });
      }
      for (const f of [CAPTCHA_STATE_FILE, CAPTCHA_ANSWER_FILE, CAPTCHA_RESULT_FILE]) {
        if (fs.existsSync(f)) fs.rmSync(f, { force: true });
      }
      const sessionId = `${platform}-${Date.now()}`;
      fs.writeFileSync(
        CAPTCHA_STATE_FILE,
        JSON.stringify({ id: sessionId, platform, status: "loading", message: "正在打开平台并获取验证码…", image: null }, null, 2),
        "utf8"
      );

      captchaProc = spawn(process.execPath, [path.join(__dirname, "captcha-session.mjs"), platform, sessionId], {
        cwd: __dirname,
        env: { ...process.env, SOLAR_DATA_DIR: WORK_DIR },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      captchaProc.platform = platform;
      captchaProc.sessionId = sessionId;
      let captchaStderr = "";
      captchaProc.on("error", () => { captchaStderr = "验证码进程未能启动"; });
      captchaProc.stderr.on("data", (d) => {
        captchaStderr += d.toString().slice(-500);
      });
      captchaProc.on("close", (code) => {
        if (code === 0 && mergeCaptchaResultIntoSnapshot(platform)) {
          try {
            let summaryMsg = "采集完成，数据已写入本地快照";
            if (fs.existsSync(CAPTCHA_RESULT_FILE)) {
              const resObj = JSON.parse(fs.readFileSync(CAPTCHA_RESULT_FILE, "utf8"));
              if (resObj?.message) summaryMsg = resObj.message;
            }
            const st = fs.existsSync(CAPTCHA_STATE_FILE) ? JSON.parse(fs.readFileSync(CAPTCHA_STATE_FILE, "utf8")) : {};
            st.status = "done";
            st.image = null;
            st.message = summaryMsg;
            fs.writeFileSync(CAPTCHA_STATE_FILE, JSON.stringify(st, null, 2), "utf8");
          } catch {}
        } else {
          try {
            const st = fs.existsSync(CAPTCHA_STATE_FILE) ? JSON.parse(fs.readFileSync(CAPTCHA_STATE_FILE, "utf8")) : {};
            if (st.status !== "error") {
              st.status = "error";
              st.image = null;
              st.message = code === 0 ? "采集结果未能完整写入，请检查本地快照和历史文件" : captchaStderr.trim() || `采集进程异常退出 (code ${code})，请重试`;
              fs.writeFileSync(CAPTCHA_STATE_FILE, JSON.stringify(st, null, 2), "utf8");
            }
          } catch {}
        }
        captchaProc = null;
      });

      return sendJson(res, 200, { ok: true, id: sessionId, platform });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message });
    }
  }

  if (url.pathname === "/api/captcha/state" && req.method === "GET") {
    if (!fs.existsSync(CAPTCHA_STATE_FILE)) {
      return sendJson(res, 200, { status: "idle" });
    }
    try {
      return sendJson(res, 200, JSON.parse(fs.readFileSync(CAPTCHA_STATE_FILE, "utf8")));
    } catch {
      return sendJson(res, 200, { status: "loading" });
    }
  }

  if (url.pathname === "/api/captcha/answer" && req.method === "POST") {
    try {
      const body = await readBody(req);
      if (!body?.id || !body?.code) {
        return sendJson(res, 400, { ok: false, error: "缺少验证码或会话 ID" });
      }
      if (body.id !== captchaProc?.sessionId) return sendJson(res, 409, { ok: false, error: "验证码会话已过期" });
      fs.writeFileSync(CAPTCHA_ANSWER_FILE, JSON.stringify({ id: body.id, code: String(body.code).trim() }), "utf8");
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: "Not Found" });
});

function tick() {
  try {
    schedule.tick(refreshing || Boolean(captchaProc), platforms => triggerRefreshProcess(platforms, true));
  } catch { lastError = "调度运行失败，请检查本地数据目录权限"; }
}
setInterval(tick, 5000);

server.listen(PORT, process.env.SOLAR_BIND_HOST || "0.0.0.0", () => {
  tick();
  console.log(`[solar-bridge] 本地内置采集引擎 v${BRIDGE_VERSION} 已启动: http://127.0.0.1:${PORT}`);
});
