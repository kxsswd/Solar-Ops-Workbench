// 运行期状态存储：告警历史（JSONL 追加）+ 功率/发电量时序历史 + 文档索引状态
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = process.env.SOLAR_DATA_DIR || __dirname;
const DATA = path.join(WORK_DIR, 'data');
const ALARM_FILE = path.join(DATA, 'alarm-history.jsonl');
const TELEMETRY_FILE = path.join(DATA, 'telemetry-history.json');
const INDEX_FILE = path.join(DATA, 'index-state.json');

let seen = null;

function listAlarms(snapshot) {
  const out = [];
  for (const p of (snapshot?.platforms || [])) {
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

export function readTelemetryHistory() {
  try {
    const raw = JSON.parse(fs.readFileSync(TELEMETRY_FILE, 'utf8'));
    return {
      samples: Array.isArray(raw.samples) ? raw.samples : [],
      dailyEnergy: raw.dailyEnergy && typeof raw.dailyEnergy === 'object' ? raw.dailyEnergy : {},
    };
  } catch {
    return { samples: [], dailyEnergy: {} };
  }
}

export function recordTelemetry(snapshot, atIso = new Date().toISOString()) {
  try {
    const store = readTelemetryHistory();
    const d = new Date(atIso);
    const valid = Number.isNaN(d.getTime()) ? new Date() : d;
    const pad = (n) => String(n).padStart(2, '0');
    const dayKey = `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}`;
    const tLabel = `${dayKey} ${pad(valid.getHours())}:${pad(valid.getMinutes())}`;
    const ts = valid.getTime();

    let totalKw = 0;
    let totalKwh = 0;
    const stations = {};
    const stationEnergies = {};
    for (const p of snapshot?.platforms || []) {
      for (const st of p.stations || []) {
        if (!st?.name) continue;
        const pw = Number((Number(st.powerKw) || 0).toFixed(2));
        const en = Number((Number(st.todayKwh) || 0).toFixed(2));
        totalKw += pw;
        totalKwh += en;
        stations[st.name] = pw;
        stationEnergies[st.name] = en;
      }
    }
    if (Object.keys(stations).length === 0) return store;

    totalKw = Number(totalKw.toFixed(2));
    totalKwh = Number(totalKwh.toFixed(2));

    const lastIdx = store.samples.length - 1;
    const pt = { t: tLabel, ts, totalKw, stations };
    if (lastIdx >= 0 && Math.abs((store.samples[lastIdx].ts || 0) - ts) < 180000) {
      store.samples[lastIdx] = pt;
    } else if (!store.samples.some((s) => s.t === tLabel)) {
      store.samples.push(pt);
    }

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
    fs.writeFileSync(TELEMETRY_FILE, JSON.stringify(store, null, 2), 'utf8');
    return store;
  } catch {
    return null;
  }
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

export { ALARM_FILE, TELEMETRY_FILE, INDEX_FILE };
