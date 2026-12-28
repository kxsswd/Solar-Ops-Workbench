import { canonicalPlatform } from "./isolarcloud.mjs";
// 运行期状态存储：告警历史（JSONL 追加）+ 功率/发电量时序历史 + WE 计量底码历史（JSONL 追加）+ 文档索引状态
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = process.env.SOLAR_DATA_DIR || __dirname;
const DATA = path.join(WORK_DIR, 'data');
const ALARM_FILE = path.join(DATA, 'alarm-history.jsonl');
const TELEMETRY_FILE = path.join(DATA, 'telemetry-history.json');
const WE_HISTORY_FILE = path.join(DATA, 'we-metering-history.jsonl');
const INDEX_FILE = path.join(DATA, 'index-state.json');
const GOODWE_MIN_CAPACITY_KWP = 195;

let seen = null;

function formatLocalParts(atIso = new Date().toISOString()) {
  const d = new Date(atIso);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n) => String(n).padStart(2, '0');
  const localDate = `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}`;
  const localTime = `${pad(valid.getHours())}:${pad(valid.getMinutes())}:${pad(valid.getSeconds())}`;
  const localDateTime = `${localDate} ${localTime}`;
  return { valid, localDate, localTime, localDateTime, ts: valid.getTime() };
}

function listAlarms(snapshot) {
  const out = [];
  for (const p of (snapshot?.platforms || []).map(canonicalPlatform)) {
    const platName = p.short || p.name || p.id;
    const platAlarmCountBefore = out.length;
    for (const a of (p.alarms || [])) {
      out.push({
        ...a,
        platform: a.platform || platName,
        platformId: p.id,
        station: a.station || a.stationName || a.sid || '',
        title: a.title || a.msg || a.alarmName || a.short || '',
        startTime: a.startTime || a.time || p.lastUpdated || '',
      });
    }
    for (const st of (p.stations || [])) {
      if (p.id === 'goodwe') {
        const cap = Number(st.capacityKwp || 0);
        if (cap > 0 && cap < GOODWE_MIN_CAPACITY_KWP) continue;
      }
      const stAlarms = Array.isArray(st.alarms) ? st.alarms : [];
      for (const a of stAlarms) {
        out.push({
          ...a,
          platform: a.platform || platName,
          platformId: p.id,
          station: a.station || st.name || '',
          title: a.title || a.msg || a.alarmName || '运行告警',
          startTime: a.startTime || a.time || p.lastUpdated || '',
        });
      }
      // 若电站或逆变器异常但平台未提供逐条告警，自动补录一条可读告警，确保历史告警完整
      const badDevs = (st.devices || []).filter((d) => d.status === 'warning' || d.status === 'offline');
      const hasStationAlarm = out.slice(platAlarmCountBefore).some((x) => x.station === st.name);
      if (!hasStationAlarm && (st.status === 'warning' || st.status === 'offline' || badDevs.length > 0)) {
        out.push({
          platform: platName,
          platformId: p.id,
          station: st.name || '',
          device: badDevs.length ? badDevs.slice(0, 3).map((d) => d.name).join('、') : `${platName}监控终端`,
          level: st.status === 'offline' ? 'offline' : 'warning',
          title:
            st.status === 'offline'
              ? '整站通讯离线'
              : badDevs.length
              ? `${badDevs.length} 台逆变器运行异常（${badDevs[0].runStatus || badDevs[0].status}）`
              : `平台报告 ${st.alarmCount || 1} 项运行告警`,
          startTime: p.lastUpdated || snapshot?.meta?.lastRefreshAt || new Date().toISOString(),
        });
      }
    }
  }
  return out;
}

function seenKey(a) {
  return [a.platformId || '', a.station || '', a.device || '', a.title || '', String(a.startTime || '').slice(0, 16), a.level || ''].join('|');
}

function loadSeen() {
  if (seen) return seen;
  seen = new Set();
  try {
    for (const line of fs.readFileSync(ALARM_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { seen.add(JSON.parse(line).key); } catch {}
    }
  } catch {}
  return seen;
}

export function appendAlarms(snapshot, atIso = new Date().toISOString()) {
  const alarms = listAlarms(snapshot);
  if (!alarms.length) return 0;
  loadSeen();
  const lines = [];
  for (const a of alarms) {
    const key = seenKey(a);
    if (!key.replace(/\|/g, '') || seen.has(key)) continue;
    seen.add(key);
    lines.push(JSON.stringify({ key, firstSeenAt: atIso, alarm: a }));
  }
  if (!lines.length) return 0;
  fs.mkdirSync(DATA, { recursive: true });
  fs.appendFileSync(ALARM_FILE, lines.join('\n') + '\n', 'utf8');
  return lines.length;
}

export function readAlarmHistory({ days = 90, limit = 1500 } = {}) {
  const cutoff = Date.now() - days * 86400000;
  const out = [];
  try {
    for (const line of fs.readFileSync(ALARM_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line);
        const t = Date.parse(rec.alarm?.startTime || rec.firstSeenAt || '');
        if (!Number.isFinite(t) || t >= cutoff) out.push(rec);
      } catch {}
    }
  } catch {}
  out.sort((a, b) => String(b.alarm?.startTime || b.firstSeenAt).localeCompare(String(a.alarm?.startTime || a.firstSeenAt)));
  return { total: out.length, records: out.slice(0, limit) };
}

export function readTelemetryHistory(strict = false) {
  try {
    const raw = JSON.parse(fs.readFileSync(TELEMETRY_FILE, 'utf8'));
    if (strict && (!Array.isArray(raw.samples) || !raw.dailyEnergy || typeof raw.dailyEnergy !== "object")) {
      throw new Error("无法识别功率历史格式");
    }
    return {
      samples: Array.isArray(raw.samples) ? raw.samples : [],
      dailyEnergy: raw.dailyEnergy && typeof raw.dailyEnergy === 'object' ? raw.dailyEnergy : {},
    };
  } catch (error) {
    if (strict && error.code !== "ENOENT") throw error;
    return { samples: [], dailyEnergy: {} };
  }
}

export function recordTelemetry(snapshot, atIso = new Date().toISOString()) {
  try {
    const store = readTelemetryHistory(true);
    const inverters = Object.create(null);
    if (!Number.isFinite(Date.parse(atIso))) throw new Error("采样时间无效");
    const { valid, localDate: dayKey, ts } = formatLocalParts(atIso);
    const pad = (n) => String(n).padStart(2, '0');
    const tLabel = `${dayKey} ${pad(valid.getHours())}:${pad(valid.getMinutes())}`;

    let totalKw = 0;
    let totalKwh = 0;
    const stations = {};
    const stationEnergies = {};
    for (const p of (snapshot?.platforms || []).map(canonicalPlatform)) {
      for (const st of p.stations || []) {
        if (!st?.name) continue;
        if (p.id === 'goodwe') {
          const cap = Number(st.capacityKwp || 0);
          if (cap > 0 && cap < GOODWE_MIN_CAPACITY_KWP) continue;
        }
        const key = p.id + "::" + st.name;
        const numeric = value => value != null && String(value).trim() !== "" && Number.isFinite(Number(value));
        if (numeric(st.powerKw) && !st.powerMissing) stations[key] = Number(Number(st.powerKw).toFixed(2));
        if (numeric(st.todayKwh) && !st.energyMissing) stationEnergies[key] = Number(Number(st.todayKwh).toFixed(2));
        if (!st.deviceError) for (const dev of st.devices || []) {
          const id = dev.sn || dev.deviceId || dev.name;
          const kw = dev.powerKw ?? dev.pAc;
          if (id && numeric(kw)) inverters[key + "::" + id] = Number(kw);
        }
      }
    }
    if (Object.keys(stations).length === 0) return store;

    const sum = obj => Number(Object.values(obj).reduce((s, n) => s + n, 0).toFixed(2));
    totalKw = sum(stations);
    totalKwh = sum(stationEnergies);
    const pt = { t: tLabel, ts, totalKw, stations, inverters, partial: Boolean(snapshot.partial) };
    const last = store.samples.at(-1);
    // Coalesce rapid repeats of the same set of stations. Different subsets must not erase one another.
    const sameSet = last && Object.keys(last.stations).length === Object.keys(stations).length &&
      Object.keys(stations).every(k => Object.hasOwn(last.stations, k));
    const existing = store.samples.findIndex(s => s.t === tLabel);
    if (existing >= 0) {
      const previous = store.samples[existing];
      pt.stations = { ...previous.stations, ...stations };
      pt.inverters = { ...previous.inverters, ...inverters };
      pt.totalKw = sum(pt.stations);
      pt.partial = Boolean(previous.partial && pt.partial);
      store.samples[existing] = pt;
    } else if (sameSet && ts >= last.ts && ts - last.ts < 180000 && last.t.startsWith(dayKey)) {
      store.samples[store.samples.length - 1] = pt;
    } else store.samples.push(pt);

    const cutoff = Date.now() - 30 * 86400000;
    store.samples = store.samples
      .filter((s) => !Number.isFinite(s.ts) || s.ts >= cutoff)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
      .slice(-1500);

    const prevDay = store.dailyEnergy[dayKey] || { totalKwh: 0, stations: {} };
    const nextStations = { ...(prevDay.stations || {}) };
    for (const [k, v] of Object.entries(stationEnergies)) {
      nextStations[k] = Math.max(Number(nextStations[k]) || 0, v);
    }
    store.dailyEnergy[dayKey] = {
      totalKwh: Number(Math.max(Number(prevDay.totalKwh) || 0, totalKwh).toFixed(2)),
      stations: nextStations,
    };

    fs.mkdirSync(DATA, { recursive: true });
    const tmp = TELEMETRY_FILE + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store), "utf8");
    fs.renameSync(tmp, TELEMETRY_FILE);
    return store;
  } catch (error) {
    throw new Error("无法安全更新功率历史，保留原文件", { cause: error });
  }
}

export function appendWeMeteringHistory(wePlatform, atIso = new Date().toISOString()) {
  try {
    const stations = Array.isArray(wePlatform?.stations) ? wePlatform.stations : [];
    if (!stations.length) return false;
    const hasAnyValue = stations.some((st) =>
      (st.points || []).some((pt) => Object.values(pt.values || {}).some((v) => v != null && v !== ''))
    );
    if (!hasAnyValue) return false;

    const { localDate, localTime, localDateTime, ts } = formatLocalParts(atIso);
    const id = `we-${ts}-${Math.random().toString(36).slice(2, 7)}`;

    // 防止 30 秒内完全相同的重复落盘
    try {
      if (fs.existsSync(WE_HISTORY_FILE)) {
        const lines = fs.readFileSync(WE_HISTORY_FILE, 'utf8').trim().split('\n').filter(Boolean);
        if (lines.length) {
          const last = JSON.parse(lines[lines.length - 1]);
          if (last && Math.abs((last.ts || 0) - ts) < 30000 && JSON.stringify(last.stations) === JSON.stringify(stations)) {
            return false;
          }
        }
      }
    } catch {}

    const record = {
      id,
      capturedAt: atIso,
      localDate,
      localTime,
      localDateTime,
      ts,
      stations,
    };
    fs.mkdirSync(DATA, { recursive: true });
    fs.appendFileSync(WE_HISTORY_FILE, JSON.stringify(record) + '\n', 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function readWeMeteringHistory({ date = '', days = 180, limit = 1000 } = {}) {
  const cutoff = Date.now() - days * 86400000;
  const out = [];
  try {
    if (fs.existsSync(WE_HISTORY_FILE)) {
      for (const line of fs.readFileSync(WE_HISTORY_FILE, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const rec = JSON.parse(line);
          if (!rec || !Array.isArray(rec.stations)) continue;
          if (date && rec.localDate !== date) continue;
          if (!date && Number.isFinite(rec.ts) && rec.ts < cutoff) continue;
          out.push(rec);
        } catch {}
      }
    }
  } catch {}
  out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const dates = Array.from(new Set(out.map((r) => r.localDate).filter(Boolean))).sort().reverse();
  return { total: out.length, dates, records: out.slice(0, limit) };
}

export function alarmTrend(days = 30) {
  const buckets = new Map();
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    buckets.set(d.toLocaleDateString('sv-SE'), 0);
  }
  for (const rec of readAlarmHistory({ days, limit: 100000 }).records) {
    const t = Date.parse(rec.alarm?.startTime || rec.firstSeenAt || '');
    if (!Number.isFinite(t)) continue;
    const d = new Date(t).toLocaleDateString('sv-SE');
    if (buckets.has(d)) buckets.set(d, buckets.get(d) + 1);
  }
  return [...buckets.entries()].map(([date, count]) => ({ date, count }));
}

export function readIndexState() {
  try { return JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')); } catch { return null; }
}

export function writeIndexState(patch = {}) {
  const state = { status: 'ok', ...readIndexState(), ...patch };
  if (!state.builtAt) state.builtAt = new Date().toISOString();
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(INDEX_FILE, JSON.stringify(state, null, 2), 'utf8');
  return state;
}

export { ALARM_FILE, TELEMETRY_FILE, WE_HISTORY_FILE, INDEX_FILE };
