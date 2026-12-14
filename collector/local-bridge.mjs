import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { saveLocalCredentials } from "./secure-credentials.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const SNAPSHOT_FILE = path.join(DATA_DIR, "snapshot.json");
const PORT = Number(process.env.PORT || 8787);
const API_TOKEN = process.env.SOLAR_API_TOKEN || "";

fs.mkdirSync(DATA_DIR, { recursive: true });

let refreshing = false;
let lastError = null;
let lastStartedAt = null;
let lastFinishedAt = null;

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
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

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {});
  }
  if (!checkAuth(req)) {
    return sendJson(res, 401, { ok: false, error: "API Token 校验失败" });
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

  if (url.pathname === "/api/health") {
    return sendJson(res, 200, {
      ok: true,
      mode: "bridge-server",
      refreshing,
      lastStartedAt,
      lastFinishedAt,
      lastError,
      hasSnapshot: fs.existsSync(SNAPSHOT_FILE),
    });
  }

  if (url.pathname === "/api/snapshot" && req.method === "GET") {
    if (!fs.existsSync(SNAPSHOT_FILE)) {
      return sendJson(res, 404, { ok: false, error: "尚无本地采集快照，请先触发一次刷新" });
    }
    const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
    return sendJson(res, 200, raw);
  }

  if (url.pathname === "/api/credentials/sync" && req.method === "POST") {
    try {
      const body = await readBody(req);
      if (!body || typeof body.platforms !== "object") {
        return sendJson(res, 400, { ok: false, error: "缺少 platforms 凭据对象" });
      }
      saveLocalCredentials(body.platforms);
      return sendJson(res, 200, { ok: true, message: "凭据已同步至本机采集服务（仅本地保存）" });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  if (url.pathname === "/api/refresh" && req.method === "POST") {
    if (refreshing) {
      return sendJson(res, 202, { ok: true, refreshing: true, message: "采集任务正在运行中" });
    }
    refreshing = true;
    lastStartedAt = new Date().toISOString();
    lastError = null;

    const child = spawn(process.execPath, [path.join(__dirname, "refresh.mjs")], {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d.toString().slice(-1000)));
    child.on("close", (code) => {
      refreshing = false;
      lastFinishedAt = new Date().toISOString();
      if (code !== 0) lastError = stderr || `exit code ${code}`;
    });

    return sendJson(res, 202, { ok: true, refreshing: true, startedAt: lastStartedAt });
  }

  return sendJson(res, 404, { ok: false, error: "Not Found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[solar-bridge] 采集桥接服务已启动: http://127.0.0.1:${PORT}`);
});
