import { canonicalPlatform, uniquePlant } from "../../collector/isolarcloud.mjs";
import { stationResolver } from "../utils/telemetry";
import { DEFAULT_DOCS_META } from "../data/defaultDocsMeta";
import { PV_PLATFORMS } from "../data/platforms";
import {
  AlarmItem,
  AppSettings,
  InverterDevice,
  LedgerBundle,
  PlatformCredential,
  PlatformSummary,
  RuntimePlatform,
  StationRow,
  StationStatus,
  WeMeteringStation,
  WorkbenchSnapshot,
} from "../types/solar";
import {
  loadCachedLedger,
  loadCachedRawLive,
  loadCachedSnapshot,
  localDateKey,
  mergeAndSaveAlarmHistory,
  mergeAndSaveWeMeteringHistory,
  normalizeRawWeStations,
  recordTelemetrySnapshot,
  saveCachedRawLive,
  saveCachedSnapshot,
} from "../utils/storage";

const GOODWE_MIN_CAPACITY_KWP = 195;

export interface BridgeHealthInfo {
  ok: boolean;
  refreshing: boolean;
  snapshotRevision?: number;
  schedule?: { minutes: number; nextAt: number | null; lastAt: number | null; lastError: string | null };
  lastStartedAt?: string | null;
  lastFinishedAt?: string | null;
  lastError?: string | null;
  hasSnapshot?: boolean;
  browserDetected?: string;
  lanUrls?: string[];
  logs?: string[];
}

function norm(s: string): string {
  return String(s || "")
    .replace(/\s+/g, "")
    .replace(/[（）()\[\]【】\-_.·]/g, "")
    .replace(/\d+(?:\.\d+)?\s*(?:mwp|kwp|mw|kw)/gi, "")
    .replace(/自发自用余电上网|自发自用|余电上网|全额上网|分布式光伏发电项目|分布式光伏电站|分布式光伏|光伏发电项目|光伏电站|光伏项目|发电项目|项目|场站|电站|有限责任公司|股份有限公司|有限公司|公司/g, "")
    .toLowerCase();
}

function isGarbageStationName(name?: string): boolean {
  const clean = String(name || "").replace(/\s+/g, "");
  if (!clean) return true;
  if (/^日一二三四五六$/.test(clean)) return true;
  if (/^\d{5,}$/.test(clean)) return true;
  return false;
}

function mapRawDevices(lp: any, ls: any, sid: string, stationShort: string, startIdx = 0): InverterDevice[] {
  const pdef = PV_PLATFORMS.find((p) => p.id === lp.id);
  const out: InverterDevice[] = [];
  for (const d of ls.devices || []) {
    const rawPow = Number(d.powerKw ?? d.pAc ?? 0) || 0;
    const rawRun = String(d.runStatus || d.statusText || "").trim();
    const powerMissing = (d.powerKw ?? d.pAc) == null || String(d.powerKw ?? d.pAc).trim() === "" || !Number.isFinite(Number(d.powerKw ?? d.pAc));
    const dStatus = normalizeDeviceStatus(d.status, rawRun, rawPow, powerMissing);
    const safeId = [lp.id, ls.name, d.sn || d.deviceId || d.name || startIdx + out.length].join("::");
    out.push({
      id: safeId,
      sid,
      stationShort,
      name: d.name || "逆变器",
      sn: d.sn || "",
      model: d.model || "—",
      platformId: lp.id,
      platformShort: pdef?.short || lp.short || lp.id,
      platformColor: pdef?.color || "#64748b",
      platformUrl: pdef?.url || "#",
      status: dStatus,
      runStatus:
        rawRun ||
        (dStatus === "offline"
          ? "离线（通讯中断）"
          : dStatus === "warning"
          ? "告警（存在故障/异常）"
          : dStatus === "standby"
          ? "待机（在线无出力）"
          : dStatus === "unknown" ? "功率未读到" : "正常运行（并网发电）"),
      powerKw: rawPow,
      powerMissing,
      energyMissing: (d.todayKwh ?? d.proToday) == null,
      cached: !!ls.deviceError || lp.fetchStatus !== "live",
      todayKwh: Number(d.todayKwh ?? d.proToday ?? 0) || 0,
      totalMissing: (d.totalKwh ?? d.proTotal) == null,
      totalMwh: Number(((Number(d.totalKwh ?? d.proTotal ?? 0) || 0) / 1000).toFixed(2)),
      tempC: d.tempC ?? d.temp ?? null,
      lastSeen: String(d.updatedAt || ls.lastUpdate || "").replace("T", " ").slice(0, 16),
      alarmCount: dStatus === "warning" ? Math.max(1, Number(d.alarmCount) || 0) : 0,
      strings: Array.isArray(d.strings) ? d.strings : [],
      stringsSource: Array.isArray(d.strings) && d.strings.length ? "platform" : "platform-not-provided",
    });
  }
  return out;
}

function normalizeDeviceStatus(
  rawStatus?: string,
  rawRunText?: string,
  powerKw = 0,
  missing = false
): InverterDevice["status"] {
  const combined = `${rawStatus || ""} ${rawRunText || ""}`.toLowerCase();
  if (/offline|离线|断连|通讯中断|未连接|掉线/.test(combined)) return "offline";
  if (/warning|alarm|fault|故障|告警|报警|异常|保护停机/.test(combined)) return "warning";
  if (!missing && powerKw > 0) return "normal";
  if (/standby|待机|休眠|停机|夜间|无功率|无出力|等待/.test(combined)) return "standby";
  // 在线且无告警，但当前无发电出力 → 明确归为「待机」
  if (missing) return /并网|正常|normal/.test(combined) ? "normal" : "unknown";
  if (powerKw <= 0) return "standby";
  return "normal";
}

function fmtHM(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function matchSolarLedger(list: any[], keys: string[]) {
  const candidates = keys.map(norm).filter(s=>s.length>=2);
  for (const key of candidates) {
    const found = list.filter(s=>[s.name,...(s.aliases || [])].some(n=>norm(n)===key));
    if (found.length) return found.length === 1 ? found[0] : null;
  }
  const related = list.filter(s=>candidates.some(k=>{
    const n=norm(s.name);
    return n.length >= 3 && k.length>=3 && (k.includes(n) || n.includes(k));
  }));
  return related.length === 1 ? related[0] : null;
}

export function mergeRawSnapshotWithLedger(
  rawLive: any,
  ledger: LedgerBundle | null,
  sourceLabel: string
): WorkbenchSnapshot {
  const livePlatforms: any[] = (Array.isArray(rawLive?.platforms) ? rawLive.platforms : []).map((p: any) => {
    if (p?.id === "isolarcloud") return canonicalPlatform(p);
    if (p?.id !== "goodwe") return p;
    const keptStations = (p.stations || []).filter((s: any) => {
      const cap = Number(s?.capacityKwp ?? 0);
      return !Number.isFinite(cap) || cap <= 0 || cap >= GOODWE_MIN_CAPACITY_KWP;
    });
    const keptNames = new Set(keptStations.map((s: any) => String(s?.name || "")));
    const keptAlarms = (p.alarms || []).filter(
      (a: any) => !a?.station || a.station === "平台汇总" || keptNames.has(String(a.station))
    );
    return { ...p, stations: keptStations, alarms: keptAlarms };
  });
  const liveMap = new Map<string, any>(livePlatforms.map((p) => [p.id, p]));
  const baseStations: StationRow[] = (ledger?.stations || []).map((s) => ({
    ...s,
    inverters: [],
    alarms: [],
    offlineDevices: 0,
    totalDevices: 0,
  }));

  const used = new Set<string>();
  const stationRows: StationRow[] = [];

  for (const st of baseStations) {
    const matched: Array<{ lp: any; ls: any }> = [];
    const stShortNorm = norm(st.short);
    const stFullNorm = norm(st.full);
    const stShortRaw = String(st.short || "").replace(/\s+/g, "").toLowerCase();

    // 第一轮：按台账「06 监控接入」显式配置的平台与站名匹配
    for (const pm of st.platforms || []) {
      const lp = liveMap.get(pm.id);
      if (!lp) continue;
      const target = norm(pm.platName);
      const list: any[] = (lp.stations || []).filter((x: any) => !isGarbageStationName(x.name));
      let ls = lp.id === "isolarcloud" ? matchSolarLedger(list,[pm.platName,st.short,st.full]) : list.find((x) => norm(x.name) === target);
      if (!ls && lp.id !== "isolarcloud") ls = list.find((x) => target && target.length >= 2 && (norm(x.name).includes(target) || target.includes(norm(x.name))));
      if (!ls && lp.id !== "isolarcloud" && stShortNorm.length >= 2) ls = list.find((x) => norm(x.name).includes(stShortNorm));
      if (ls && !used.has(`${lp.id}::${ls.name}`)) {
        used.add(`${lp.id}::${ls.name}`);
        matched.push({ lp, ls });
      }
    }

    // 第二轮兜底：若台账未写死监控站名或平台标识不一致，自动按电站简称/全称跨平台智能关联
    if (!matched.length && (stShortNorm.length >= 2 || stFullNorm.length >= 3)) {
      for (const lp of livePlatforms) {
        const list: any[] = (lp.stations || []).filter((x: any) => !isGarbageStationName(x.name));
        const ls = lp.id === "isolarcloud" ? matchSolarLedger(list,[st.short,st.full]) : list.find((x) => {
          if (used.has(`${lp.id}::${x.name}`)) return false;
          const xNorm = norm(x.name);
          const xRaw = String(x.name || "").replace(/\s+/g, "").toLowerCase();
          if (!xNorm) return false;
          if (stShortNorm.length >= 2 && (xNorm.includes(stShortNorm) || stShortNorm.includes(xNorm))) return true;
          if (stShortRaw.length >= 2 && xRaw.includes(stShortRaw)) return true;
          if (stFullNorm.length >= 3 && (xNorm.includes(stFullNorm) || stFullNorm.includes(xNorm))) return true;
          return false;
        });
        if (ls && !used.has(lp.id + "::" + ls.name)) {
          used.add(`${lp.id}::${ls.name}`);
          matched.push({ lp, ls });
        }
      }
    }

    const devices: InverterDevice[] = [];
    const alarms: AlarmItem[] = [];
    let powerKw = 0;
    let todayKwh = 0;
    let alarmCount = 0;
    let platCapKwp = 0;

    for (const { lp, ls } of matched) {
      powerKw += Number(ls.powerKw) || 0;
      todayKwh += Number(ls.todayKwh) || 0;
      alarmCount += Number(ls.alarmCount) || 0;
      platCapKwp += Number(ls.capacityKwp) || 0;

      const mappedDevs = mapRawDevices(lp, ls, st.id, st.short, devices.length);
      devices.push(...mappedDevs);

      // 合并电站级告警 + 平台级告警（华为/阳光云/固德威/禾望等常把告警挂在 lp.alarms 下）
      const lsNorm = norm(ls.name);
      const stNorm = norm(st.short);
      const platMatchedAlarms = (lp.alarms || []).filter((a: any) => {
        if (lp.id === "isolarcloud") return uniquePlant(lp.stations, a.station) === ls;
        const aStation = norm(a.station || "");
        if (!aStation) return false;
        return aStation === lsNorm || aStation.includes(lsNorm) || lsNorm.includes(aStation) || (stNorm.length >= 2 && aStation.includes(stNorm));
      });
      const combinedAlarms = [...(ls.alarms || []), ...platMatchedAlarms];
      const seenAlarmKey = new Set<string>();

      for (const a of combinedAlarms) {
        const devName = a.device || "";
        const msgText = a.detail && a.title && !String(a.detail).includes(String(a.title))
          ? `${a.title}（${a.detail}）`
          : (a.title || a.msg || a.detail || "运行告警");
        const dedupeKey = `${devName}|${msgText}|${a.time || ""}`;
        if (seenAlarmKey.has(dedupeKey)) continue;
        seenAlarmKey.add(dedupeKey);
        const hit = devices.find((d) => devName && (devName.includes(d.name) || d.name.includes(devName) || (d.sn && devName.includes(d.sn))));
        if (hit) hit.alarmCount += 1;
        alarms.push({
          id: `${st.id}-a-${alarms.length + 1}`,
          sid: st.id,
          short: st.short,
          inverterId: hit?.id,
          platformId: lp.id,
          platformShort: lp.short || lp.id,
          time: String(a.time || fmtHM(lp.lastUpdated) || "当前").replace("T", " ").slice(0, 16),
          device: devName || `${lp.short || lp.id} 监测终端`,
          msg: msgText,
          level: a.level === "offline" ? "offline" : a.level === "warning" || a.level === "alarm" ? "warning" : "fault",
          state: a.status || "待处理",
        });
      }
    }

    const off = devices.filter((d) => d.status === "offline").length;
    const warn = devices.filter((d) => d.status === "warning").length;
    const standby = devices.filter((d) => d.status === "standby").length;

    // 若设备离线/告警或平台标记告警但未展开逐条告警文本，则自动补充可读告警明细，避免右侧「当前与近期告警」显示 0 条
    if (alarms.length === 0 && matched.length > 0) {
      if (off > 0) {
        const offNames = devices.filter((d) => d.status === "offline").slice(0, 3).map((d) => d.name).join("、");
        alarms.push({
          id: `${st.id}-a-off`,
          sid: st.id,
          short: st.short,
          inverterId: devices.find((d) => d.status === "offline")?.id,
          time: fmtHM(matched[0].lp.lastUpdated),
          device: offNames || "逆变器",
          msg: `检测到 ${off} 台逆变器处于离线/通讯中断状态`,
          level: "offline",
          state: "待排查",
        });
      }
      if (warn > 0) {
        const warnDev = devices.find((d) => d.status === "warning");
        alarms.push({
          id: `${st.id}-a-warn`,
          sid: st.id,
          short: st.short,
          inverterId: warnDev?.id,
          time: fmtHM(matched[0].lp.lastUpdated),
          device: warnDev?.name || "逆变器",
          msg: `检测到 ${warn} 台逆变器上报运行告警（${warnDev?.runStatus || "告警"}）`,
          level: "warning",
          state: "待处理",
        });
      } else if (alarmCount > 0 || matched.some((m) => m.ls.status === "warning")) {
        alarms.push({
          id: `${st.id}-a-plat`,
          sid: st.id,
          short: st.short,
          time: fmtHM(matched[0].lp.lastUpdated),
          device: matched.map((m) => m.lp.short || m.lp.id).join("/"),
          msg: `监控平台报告 ${alarmCount > 0 ? `${alarmCount} 项` : ""}运行告警（平台未展开逐条故障码）`,
          level: "warning",
          state: "待核查",
        });
      } else if (matched.every((m) => m.ls.status === "offline")) {
        alarms.push({
          id: `${st.id}-a-st-off`,
          sid: st.id,
          short: st.short,
          time: fmtHM(matched[0].lp.lastUpdated),
          device: matched.map((m) => m.lp.short || m.lp.id).join("/"),
          msg: "整站通讯离线，请检查采集器网络或供电",
          level: "offline",
          state: "待排查",
        });
      }
    }

    let status: StationStatus = "unmonitored";
    if (matched.length) {
      if ((devices.length > 0 && off === devices.length) || matched.every((m) => m.ls.status === "offline")) {
        status = "offline";
      } else if (off > 0 || warn > 0 || alarmCount > 0 || alarms.length > 0 || matched.some((m) => m.ls.status === "warning" || m.ls.status === "offline")) {
        status = "warning";
      } else if (powerKw <= 0 && matched.some(m => m.ls.powerKw == null || m.ls.powerMissing)) {
        status = "unknown";
      } else if (
        (powerKw <= 0 && devices.length > 0 && standby === devices.length) ||
        (powerKw <= 0 && devices.every((d) => d.powerKw <= 0))
      ) {
        status = "standby";
      } else {
        status = "normal";
      }
    }

    if ((status === "warning" || status === "offline") && alarms.length === 0) {
      const firstPlat = matched[0]?.lp;
      const badDev = devices.find((d) => d.status === "warning" || d.status === "offline");
      alarms.push({
        id: `${st.id}-a-auto`,
        sid: st.id,
        short: st.short,
        inverterId: badDev?.id,
        platformId: firstPlat?.id,
        platformShort: firstPlat?.short || firstPlat?.id,
        time: fmtHM(firstPlat?.lastUpdated || rawLive?.meta?.lastRefreshAt),
        device: badDev?.name || firstPlat?.short || "监控终端",
        msg:
          status === "offline"
            ? `整站通讯离线（离线逆变器 ${off}/${devices.length || 1} 台）`
            : badDev
            ? `逆变器 ${badDev.name} 状态异常（${badDev.runStatus}），共 ${warn} 台告警 / ${off} 台离线`
            : `监控平台报告 ${alarmCount || 1} 项运行告警，请核查逆变器与并网状态`,
        level: status === "offline" ? "offline" : "warning",
        state: "待处理",
      });
    }

    stationRows.push({
      ...st,
      sampledAt: matched.length && matched.every(m => m.lp.fetchStatus === "live") ? matched[0].lp.lastUpdated || rawLive.meta?.lastRefreshAt : undefined,
      powerMissing: !matched.length || matched.some(m => m.ls.powerMissing || m.ls.powerKw == null),
      energyMissing: !matched.length || matched.some(m => m.ls.energyMissing || m.ls.todayKwh == null),
      deviceNotice: matched.map(({ls}) => ls.deviceError || ls.deviceNote).filter(Boolean).join(" · "),
      status,
      powerKw,
      todayKwh,
      alarmCount: alarmCount || alarms.length,
      platCapKwp: platCapKwp || st.capMwp * 1000,
      inverters: devices,
      offlineDevices: off,
      totalDevices: devices.length,
      alarms,
      platforms: matched.length
        ? matched.map(({ lp, ls }) => {
            const pdef = PV_PLATFORMS.find((p) => p.id === lp.id);
            return {
              id: lp.id,
              short: pdef?.short || lp.short || lp.id,
              color: pdef?.color || "#64748b",
              platName: ls.name,
              aliases: ls.aliases,
              status: ls.status === "offline" ? "offline" : ls.status === "warning" || (ls.alarmCount || 0) > 0 ? "warning" : "normal",
              alarms: Number(ls.alarmCount) || 0,
              mode: lp.fetchStatus === "live" ? "live" : "cache",
              updated: fmtHM(lp.lastUpdated),
            };
          })
        : st.platforms,
    });
  }

  let extIdx = 0;
  for (const lp of livePlatforms) {
    const pdef = PV_PLATFORMS.find((p) => p.id === lp.id);
    for (const ls of lp.stations || []) {
      if (isGarbageStationName(ls.name)) continue;
      if (used.has(`${lp.id}::${ls.name}`)) continue;
      extIdx += 1;
      const id = `EXT-${lp.id}-${extIdx}`;
      const extDevices = mapRawDevices(lp, ls, id, ls.name, 0);
      const extOff = extDevices.filter((d) => d.status === "offline").length;
      const extWarn = extDevices.filter((d) => d.status === "warning").length;
      const extStandby = extDevices.filter((d) => d.status === "standby").length;
      const extPower = Number(ls.powerKw) || 0;
      let extAlarmCount = Number(ls.alarmCount) || 0;

      // 合并电站级 + 平台级告警（与台账电站逻辑保持一致，避免告警明细为空）
      const lsNorm = norm(ls.name);
      const platMatchedAlarms = (lp.alarms || []).filter((a: any) => {
        if (lp.id === "isolarcloud") return uniquePlant(lp.stations, a.station) === ls;
        const aStation = norm(a.station || "");
        if (!aStation) return false;
        return aStation === lsNorm || aStation.includes(lsNorm) || lsNorm.includes(aStation);
      });
      const extAlarms: AlarmItem[] = [];
      const seenKey = new Set<string>();
      for (const a of [...(ls.alarms || []), ...platMatchedAlarms]) {
        const devName = a.device || "";
        const msgText =
          a.detail && a.title && !String(a.detail).includes(String(a.title))
            ? `${a.title}（${a.detail}）`
            : a.title || a.msg || a.detail || "运行告警";
        const dk = `${devName}|${msgText}|${a.time || ""}`;
        if (seenKey.has(dk)) continue;
        seenKey.add(dk);
        const hit = extDevices.find(
          (d) => devName && (devName.includes(d.name) || d.name.includes(devName) || (d.sn && devName.includes(d.sn)))
        );
        if (hit) hit.alarmCount += 1;
        extAlarms.push({
          id: `${id}-a-${extAlarms.length + 1}`,
          sid: id,
          short: ls.name,
          inverterId: hit?.id,
          platformId: lp.id,
          platformShort: pdef?.short || lp.id,
          time: String(a.time || fmtHM(lp.lastUpdated) || "当前").replace("T", " ").slice(0, 16),
          device: devName || `${pdef?.short || lp.id} 监测终端`,
          msg: msgText,
          level: a.level === "offline" ? "offline" : a.level === "warning" || a.level === "alarm" ? "warning" : "fault",
          state: a.status || "待处理",
        });
      }

      if (extAlarms.length === 0) {
        if (extOff > 0) {
          const offNames = extDevices.filter((d) => d.status === "offline").slice(0, 3).map((d) => d.name).join("、");
          extAlarms.push({
            id: `${id}-a-off`,
            sid: id,
            short: ls.name,
            inverterId: extDevices.find((d) => d.status === "offline")?.id,
            time: fmtHM(lp.lastUpdated),
            device: offNames || "逆变器",
            msg: `检测到 ${extOff} 台逆变器处于离线/通讯中断状态`,
            level: "offline",
            state: "待排查",
          });
        }
        if (extWarn > 0) {
          const warnDev = extDevices.find((d) => d.status === "warning");
          extAlarms.push({
            id: `${id}-a-warn`,
            sid: id,
            short: ls.name,
            inverterId: warnDev?.id,
            time: fmtHM(lp.lastUpdated),
            device: warnDev?.name || "逆变器",
            msg: `检测到 ${extWarn} 台逆变器上报运行告警（${warnDev?.runStatus || "告警"}）`,
            level: "warning",
            state: "待处理",
          });
        } else if (extAlarmCount > 0 || ls.status === "warning") {
          extAlarms.push({
            id: `${id}-a-plat`,
            sid: id,
            short: ls.name,
            time: fmtHM(lp.lastUpdated),
            device: pdef?.short || lp.id,
            msg: `监控平台报告 ${extAlarmCount > 0 ? `${extAlarmCount} 项` : ""}运行告警（平台未展开逐条故障码）`,
            level: "warning",
            state: "待核查",
          });
        } else if (ls.status === "offline") {
          extAlarms.push({
            id: `${id}-a-st-off`,
            sid: id,
            short: ls.name,
            time: fmtHM(lp.lastUpdated),
            device: pdef?.short || lp.id,
            msg: "整站通讯离线，请检查采集器网络或供电",
            level: "offline",
            state: "待排查",
          });
        }
      }

      let extStatus: StationStatus = "normal";
      if ((extDevices.length > 0 && extOff === extDevices.length) || ls.status === "offline") {
        extStatus = "offline";
      } else if (extOff > 0 || extWarn > 0 || extAlarmCount > 0 || extAlarms.length > 0 || ls.status === "warning") {
        extStatus = "warning";
      } else if (ls.powerKw == null || ls.powerMissing) {
        extStatus = "unknown";
      } else if ((extPower <= 0 && extDevices.length > 0 && extStandby === extDevices.length) || (extPower <= 0 && extDevices.every((d) => d.powerKw <= 0))) {
        extStatus = "standby";
      }
      if (extAlarmCount === 0 && extAlarms.length > 0) {
        extAlarmCount = extAlarms.length;
      }

      if ((extStatus === "warning" || extStatus === "offline") && extAlarms.length === 0) {
        const badDev = extDevices.find((d) => d.status === "warning" || d.status === "offline");
        extAlarms.push({
          id: `${id}-a-auto`,
          sid: id,
          short: ls.name,
          inverterId: badDev?.id,
          platformId: lp.id,
          platformShort: pdef?.short || lp.id,
          time: fmtHM(lp.lastUpdated || rawLive?.meta?.lastRefreshAt),
          device: badDev?.name || pdef?.short || lp.id,
          msg:
            extStatus === "offline"
              ? `整站通讯离线（离线逆变器 ${extOff}/${extDevices.length || 1} 台）`
              : badDev
              ? `逆变器 ${badDev.name} 状态异常（${badDev.runStatus}），共 ${extWarn} 台告警 / ${extOff} 台离线`
              : `监控平台报告 ${extAlarmCount || 1} 项运行告警，请核查逆变器与并网状态`,
          level: extStatus === "offline" ? "offline" : "warning",
          state: "待处理",
        });
      }

      stationRows.push({
        id,
        short: ls.name,
        full: ls.name,
        projectCompany: "",
        owner: "",
        capMwp: Number(((Number(ls.capacityKwp) || 0) / 1000).toFixed(3)),
        prov: "",
        city: "",
        district: "",
        address: "",
        grid: "",
        volt: "",
        mode: "",
        roof: "",
        modules: "",
        invertersText: "",
        transformer: "",
        cable: "",
        ops: "",
        phone: "",
        note: "监控平台已直采实时数据，可导入电站 Excel 台账自动关联完整信息",
        monitorText: pdef?.short || lp.id,
        docs: {},
        equipment: [],
        contracts: [],
        platforms: [
          {
            id: lp.id,
            short: pdef?.short || lp.id,
            color: pdef?.color || "#64748b",
            platName: ls.name,
            aliases: ls.aliases,
            status: extStatus === "offline" ? "offline" : extStatus === "warning" ? "warning" : "normal",
            alarms: extAlarmCount,
            mode: lp.fetchStatus === "live" ? "live" : "cache",
            updated: fmtHM(lp.lastUpdated),
          },
        ],
        status: extStatus,
        sampledAt: lp.fetchStatus === "live" ? lp.lastUpdated || rawLive.meta?.lastRefreshAt : undefined,
        powerMissing: ls.powerMissing || ls.powerKw == null,
        energyMissing: ls.energyMissing || ls.todayKwh == null,
        deviceNotice: ls.deviceError || ls.deviceNote,
        powerKw: extPower,
        todayKwh: Number(ls.todayKwh) || 0,
        alarmCount: extAlarmCount,
        platCapKwp: Number(ls.capacityKwp) || 0,
        inverters: extDevices,
        offlineDevices: extOff,
        totalDevices: extDevices.length,
        alarms: extAlarms,
        unmapped: true,
      });
    }
  }

  const statusWeight: Record<StationStatus, number> = {
    warning: 0,
    offline: 1,
    standby: 2,
    normal: 3,
    unknown: 4,
    unmonitored: 5,
  };
  stationRows.sort((a, b) => statusWeight[a.status] - statusWeight[b.status] || b.alarmCount - a.alarmCount || a.id.localeCompare(b.id));

  const platformSummaries: PlatformSummary[] = PV_PLATFORMS.filter((p) => p.id !== "we-goodwe").map((pdef) => {
    const lp = liveMap.get(pdef.id);
    const sts: any[] = (lp?.stations || []).filter((s: any) => !isGarbageStationName(s.name));
    return {
      id: pdef.id,
      short: pdef.short,
      name: pdef.name,
      color: pdef.color,
      url: pdef.url,
      mode: lp ? (lp.fetchStatus === "live" ? "live" : "cache") : "unconfigured",
      updated: fmtHM(lp?.lastUpdated || rawLive?.meta?.lastRefreshAt),
      stations: sts.length,
      devices: sts.reduce((acc, s) => acc + (s.devices?.length || 0), 0),
      capKwp: sts.reduce((acc, s) => acc + (Number(s.capacityKwp) || 0), 0),
      powerMissingCount: sts.filter(s => s.powerMissing || s.powerKw == null).length,
      energyMissingCount: sts.filter(s => s.energyMissing || s.todayKwh == null).length,
      powerKw: sts.reduce((acc, s) => acc + (s.powerMissing ? 0 : Number(s.powerKw) || 0), 0),
      todayKwh: sts.reduce((acc, s) => acc + (s.energyMissing ? 0 : Number(s.todayKwh) || 0), 0),
      alarms: sts.reduce((acc, s) => acc + (Number(s.alarmCount) || 0), 0),
      needsCaptcha: pdef.needsCaptcha,
    };
  });

  const stationAlarms: AlarmItem[] = stationRows.flatMap((s) => s.alarms);
  const platformGlobalAlarms: AlarmItem[] = [];
  const seenGlobal = new Set<string>(stationAlarms.map((a) => `${a.platformId || ""}|${a.device}|${a.msg}`));
  for (const lp of livePlatforms) {
    const pdef = PV_PLATFORMS.find((p) => p.id === lp.id);
    for (const a of lp.alarms || []) {
      const aSt = String(a.station || "").trim();
      if (aSt && aSt !== "平台汇总" && aSt !== "全部电站") continue;
      const msgText =
        a.detail && a.title && !String(a.detail).includes(String(a.title))
          ? `${a.title}（${a.detail}）`
          : a.title || a.msg || a.detail || "平台运行告警";
      const devName = a.device || `${pdef?.short || lp.short || lp.id} 监测平台`;
      const dk = `${lp.id}|${devName}|${msgText}`;
      if (seenGlobal.has(dk)) continue;
      seenGlobal.add(dk);
      platformGlobalAlarms.push({
        id: `plat-${lp.id}-a-${platformGlobalAlarms.length + 1}`,
        sid: "",
        short: `${pdef?.short || lp.short || lp.id}（平台汇总）`,
        platformId: lp.id,
        platformShort: pdef?.short || lp.short || lp.id,
        time: String(a.time || fmtHM(lp.lastUpdated) || "当前").replace("T", " ").slice(0, 16),
        device: devName,
        msg: msgText,
        level: a.level === "offline" ? "offline" : a.level === "warning" || a.level === "alarm" ? "warning" : "fault",
        state: a.status || "待确认",
      });
    }
  }
  const historyAlarms: AlarmItem[] = [...stationAlarms, ...platformGlobalAlarms].sort((a, b) =>
    String(b.time).localeCompare(String(a.time))
  );

  const weMetering: Record<string, WeMeteringStation> = normalizeRawWeStations(rawLive?.wePlatform?.stations || []);
  const weCapturedAt =
    rawLive?.wePlatform?.lastUpdated || null;
  const weMeteringHistory = mergeAndSaveWeMeteringHistory(
    weMetering,
    rawLive?.weMeteringHistory,
    weCapturedAt
  );

  const resolve = stationResolver(stationRows);
  const backendAlarms = rawLive?.alarmHistory?.map((record: any) => {
    const a = record.alarm || record;
    const sid = a.sid || resolve(a.platformId + "::" + a.station) || resolve(a.station || "");
    return { ...record, alarm: { ...a, sid } };
  });
  const alarmHistory = mergeAndSaveAlarmHistory(historyAlarms, backendAlarms);

  const builtSnapshot: WorkbenchSnapshot = {
    meta: {
      date: localDateKey(),
      lastRefreshAt: rawLive?.meta?.lastRefreshAt || rawLive?.meta?.generatedAt || null,
      sourceLabel,
      refreshMessage: rawLive?.meta?.refreshMessage,
      failures: rawLive?.meta?.failures || [],
    },
    platforms: platformSummaries,
    docsMeta: ledger?.docsMeta?.length ? ledger.docsMeta : DEFAULT_DOCS_META,
    stations: stationRows,
    historyAlarms,
    alarmHistory,
    weMetering,
    weMeteringHistory,
    payments: ledger?.payments || [],
  };

  if (rawLive) {
    builtSnapshot.telemetryHistory = recordTelemetrySnapshot(builtSnapshot, rawLive?.telemetryHistory);
  }

  return builtSnapshot;
}

type EngineStatus = { ok: boolean; url: string; message: string };
let starting: Promise<EngineStatus> | null = null;

export function ensureWindowsEmbeddedCollector(): Promise<EngineStatus> {
  if (!starting) starting = startCollector().finally(() => { starting = null; });
  return starting;
}

async function startCollector(): Promise<EngineStatus> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<{ ok: boolean; url: string; message: string }>("ensure_embedded_collector");
  } catch (e: any) {
    throw new Error(String(e?.message || e || "启动内置采集引擎失败"));
  }
}


export async function bridgeHttpJson<T = any>(
  method: "GET" | "POST",
  url: string,
  body?: unknown,
  token?: string
): Promise<{ ok: boolean; status: number; data: T }> {
  const isTauri = typeof window !== "undefined" && Boolean((window as any).__TAURI_INTERNALS__);
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    const res = await invoke<{ status: number; ok: boolean; body: string }>("bridge_http", {
      method,
      url,
      body: body !== undefined ? JSON.stringify(body) : null,
      token: token || null,
    });
    let parsed: any = null;
    try {
      parsed = res.body ? JSON.parse(res.body) : {};
    } catch {
      parsed = { raw: res.body };
    }
    return { ok: res.ok, status: res.status, data: parsed as T };
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["X-Solar-Token"] = token;
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  let parsed: any = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = {};
  }
  return { ok: res.ok, status: res.status, data: parsed as T };
}

export async function fetchBridgeHealth(baseUrl: string, token?: string): Promise<BridgeHealthInfo> {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  const res = await bridgeHttpJson<BridgeHealthInfo>("GET", `${clean}/api/health`, undefined, token);
  if (!res.ok) throw new Error(`采集引擎未就绪 (HTTP ${res.status})`);
  return res.data;
}

export async function syncWindowsSchedule(settings: AppSettings, credentials: Record<string, PlatformCredential>) {
  const {url} = await ensureWindowsEmbeddedCollector();
  const minutes = settings.mode === "custom-server" || settings.mode === "demo" ? 0 : settings.autoRefreshMinutes || 0;
  if (minutes) {
    const platforms = Object.fromEntries(Object.entries(credentials).filter(([, c]) => c.username || c.password));
    if (Object.keys(platforms).length) {
      const sync = await bridgeHttpJson("POST", url + "/api/credentials/sync", { platforms });
      if (!sync.ok) throw new Error("定时采集账号同步失败");
    }
  }
  const result = await bridgeHttpJson("POST", url + "/api/schedule", { autoRefreshMinutes: minutes });
  if (!result.ok) throw new Error("调度设置同步失败，请检查本机引擎版本");
  return url;
}

export async function loadWorkbenchData(
  settings: AppSettings,
  runtimePlatform: RuntimePlatform
): Promise<WorkbenchSnapshot> {
  const ledger = loadCachedLedger();

  // 1. 自建服务器或局域网共享地址模式
  if (settings.mode === "custom-server" && settings.serverApiUrl.trim()) {
    const base = settings.serverApiUrl.trim().replace(/\/+$/, "");
    const res = await bridgeHttpJson<any>("GET", `${base}/api/snapshot`, undefined, settings.serverApiToken);
    if (!res.ok) throw new Error(`局域网/服务器数据拉取失败 (HTTP ${res.status})`);
    const raw = res.data;
    saveCachedRawLive(raw);
    const merged = raw.stations && raw.docsMeta ? (raw as WorkbenchSnapshot) : mergeRawSnapshotWithLedger(raw, ledger, "局域网 / 自建服务器同步");
    saveCachedSnapshot(merged);
    return merged;
  }

  // 2. Windows 桌面端：尝试读取内置本地采集引擎最新快照
  if (runtimePlatform === "windows") {
    try {
      await ensureWindowsEmbeddedCollector();
      const base = (settings.localBridgeUrl || "http://127.0.0.1:18787").trim().replace(/\/+$/, "");
      const res = await bridgeHttpJson<any>("GET", `${base}/api/snapshot`);
      if (res.ok) {
        const raw = res.data;
        saveCachedRawLive(raw);
        const merged = mergeRawSnapshotWithLedger(raw, ledger, "Windows 本机内置直采");
        saveCachedSnapshot(merged);
        return merged;
      }
    } catch {
      // 首次尚未采集，继续回退到缓存或演示数据
    }
  }

  // 3. 本地缓存快照（含 Android 本机直采缓存）
  const cachedRaw = loadCachedRawLive();
  if (cachedRaw) {
    const label = runtimePlatform === "android" ? "Android 手机本机直采" : "本机本地快照";
    const fallback = runtimePlatform === "windows" ? {
        ...cachedRaw,
        platforms: (cachedRaw.platforms || []).map((p: any) => ({ ...p, fetchStatus: "cache" })),
      } : cachedRaw;
    const merged = mergeRawSnapshotWithLedger(fallback, ledger, label);
    saveCachedSnapshot(merged);
    return merged;
  }

  const cached = loadCachedSnapshot();
  if (cached) return cached;

  if (ledger) {
    const merged = mergeRawSnapshotWithLedger(null, ledger, "本地导入台账（点击右上角即可本机直采）");
    saveCachedSnapshot(merged);
    return merged;
  }

  const demoRes = await fetch("./data/demo-snapshot.json", { cache: "no-store" });
  const demo = (await demoRes.json()) as WorkbenchSnapshot;
  demo.meta.sourceLabel =
    runtimePlatform === "windows"
      ? "演示数据（填好账号密码后点「一键本地直采」）"
      : runtimePlatform === "android"
      ? "演示数据（填好账号后点「手机本机直采」或卡片「内置浏览器直采」）"
      : "演示数据（请在设置中配置局域网 Windows 地址或自建服务器）";
  return demo;
}

/**
 * Windows 内置采集引擎一键全平台采集（自动拉起内嵌 Node 引擎 + 同步本机凭据 + 实时轮询完成）
 */
export async function runWindowsEmbeddedCollection(
  settings: AppSettings,
  creds: Record<string, PlatformCredential>,
  onProgress?: (msg: string) => void
): Promise<WorkbenchSnapshot> {
  onProgress?.("正在启动内置本地采集引擎…");
  const status = await ensureWindowsEmbeddedCollector();
  if (!status.ok) throw new Error(status.message || "内置采集引擎未能启动");

  const base = (settings.localBridgeUrl || status.url || "http://127.0.0.1:18787").trim().replace(/\/+$/, "");

  const activeCreds: Record<string, { username: string; password: string }> = {};
  for (const [pid, c] of Object.entries(creds)) {
    if (c.username || c.password) {
      activeCreds[pid] = { username: c.username, password: c.password };
    }
  }
  if (Object.keys(activeCreds).length === 0) {
    throw new Error("请先在左下角「账号与设置」中输入或导入光伏平台账号和密码");
  }

  onProgress?.("正在同步本机账号至本地采集引擎…");
  const syncRes = await bridgeHttpJson("POST", `${base}/api/credentials/sync`, { platforms: activeCreds });
  if (!syncRes.ok) throw new Error(`同步本机账号失败 (HTTP ${syncRes.status})`);

  onProgress?.("正在使用本机网络并发直采各光伏平台…");
  const startRes = await bridgeHttpJson("POST", `${base}/api/refresh`, {});
  if (!startRes.ok) throw new Error(startRes.data?.error || "启动采集失败");

  // 等待采集完成，包含平台重试时间。
  const deadline = Date.now() + 300_000;
  let finished = false;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const health = await fetchBridgeHealth(base);
    if (health.logs?.length) {
      onProgress?.(`正在直采：${health.logs[health.logs.length - 1]}`);
    }
    if (!health.refreshing) {
      finished = true;
      if (health.lastError && !health.hasSnapshot) {
        throw new Error(`采集失败：${health.lastError}`);
      }
      break;
    }
  }

  if (!finished) throw new Error("采集仍在进行，稍后将自动同步");
  const snapRes = await bridgeHttpJson<any>("GET", `${base}/api/snapshot`);
  if (!snapRes.ok) throw new Error("本轮采集未生成有效快照，请检查账号密码或平台报错明细");
  const raw = snapRes.data;
  saveCachedRawLive(raw);

  const ledger = loadCachedLedger();
  const merged = mergeRawSnapshotWithLedger(raw, ledger, "Windows 本机内置直采");
  saveCachedSnapshot(merged);
  return merged;
}

/**
 * Android 手机端独立直采（Rust 原生 HTTP 直连）
 */
export async function runAndroidNativeDirectCollect(
  creds: Record<string, PlatformCredential>
): Promise<WorkbenchSnapshot> {
  const activeCreds: Record<string, { username: string; password: string }> = {};
  for (const [pid, c] of Object.entries(creds)) {
    if (c.username || c.password) {
      activeCreds[pid] = { username: c.username, password: c.password };
    }
  }
  if (Object.keys(activeCreds).length === 0) {
    throw new Error("请先在设置中输入对应光伏平台的账号和密码");
  }

  const { invoke } = await import("@tauri-apps/api/core");
  const result = await invoke<{
    platforms: any[];
    failures: Array<{ id: string; error: string; stage: string; durationMs: number }>;
    refreshMessage: string;
  }>("native_direct_collect", { credsJson: JSON.stringify(activeCreds) });

  const prevRaw = loadCachedRawLive() || { meta: {}, platforms: [] };
  const mergedPlatforms: any[] = Array.isArray(prevRaw.platforms) ? [...prevRaw.platforms] : [];
  const collectedAt = new Date().toISOString();
  for (const p of result.platforms || []) {
    const idx = mergedPlatforms.findIndex((x) => x.id === p.id);
    const stamped = { ...p, lastUpdated: collectedAt, fetchStatus: "live" };
    if (idx >= 0) mergedPlatforms[idx] = stamped;
    else mergedPlatforms.push(stamped);
  }

  const nextRaw = {
    ...prevRaw,
    platforms: mergedPlatforms,
    meta: {
      ...(prevRaw.meta || {}),
      lastRefreshAt: collectedAt,
      refreshMessage: result.refreshMessage,
      failures: result.failures || [],
    },
  };
  saveCachedRawLive(nextRaw);

  const ledger = loadCachedLedger();
  const merged = mergeRawSnapshotWithLedger(nextRaw, ledger, "Android 手机本机直采");
  saveCachedSnapshot(merged);
  return merged;
}

/**
 * 合并单平台抓取结果（用于 Android 内置浏览器直采回调）
 */
export function mergeSinglePlatformPayload(
  platformId: string,
  payload: any,
  sourceLabel: string
): WorkbenchSnapshot {
  const prevRaw = loadCachedRawLive() || { meta: {}, platforms: [] };
  const nextRaw = { ...prevRaw, meta: { ...(prevRaw.meta || {}) } };

  const collectedAt = new Date().toISOString();
  if (platformId === "we-goodwe") {
    nextRaw.wePlatform = { ...payload, lastUpdated: payload.lastUpdated || collectedAt };
  } else {
    const list: any[] = Array.isArray(prevRaw.platforms) ? [...prevRaw.platforms] : [];
    const idx = list.findIndex((p) => p.id === platformId);
    const stamped = { ...payload, id: platformId, fetchStatus: "live", lastUpdated: collectedAt };
    if (idx >= 0) list[idx] = { ...list[idx], ...stamped };
    else list.push(stamped);
    nextRaw.platforms = list;
  }

  nextRaw.meta.lastRefreshAt = collectedAt;
  nextRaw.meta.failures = (nextRaw.meta.failures || []).filter((f: any) => f.id !== platformId);
  saveCachedRawLive(nextRaw);

  const ledger = loadCachedLedger();
  const merged = mergeRawSnapshotWithLedger(nextRaw, ledger, sourceLabel);
  saveCachedSnapshot(merged);
  return merged;
}
