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
const BRIDGE_VERSION = "1.1.0";

fs.mkdirSync(DATA_DIR, { recursive: true });

let refreshing = false;
let lastError = null;
let lastStartedAt = null;
let lastFinishedAt = null;
let recentLogs = [];
let captchaProc = null;
let lastMidnightWeDate = "";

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
  if (!fs.existsSync(CAPTCHA_RESULT_FILE)) return;
  try {
    const resObj = JSON.parse(fs.readFileSync(CAPTCHA_RESULT_FILE, "utf8"));
    if (!resObj?.ok || !resObj.data) return;
    let snap = { meta: {}, platforms: [] };
    if (fs.existsSync(SNAPSHOT_FILE)) {
      try {
        snap = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
      } catch {}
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
    snap.meta.lastRefreshAt = fetchedAt;
    snap.meta.generatedAt = fetchedAt;
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snap, null, 2), "utf8");
    try {
      appendAlarms(snap, snap.meta.lastRefreshAt);
      recordTelemetry(snap, snap.meta.lastRefreshAt);
    } catch {}
  } catch (e) {
    pushLog(`[captcha-merge] ${e.message}`);
  }
}

function triggerRefreshProcess(platforms = null) {
  if (refreshing) return false;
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
  child.on("close", (code) => {
    refreshing = false;
    lastFinishedAt = new Date().toISOString();
    if (code !== 0) lastError = stderr || `exit code ${code}`;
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
    const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
    try {
      raw.alarmHistory = readAlarmHistory({ days: 90, limit: 1200 }).records;
      raw.telemetryHistory = readTelemetryHistory();
      raw.weMeteringHistory = readWeMeteringHistory({ days: 180, limit: 1000 }).records;
    } catch {}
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
    triggerRefreshProcess(platforms);
    return sendJson(res, 202, { ok: true, refreshing: true, startedAt: lastStartedAt });
  }

  if (url.pathname === "/api/captcha/start" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const platform = String(body?.platform || "").trim();
      if (!["zhihui", "greenpower", "we-goodwe"].includes(platform)) {
        return sendJson(res, 400, { ok: false, error: "不支持的验证码平台" });
      }
      if (captchaProc) {
        try { captchaProc.kill(); } catch {}
        captchaProc = null;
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
      let captchaStderr = "";
      captchaProc.stderr.on("data", (d) => {
        captchaStderr += d.toString().slice(-500);
      });
      captchaProc.on("close", (code) => {
        if (code === 0) {
          mergeCaptchaResultIntoSnapshot(platform);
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
              st.message = captchaStderr.trim() || `采集进程异常退出 (code ${code})，请重试`;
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
      fs.writeFileSync(CAPTCHA_ANSWER_FILE, JSON.stringify({ id: body.id, code: String(body.code).trim() }), "utf8");
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: "Not Found" });
});

// 每日 00:00~00:05 自动尝试触发一次静默采集（用于留存当日 0 点 WE 计量底码，当本机或云端在线且会话有效时自动生效）
setInterval(() => {
  try {
    const now = new Date();
    if (now.getHours() === 0 && now.getMinutes() <= 5) {
      const pad = (n) => String(n).padStart(2, "0");
      const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      if (lastMidnightWeDate !== todayStr && !refreshing) {
        lastMidnightWeDate = todayStr;
        pushLog(`[midnight-we] 触发 ${todayStr} 00:00 计量底码定时采集`);
        triggerRefreshProcess(["we-goodwe"]);
      }
    }
  } catch {}
}, 60_000);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[solar-bridge] 本地内置采集引擎 v${BRIDGE_VERSION} 已启动: http://127.0.0.1:${PORT}`);
});
