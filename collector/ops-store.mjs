// 运行期状态存储：告警历史（JSONL 追加）+ 文档索引状态
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(__dirname, 'data');
const ALARM_FILE = path.join(DATA, 'alarm-history.jsonl');
const INDEX_FILE = path.join(DATA, 'index-state.json');

let seen = null;

function listAlarms(snapshot) {
  const out = [];
  for (const p of (snapshot?.platforms || [])) {
    for (const a of (p.alarms || [])) {
      out.push({
        ...a,
        platform: a.platform || p.short || p.name || p.id,
        platformId: p.id,
        station: a.station || a.stationName || a.sid || '',
        title: a.title || a.msg || a.alarmName || a.short || '',
        startTime: a.startTime || a.time || '',
      });
    }
  }
  return out;
}

function seenKey(a) {
  return [a.platformId || '', a.station || '', a.device || '', a.title || '', a.startTime || '', a.level || ''].join('|');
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

export function readAlarmHistory({ days = 90, limit = 5000 } = {}) {
  const cutoff = Date.now() - days * 86400000;
  const out = [];
  try {
    for (const line of fs.readFileSync(ALARM_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line);
        const t = Date.parse(rec.alarm?.startTime || rec.firstSeenAt || '');
        if (Number.isFinite(t) && t >= cutoff) out.push(rec);
      } catch {}
    }
  } catch {}
  out.sort((a, b) => String(b.alarm?.startTime || b.firstSeenAt).localeCompare(String(a.alarm?.startTime || a.firstSeenAt)));
  return { total: out.length, records: out.slice(0, limit) };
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

export { ALARM_FILE, INDEX_FILE };
