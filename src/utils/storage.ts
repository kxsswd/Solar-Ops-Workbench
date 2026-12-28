import { stationResolver } from "./telemetry";
import {
  AlarmItem,
  AppSettings,
  HistoricalAlarmRecord,
  LedgerBundle,
  LocalDocFile,
  PlatformCredential,
  PowerSamplePoint,
  TelemetryHistoryStore,
  WeMeteringHistoryEntry,
  WeMeteringStation,
  WorkbenchSnapshot,
} from "../types/solar";

const KEYS = {
  settings: "solar_ops_settings_v2",
  legacySettings: "solar_ops_settings_v1",
  credentials: "solar_ops_local_credentials_v1",
  ledger: "solar_ops_ledger_cache_v1",
  snapshot: "solar_ops_snapshot_cache_v1",
  rawLive: "solar_ops_raw_live_cache_v2",
  localDocs: "solar_ops_windows_local_docs_v1",
  alarmHistory: "solar_ops_alarm_history_v1",
  telemetryHistory: "solar_ops_telemetry_history_v1",
  weMeteringHistory: "solar_ops_we_metering_history_v1",
};

export const DEFAULT_SETTINGS: AppSettings = {
  mode: "local-direct",
  githubOwner: "kxsswd",
  githubRepo: "Solar-Ops-Workbench",
  githubBranch: "data",
  githubProxyPrefix: "",
  githubToken: "",
  encryptPassphrase: "",
  localBridgeUrl: "http://127.0.0.1:18787",
  serverApiUrl: "",
  serverApiToken: "",
  localDocsRoot: "",
  autoRefreshMinutes: 0,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  const serialized = JSON.stringify(value);
  try {
    localStorage.setItem(key, serialized);
    return true;
  } catch (e) {
    // 遇到 5MB localStorage 配额溢出时，优先清理体积最大的冗余缓存，确保历史曲线/告警/底码与账号设置成功写入
    try {
      if (key !== KEYS.rawLive) localStorage.removeItem(KEYS.rawLive);
      if (key !== KEYS.snapshot && key !== KEYS.rawLive) localStorage.removeItem(KEYS.snapshot);
      localStorage.setItem(key, serialized);
      return true;
    } catch (retryErr) {
      console.warn(`[storage] Failed saving ${key}:`, retryErr || e);
      return false;
    }
  }
}

export function localDateTimeLabel(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function localDateKey(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localTimeFullLabel(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function loadSettings(): AppSettings {
  const v2 = readJson<Partial<AppSettings> | null>(KEYS.settings, null);
  if (v2) {
    const merged = { ...DEFAULT_SETTINGS, ...v2 };
    if (merged.localBridgeUrl === "http://127.0.0.1:8787") {
      merged.localBridgeUrl = "http://127.0.0.1:18787";
    }
    return merged;
  }
  const v1 = readJson<Partial<AppSettings>>(KEYS.legacySettings, {});
  return {
    ...DEFAULT_SETTINGS,
    ...v1,
    mode: v1.mode === "custom-server" ? "custom-server" : "local-direct",
  };
}

export function saveSettings(settings: AppSettings): void {
  writeJson(KEYS.settings, settings);
}

/**
 * 9 大光伏平台账号与密码：100% 仅保存在当前设备本地 localStorage，永不上传 GitHub。
 */
export function loadLocalCredentials(): Record<string, PlatformCredential> {
  return readJson<Record<string, PlatformCredential>>(KEYS.credentials, {});
}

export function saveLocalCredentials(creds: Record<string, PlatformCredential>): void {
  writeJson(KEYS.credentials, creds);
}

export function loadCachedLedger(): LedgerBundle | null {
  return readJson<LedgerBundle | null>(KEYS.ledger, null);
}

export function saveCachedLedger(ledger: LedgerBundle): void {
  writeJson(KEYS.ledger, ledger);
}

export function loadCachedSnapshot(): WorkbenchSnapshot | null {
  return readJson<WorkbenchSnapshot | null>(KEYS.snapshot, null);
}

export function saveCachedSnapshot(snapshot: WorkbenchSnapshot): void {
  const { telemetryHistory, alarmHistory, weMeteringHistory, ...current } = snapshot;
  writeJson(KEYS.snapshot, { ...current, stations: current.stations.map(s => ({
    ...s, inverters: (s.inverters || []).map(d => ({ ...d, strings: [] })),
  })) });
}

export function loadCachedRawLive(): any | null {
  return readJson<any | null>(KEYS.rawLive, null);
}

export function saveCachedRawLive(rawLive: any): void {
  if (!rawLive || typeof rawLive !== "object") return;
  // 剔除已独立持久化的历史大字段，避免 localStorage 超过 5MB 配额导致功率曲线/历史告警静默写入失败
  const slim = {
    meta: rawLive.meta,
    wePlatform: rawLive.wePlatform,
    platforms: Array.isArray(rawLive.platforms)
      ? rawLive.platforms.map((p: any) => ({
          ...p,
          stations: Array.isArray(p.stations)
            ? p.stations.map((s: any) => ({
                ...s,
                devices: Array.isArray(s.devices)
                  ? s.devices.map((d: any) => {
                      const { strings: _drop, ...rest } = d || {};
                      return rest;
                    })
                  : [],
              }))
            : [],
        }))
      : [],
  };
  writeJson(KEYS.rawLive, slim);
}

export interface LocalDocsCache {
  rootPath: string;
  scannedAt: string;
  totalFiles: number;
  files: LocalDocFile[];
}

export function loadLocalDocsCache(): LocalDocsCache | null {
  return readJson<LocalDocsCache | null>(KEYS.localDocs, null);
}

export function saveLocalDocsCache(cache: LocalDocsCache): void {
  writeJson(KEYS.localDocs, cache);
}

// ============================================================================
// 告警历史持久化（本地 localStorage + 合并本地采集引擎 JSONL 历史，保留 90 天）
// ============================================================================
export function loadAlarmHistory(): HistoricalAlarmRecord[] {
  const list = readJson<HistoricalAlarmRecord[]>(KEYS.alarmHistory, []);
  return Array.isArray(list) ? list : [];
}

function makeAlarmKey(a: { sid?: string; short?: string; device?: string; msg?: string; level?: string }): string {
  return [
    String(a.sid || a.short || "").trim(),
    String(a.device || "").trim(),
    String(a.msg || "").trim().slice(0, 80),
    String(a.level || "warning"),
  ].join("|");
}

export function mergeAndSaveAlarmHistory(
  currentAlarms: AlarmItem[],
  backendRecords?: any[],
  nowLabel?: string
): HistoricalAlarmRecord[] {
  const stamp = nowLabel || localDateTimeLabel();
  const prev = loadAlarmHistory();
  const map = new Map<string, HistoricalAlarmRecord>();

  // 1. 载入本地既有历史
  for (const rec of prev) {
    if (!rec?.key) continue;
    map.set(rec.key, { ...rec });
  }

  // 2. 合并后端 JSONL 持久化的历史告警
  if (Array.isArray(backendRecords)) {
    for (const raw of backendRecords) {
      const a = raw?.alarm || raw;
      if (!a) continue;
      const msg = String(a.title || a.msg || a.detail || "").trim();
      if (!msg) continue;
      const key = makeAlarmKey({
        sid: a.sid || a.station,
        short: a.short || a.station,
        device: a.device,
        msg,
        level: a.level,
      });
      const rawTime = String(a.startTime || a.time || "");
      const seenAt = [rawTime, raw.firstSeenAt].reduce<string>((time, candidate) => {
        if (time || !candidate || !/^\d{4}-\d{2}-\d{2}/.test(candidate)) return time;
        const parsed = new Date(candidate);
        return Number.isFinite(parsed.getTime()) ? localDateTimeLabel(parsed) : "";
      }, "") || stamp;
      if (!map.has(key)) {
        map.set(key, {
          id: `hist-${map.size + 1}-${Date.now().toString(36)}`,
          key,
          sid: a.sid,
          short: a.short || a.station || "电站",
          platformId: a.platformId,
          platformShort: a.platform,
          device: a.device || "监控设备",
          msg,
          level: a.level === "offline" ? "offline" : a.level === "fault" ? "fault" : "warning",
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
          active: false,
          resolvedAt: seenAt,
        });
      }
    }
  }

  // 3. 标记当前活动告警 vs 已恢复告警
  const currentKeys = new Set<string>();
  for (const a of currentAlarms) {
    const key = makeAlarmKey(a);
    currentKeys.add(key);
    const existing = map.get(key);
    const seenAt = a.time && a.time.length >= 10 ? a.time : stamp;
    if (existing) {
      existing.lastSeenAt = stamp;
      existing.active = true;
      existing.resolvedAt = undefined;
      existing.sid = a.sid || existing.sid;
      existing.short = a.short || existing.short;
      existing.inverterId = a.inverterId || existing.inverterId;
      existing.platformId = a.platformId || existing.platformId;
      existing.platformShort = a.platformShort || existing.platformShort;
    } else {
      map.set(key, {
        id: `hist-${a.id}-${Date.now().toString(36)}`,
        key,
        sid: a.sid,
        short: a.short || a.sid || "电站",
        inverterId: a.inverterId,
        platformId: a.platformId,
        platformShort: a.platformShort,
        device: a.device || "监控设备",
        msg: a.msg,
        level: a.level,
        firstSeenAt: seenAt,
        lastSeenAt: stamp,
        active: true,
      });
    }
  }

  // 之前为 active 但本轮已消失 → 标记为已恢复
  for (const rec of map.values()) {
    if (rec.active && !currentKeys.has(rec.key)) {
      rec.active = false;
      rec.resolvedAt = stamp;
    }
  }

  // 保留近 90 天，最多 1200 条
  const cutoffMs = Date.now() - 90 * 86400 * 1000;
  const result = Array.from(map.values())
    .filter((rec) => {
      const ts = Date.parse(String(rec.lastSeenAt || rec.firstSeenAt).replace(" ", "T"));
      return !Number.isFinite(ts) || ts >= cutoffMs;
    })
    .sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return String(b.lastSeenAt || b.firstSeenAt).localeCompare(String(a.lastSeenAt || a.firstSeenAt));
    })
    .slice(0, 1200);

  writeJson(KEYS.alarmHistory, result.slice(0, 60));
  return result;
}

// ============================================================================
// 功率曲线 & 日/月/年发电量历史持久化
// ============================================================================
const EMPTY_TELEMETRY: TelemetryHistoryStore = {
  samples: [],
  dailyEnergy: {},
  manualMonthlyEnergy: {},
};

export function loadTelemetryHistory(): TelemetryHistoryStore {
  const raw = readJson<Partial<TelemetryHistoryStore>>(KEYS.telemetryHistory, EMPTY_TELEMETRY);
  return {
    samples: Array.isArray(raw.samples) ? raw.samples : [],
    dailyEnergy: raw.dailyEnergy && typeof raw.dailyEnergy === "object" ? raw.dailyEnergy : {},
    manualMonthlyEnergy:
      raw.manualMonthlyEnergy && typeof raw.manualMonthlyEnergy === "object" ? raw.manualMonthlyEnergy : {},
  };
}

export function saveTelemetryHistory(store: TelemetryHistoryStore): void {
  // Disk owns the full series. A failed cache write must never discard manual inputs.
  const compact = {
    manualMonthlyEnergy: store.manualMonthlyEnergy,
    dailyEnergy: Object.fromEntries(Object.entries(store.dailyEnergy).sort(([a], [b]) => a.localeCompare(b)).slice(-14)),
    samples: store.samples.slice(-12).map(({ inverters, ...point }) => point),
  };
  if (!writeJson(KEYS.telemetryHistory, compact)) {
    writeJson(KEYS.telemetryHistory, { ...EMPTY_TELEMETRY, manualMonthlyEnergy: store.manualMonthlyEnergy });
  }
}

export function recordTelemetrySnapshot(
  snapshot: WorkbenchSnapshot,
  backendTelemetry?: Partial<TelemetryHistoryStore> | null
): TelemetryHistoryStore {
  const cache = loadTelemetryHistory();
  const disk = Array.isArray(backendTelemetry?.samples);
  const store: TelemetryHistoryStore = { samples: [], dailyEnergy: {}, manualMonthlyEnergy: cache.manualMonthlyEnergy };
  const resolve = stationResolver(snapshot.stations);
  const aliases = new Map<string, string>();
  const canonicalNames = new Set<string>();
  for (const station of snapshot.stations) for (const p of station.platforms || []) {
    if (p.id !== "isolarcloud") continue;
    canonicalNames.add(p.platName);
    for (const alias of p.aliases || []) {
      if (resolve(p.id + "::" + alias) === station.id) aliases.set(p.id + "::" + alias, p.id + "::" + p.platName);
      if (resolve(alias) === station.id) aliases.set(alias, p.platName);
    }
  }
  for (const name of canonicalNames) {
    aliases.delete(name);
    aliases.delete("isolarcloud::" + name);
  }
  // Project legacy keys in memory. Keep the portal's short name when both values exist.
  const collapse = (values: Record<string, number>, devices = false) => {
    if (!aliases.size || !values) return { values, removed: 0, duplicate: false };
    const out = { ...values };
    let removed = 0;
    let duplicate = false;
    for (const [key,value] of Object.entries(values)) {
      const pos = devices ? key.lastIndexOf("::") : -1;
      const canonical = aliases.get(pos > 0 ? key.slice(0,pos) : key);
      if (!canonical) continue;
      const next = canonical + (pos > 0 ? key.slice(pos) : "");
      if (next === key) continue;
      delete out[key];
      if (Number.isFinite(out[next])) {
        if (Number.isFinite(value)) removed += value;
        duplicate = true;
      } else out[next] = value;
    }
    return { values:out, removed, duplicate };
  };
  const mapStations = (source: Record<string, number>) => {
    const mapped: Record<string, number> = {};
    const scoped: Record<string, number> = {};
    for (const [key, value] of Object.entries(source || {})) {
      const sid = resolve(key);
      if (!sid || !Number.isFinite(value)) continue;
      if (key.includes("::")) scoped[sid] = (scoped[sid] ?? 0) + value;
      else if (mapped[sid] === undefined || key === sid) mapped[sid] = value;
    }
    return { ...mapped, ...scoped };
  };
  for (const [day, rec] of Object.entries(backendTelemetry?.dailyEnergy ?? cache.dailyEnergy)) {
    if (!rec) continue;
    const projected = collapse(rec.stations);
    const stations = mapStations(projected.values);
    const totalKwh = Object.values(stations).reduce((s, n) => s + n, 0);
    store.dailyEnergy[day] = { stations, totalKwh: Math.max((rec.totalKwh || 0) - projected.removed, totalKwh) };
  }
  const byTime = new Map<string, PowerSamplePoint>();
  for (const pt of backendTelemetry?.samples ?? cache.samples) {
    if (!pt?.t || !Number.isFinite(pt.ts)) continue;
    const projected = collapse(pt.stations);
    byTime.set(pt.t, {
      ...pt, stations: mapStations(projected.values),
      totalKw: projected.duplicate ? Number((pt.totalKw - projected.removed).toFixed(3)) : pt.totalKw,
      inverters: pt.inverters ? collapse(pt.inverters,true).values : undefined,
    });
  }
  // Android and imported sources may lack Bridge history. Never timestamp cached data with the view time.
  if (!disk && snapshot.meta.lastRefreshAt) {
    const d = new Date(snapshot.meta.lastRefreshAt);
    const live = snapshot.stations.filter(s => s.status !== "unmonitored" && !s.powerMissing && s.sampledAt &&
      new Date(s.sampledAt).getTime() === d.getTime() && Number.isFinite(s.powerKw));
    if (live.length && Number.isFinite(d.getTime())) {
      const t = localDateTimeLabel(d);
      const stations = Object.fromEntries(live.map(s => [s.id, s.powerKw]));
      const inverters = Object.fromEntries(live.flatMap(s => s.inverters.filter(i => !i.cached && !i.powerMissing).map(i => [i.id, i.powerKw])));
      const totalKw = live.reduce((sum, st) => sum + st.powerKw, 0);
      byTime.set(t, { t, ts: d.getTime(), totalKw, stations, inverters });
      const day = localDateKey(d);
      const daily = store.dailyEnergy[day] || { stations: {}, totalKwh: 0 };
      for (const st of live) if (!st.energyMissing) daily.stations[st.id] = Math.max(daily.stations[st.id] || 0, st.todayKwh);
      daily.totalKwh = Math.max(daily.totalKwh, Object.values(daily.stations).reduce((s, n) => s + n, 0));
      store.dailyEnergy[day] = daily;
    }
  }
  store.samples = [...byTime.values()].sort((a, b) => a.ts - b.ts).slice(-1500);
  saveTelemetryHistory(store);
  return store;
}

export function saveManualMonthlyEnergy(
  monthKey: string,
  totalKwh: number,
  stationId?: string
): TelemetryHistoryStore {
  const store = loadTelemetryHistory();
  const cleanKey = monthKey.trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(cleanKey)) return store;
  const cur = store.manualMonthlyEnergy[cleanKey] || { totalKwh: 0, stations: {} };
  if (stationId && stationId !== "ALL") {
    const stations = { ...(cur.stations || {}), [stationId]: Math.max(0, Number(totalKwh) || 0) };
    const sumStations = Object.values(stations).reduce((a, b) => a + b, 0);
    store.manualMonthlyEnergy[cleanKey] = {
      totalKwh: Math.max(cur.totalKwh || 0, Number(sumStations.toFixed(2))),
      stations,
    };
  } else {
    store.manualMonthlyEnergy[cleanKey] = {
      ...cur,
      totalKwh: Math.max(0, Number(totalKwh) || 0),
    };
  }
  saveTelemetryHistory(store);
  return store;
}

export function clearAllLocalCaches(): void {
  localStorage.removeItem(KEYS.ledger);
  localStorage.removeItem(KEYS.snapshot);
  localStorage.removeItem(KEYS.rawLive);
  localStorage.removeItem(KEYS.localDocs);
}

// ============================================================================
// WE 计量底码历史持久化（后端 JSONL 为主 + 本地缓存兜底，保留每次采集快照）
// ============================================================================
export function loadWeMeteringHistory(): WeMeteringHistoryEntry[] {
  const list = readJson<WeMeteringHistoryEntry[]>(KEYS.weMeteringHistory, []);
  return Array.isArray(list) ? list : [];
}

export function normalizeRawWeStations(rawStations: any[]): Record<string, WeMeteringStation> {
  const out: Record<string, WeMeteringStation> = {};
  for (const ws of rawStations || []) {
    if (!ws?.name) continue;
    const key = /红旗/.test(ws.name) ? "hongqi" : /鼎智/.test(ws.name) ? "dingzhi" : ws.id || ws.name;
    out[key] = {
      name: ws.name,
      points: (ws.points || []).map((pt: any) => {
        const v = pt.values || {};
        return {
          name: pt.name,
          sub: pt.deviceName || pt.sub || "",
          up: Array.isArray(pt.up)
            ? pt.up
            : [v.upTotal, v.upSharp, v.upPeak, v.upFlat, v.upValley].map((x) => (x == null ? "—" : x)),
          down: Array.isArray(pt.down)
            ? pt.down
            : [v.downTotal, v.downSharp, v.downPeak, v.downFlat, v.downValley].map((x) => (x == null ? "—" : x)),
        };
      }),
      missingCount:
        typeof ws.missingCount === "number"
          ? ws.missingCount
          : (ws.points || []).reduce(
              (acc: number, pt: any) => acc + Object.values(pt.values || {}).filter((v) => v == null).length,
              0
            ),
    };
  }
  return out;
}

export function mergeAndSaveWeMeteringHistory(
  currentWe: Record<string, WeMeteringStation>,
  backendRecords?: any[],
  capturedAtIso?: string | null
): WeMeteringHistoryEntry[] {
  const prev = loadWeMeteringHistory();
  const byKey = new Map<string, WeMeteringHistoryEntry>();

  const putEntry = (entry: WeMeteringHistoryEntry) => {
    if (!entry?.localDateTime || !entry.stations || !Object.keys(entry.stations).length) return;
    const dedupKey = entry.localDateTime.slice(0, 16); // 按分钟去重，保留精确秒级记录
    const existing = byKey.get(dedupKey);
    if (!existing || (entry.ts || 0) >= (existing.ts || 0)) {
      byKey.set(dedupKey, entry);
    }
  };

  for (const item of prev) putEntry(item);

  if (Array.isArray(backendRecords)) {
    for (const raw of backendRecords) {
      if (!raw) continue;
      const stations = Array.isArray(raw.stations)
        ? normalizeRawWeStations(raw.stations)
        : raw.stations && typeof raw.stations === "object"
        ? (raw.stations as Record<string, WeMeteringStation>)
        : {};
      if (!Object.keys(stations).length) continue;
      const valid = new Date(raw.capturedAt || raw.ts);
      if (!Number.isFinite(valid.getTime())) continue;
      const localDate = raw.localDate || localDateKey(valid);
      const localTime = raw.localTime || localTimeFullLabel(valid);
      const localDateTime = raw.localDateTime || `${localDate} ${localTime}`;
      putEntry({
        id: raw.id || `we-${valid.getTime()}`,
        capturedAt: raw.capturedAt || valid.toISOString(),
        localDate,
        localTime,
        localDateTime,
        ts: Number(raw.ts) || valid.getTime(),
        stations,
      });
    }
  }

  // 若当前快照含有效底码数值，确保作为最新记录并入历史
  const hasCurrentValues = Object.values(currentWe || {}).some((st) =>
    (st.points || []).some((pt) => [...pt.up, ...pt.down].some((v) => v !== "—" && v !== "" && v != null))
  );
  if (hasCurrentValues && capturedAtIso && Number.isFinite(Date.parse(capturedAtIso))) {
    const valid = new Date(capturedAtIso);
    const localDate = localDateKey(valid);
    const localTime = localTimeFullLabel(valid);
    const localDateTime = `${localDate} ${localTime}`;
    putEntry({
      id: `we-${valid.getTime()}`,
      capturedAt: valid.toISOString(),
      localDate,
      localTime,
      localDateTime,
      ts: valid.getTime(),
      stations: currentWe,
    });
  }

  const sorted = Array.from(byKey.values())
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, 600);

  writeJson(KEYS.weMeteringHistory, sorted.slice(0, 3));
  return sorted;
}
