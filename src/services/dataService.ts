import { DEFAULT_DOCS_META } from "../data/defaultDocsMeta";
import { PV_PLATFORMS } from "../data/platforms";
import {
  AlarmItem,
  AppSettings,
  InverterDevice,
  LedgerBundle,
  PlatformCredential,
  PlatformSummary,
  StationRow,
  StationStatus,
  WeMeteringStation,
  WorkbenchSnapshot,
} from "../types/solar";
import { fetchGitHubEncryptedJson } from "../utils/githubSync";
import { loadCachedLedger, loadCachedSnapshot, saveCachedLedger, saveCachedSnapshot } from "../utils/storage";

function norm(s: string): string {
  return String(s || "")
    .replace(/\s+/g, "")
    .replace(/[（）()]/g, "")
    .replace(/分布式光伏发电项目|分布式光伏电站|分布式光伏|光伏发电项目|光伏电站|光伏项目|项目|电站|有限公司|有限责任公司|公司/g, "")
    .toLowerCase();
}

function normalizeDeviceStatus(raw?: string): "offline" | "warning" | "standby" | "normal" {
  const s = String(raw || "").toLowerCase();
  if (/offline|离线|断连|通讯中断|未连接/.test(s)) return "offline";
  if (/standby|待机/.test(s)) return "standby";
  if (/warning|alarm|fault|故障|告警|异常/.test(s)) return "warning";
  return "normal";
}

function fmtHM(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * 将原始采集快照（refresh.mjs 输出）与台账（stations.json）合并为统一工作台视图数据
 */
export function mergeRawSnapshotWithLedger(
  rawLive: any,
  ledger: LedgerBundle | null,
  sourceLabel: string
): WorkbenchSnapshot {
  const livePlatforms: any[] = Array.isArray(rawLive?.platforms) ? rawLive.platforms : [];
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
    for (const pm of st.platforms || []) {
      const lp = liveMap.get(pm.id);
      if (!lp) continue;
      const target = norm(pm.platName);
      const list: any[] = lp.stations || [];
      let ls = list.find((x) => norm(x.name) === target);
      if (!ls) ls = list.find((x) => target && (norm(x.name).includes(target) || target.includes(norm(x.name))));
      if (!ls) ls = list.find((x) => norm(x.name).includes(norm(st.short)));
      if (ls) {
        used.add(`${lp.id}::${ls.name}`);
        matched.push({ lp, ls });
      }
    }

    const devices: InverterDevice[] = [];
    const alarms: AlarmItem[] = [];
    let powerKw = 0;
    let todayKwh = 0;
    let alarmCount = 0;
    let platCapKwp = 0;

    for (const { lp, ls } of matched) {
      const pdef = PV_PLATFORMS.find((p) => p.id === lp.id);
      powerKw += Number(ls.powerKw) || 0;
      todayKwh += Number(ls.todayKwh) || 0;
      alarmCount += Number(ls.alarmCount) || 0;
      platCapKwp += Number(ls.capacityKwp) || 0;

      for (const d of ls.devices || []) {
        const dStatus = normalizeDeviceStatus(d.status);
        const safeId = `${lp.id}-${devices.length + 1}-${String(d.sn || d.name || devices.length).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 42)}`;
        devices.push({
          id: safeId,
          sid: st.id,
          stationShort: st.short,
          name: d.name || "逆变器",
          sn: d.sn || "",
          model: d.model || "—",
          platformId: lp.id,
          platformShort: pdef?.short || lp.short || lp.id,
          platformColor: pdef?.color || "#64748b",
          platformUrl: pdef?.url || "#",
          status: dStatus,
          runStatus:
            String(d.runStatus || d.statusText || "").trim() ||
            (dStatus === "offline" ? "设备离线/通讯中断" : dStatus === "standby" ? "待机/未发电" : dStatus === "warning" ? "运行告警" : "并网运行"),
          powerKw: Number(d.powerKw ?? d.pAc ?? 0) || 0,
          todayKwh: Number(d.todayKwh ?? d.proToday ?? 0) || 0,
          totalMwh: Number(((Number(d.totalKwh ?? d.proTotal ?? 0) || 0) / 1000).toFixed(2)),
          tempC: d.tempC ?? d.temp ?? null,
          lastSeen: String(d.updatedAt || ls.lastUpdate || "").replace("T", " ").slice(0, 16),
          alarmCount: 0,
          strings: Array.isArray(d.strings) ? d.strings : [],
          stringsSource: Array.isArray(d.strings) && d.strings.length ? "platform" : "platform-not-provided",
        });
      }

      for (const a of ls.alarms || []) {
        const devName = a.device || "";
        const hit = devices.find((d) => devName && (devName.includes(d.name) || d.name.includes(devName) || (d.sn && devName.includes(d.sn))));
        if (hit) hit.alarmCount += 1;
        alarms.push({
          id: `${st.id}-a-${alarms.length + 1}`,
          sid: st.id,
          short: st.short,
          inverterId: hit?.id,
          time: String(a.time || "").replace("T", " ").slice(0, 16),
          device: devName,
          msg: a.title || a.msg || a.detail || "运行告警",
          level: a.level === "offline" ? "offline" : a.level === "alarm" ? "warning" : "fault",
          state: a.status || "待处理",
        });
      }
    }

    const off = devices.filter((d) => d.status === "offline").length;
    const warn = devices.filter((d) => d.status === "warning").length;
    const standby = devices.filter((d) => d.status === "standby").length;

    let status: StationStatus = "unmonitored";
    if (matched.length) {
      if (devices.length > 0 && off === devices.length) status = "offline";
      else if (off > 0 || warn > 0 || alarmCount > 0 || matched.some((m) => m.ls.status === "warning" || m.ls.status === "offline")) status = "warning";
      else if (devices.length > 0 && standby === devices.length) status = "standby";
      else status = "normal";
    }

    stationRows.push({
      ...st,
      status,
      powerKw,
      todayKwh,
      alarmCount,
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
              status: ls.status === "offline" ? "offline" : ls.status === "warning" || (ls.alarmCount || 0) > 0 ? "warning" : "normal",
              alarms: Number(ls.alarmCount) || 0,
              mode: lp.fetchStatus === "live" ? "live" : "cache",
              updated: fmtHM(lp.lastUpdated),
            };
          })
        : st.platforms,
    });
  }

  // 未匹配到台账的实时站也展示出来，避免漏看告警
  let extIdx = 0;
  for (const lp of livePlatforms) {
    const pdef = PV_PLATFORMS.find((p) => p.id === lp.id);
    for (const ls of lp.stations || []) {
      if (used.has(`${lp.id}::${ls.name}`)) continue;
      extIdx += 1;
      const id = `EXT-${lp.id}-${extIdx}`;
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
        note: "监控平台存在实时数据，尚未匹配到本地电站台账",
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
            status: ls.status === "offline" ? "offline" : ls.status === "warning" || (ls.alarmCount || 0) > 0 ? "warning" : "normal",
            alarms: Number(ls.alarmCount) || 0,
            mode: lp.fetchStatus === "live" ? "live" : "cache",
            updated: fmtHM(lp.lastUpdated),
          },
        ],
        status: ls.status === "offline" ? "offline" : ls.status === "warning" || (ls.alarmCount || 0) > 0 ? "warning" : "normal",
        powerKw: Number(ls.powerKw) || 0,
        todayKwh: Number(ls.todayKwh) || 0,
        alarmCount: Number(ls.alarmCount) || 0,
        platCapKwp: Number(ls.capacityKwp) || 0,
        inverters: [],
        offlineDevices: 0,
        totalDevices: (ls.devices || []).length,
        alarms: [],
        unmapped: true,
      });
    }
  }

  // 按运维优先级排序：离线 -> 告警 -> 待机 -> 正常 -> 未接入
  const statusWeight: Record<StationStatus, number> = {
    offline: 0,
    warning: 1,
    standby: 2,
    normal: 3,
    unmonitored: 4,
  };
  stationRows.sort((a, b) => statusWeight[a.status] - statusWeight[b.status] || b.alarmCount - a.alarmCount || a.id.localeCompare(b.id));

  const platformSummaries: PlatformSummary[] = PV_PLATFORMS.filter((p) => p.id !== "we-goodwe").map((pdef) => {
    const lp = liveMap.get(pdef.id);
    const sts: any[] = lp?.stations || [];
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
      powerKw: sts.reduce((acc, s) => acc + (Number(s.powerKw) || 0), 0),
      todayKwh: sts.reduce((acc, s) => acc + (Number(s.todayKwh) || 0), 0),
      alarms: sts.reduce((acc, s) => acc + (Number(s.alarmCount) || 0), 0),
      needsCaptcha: pdef.needsCaptcha,
    };
  });

  const historyAlarms: AlarmItem[] = stationRows
    .flatMap((s) => s.alarms)
    .sort((a, b) => String(b.time).localeCompare(String(a.time)));

  const weMetering: Record<string, WeMeteringStation> = {};
  for (const ws of rawLive?.wePlatform?.stations || []) {
    const key = /红旗/.test(ws.name) ? "hongqi" : /鼎智/.test(ws.name) ? "dingzhi" : ws.id || ws.name;
    weMetering[key] = {
      name: ws.name,
      points: (ws.points || []).map((pt: any) => {
        const v = pt.values || {};
        return {
          name: pt.name,
          sub: pt.deviceName || "",
          up: [v.upTotal, v.upSharp, v.upPeak, v.upFlat, v.upValley].map((x) => (x == null ? "—" : x)),
          down: [v.downTotal, v.downSharp, v.downPeak, v.downFlat, v.downValley].map((x) => (x == null ? "—" : x)),
        };
      }),
      missingCount: (ws.points || []).reduce(
        (acc: number, pt: any) => acc + Object.values(pt.values || {}).filter((v) => v == null).length,
        0
      ),
    };
  }

  return {
    meta: {
      date: new Date().toISOString().slice(0, 10),
      lastRefreshAt: rawLive?.meta?.lastRefreshAt || rawLive?.meta?.generatedAt || null,
      sourceLabel,
      refreshMessage: rawLive?.meta?.refreshMessage,
      failures: rawLive?.meta?.failures || [],
    },
    platforms: platformSummaries,
    docsMeta: ledger?.docsMeta?.length ? ledger.docsMeta : DEFAULT_DOCS_META,
    stations: stationRows,
    historyAlarms,
    weMetering,
    payments: ledger?.payments || [],
  };
}

export async function loadWorkbenchData(settings: AppSettings): Promise<WorkbenchSnapshot> {
  // 1. 未来自建服务器 API 通道
  if (settings.mode === "custom-server" && settings.serverApiUrl.trim()) {
    const base = settings.serverApiUrl.trim().replace(/\/+$/, "");
    const headers: Record<string, string> = {};
    if (settings.serverApiToken) headers["X-Solar-Token"] = settings.serverApiToken;
    const res = await fetch(`${base}/api/snapshot`, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`自建服务器拉取失败 (HTTP ${res.status})`);
    const raw = await res.json();
    const ledger = loadCachedLedger();
    const merged = raw.stations && raw.docsMeta ? (raw as WorkbenchSnapshot) : mergeRawSnapshotWithLedger(raw, ledger, "自建服务器实时通道");
    saveCachedSnapshot(merged);
    return merged;
  }

  // 2. 方案 B：GitHub 加密快照 + 本地台账融合
  if (settings.mode === "hybrid-b") {
    let ledger = loadCachedLedger();
    if (settings.encryptPassphrase) {
      try {
        const remoteLedger = await fetchGitHubEncryptedJson<LedgerBundle>(settings, "stations.enc.json");
        if (remoteLedger?.stations?.length) {
          ledger = remoteLedger;
          saveCachedLedger(remoteLedger);
        }
      } catch (e) {
        console.warn("[sync] stations.enc.json not ready:", e);
      }
      try {
        const remoteLive = await fetchGitHubEncryptedJson<any>(settings, "live-snapshot.enc.json");
        if (remoteLive) {
          const merged = mergeRawSnapshotWithLedger(remoteLive, ledger, "GitHub 加密快照（方案 B）");
          saveCachedSnapshot(merged);
          return merged;
        }
      } catch (e) {
        console.warn("[sync] live-snapshot.enc.json not ready:", e);
      }
    }
    if (ledger) {
      const merged = mergeRawSnapshotWithLedger(null, ledger, "本地导入台账（等待云端/本地采集）");
      saveCachedSnapshot(merged);
      return merged;
    }
  }

  // 3. 兜底：本地缓存或演示快照
  const cached = loadCachedSnapshot();
  if (cached) return cached;

  const demoRes = await fetch("./data/demo-snapshot.json", { cache: "no-store" });
  const demo = (await demoRes.json()) as WorkbenchSnapshot;
  return demo;
}

export async function triggerBridgeOrServerRefresh(
  settings: AppSettings,
  creds: Record<string, PlatformCredential>
): Promise<{ message: string }> {
  const targetUrl =
    settings.mode === "custom-server" && settings.serverApiUrl.trim()
      ? settings.serverApiUrl.trim().replace(/\/+$/, "")
      : settings.localBridgeUrl.trim().replace(/\/+$/, "");

  if (!targetUrl) {
    throw new Error("未配置本地采集桥接地址或自建服务器地址");
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.mode === "custom-server" && settings.serverApiToken) {
    headers["X-Solar-Token"] = settings.serverApiToken;
  }

  // 先将本机保存的凭据同步给本地桥接服务（仅限 127.0.0.1 或用户自建服务器）
  const activeCreds: Record<string, { username: string; password: string }> = {};
  for (const [pid, c] of Object.entries(creds)) {
    if (c.username || c.password) {
      activeCreds[pid] = { username: c.username, password: c.password };
    }
  }
  if (Object.keys(activeCreds).length > 0) {
    await fetch(`${targetUrl}/api/credentials/sync`, {
      method: "POST",
      headers,
      body: JSON.stringify({ platforms: activeCreds }),
    });
  }

  const res = await fetch(`${targetUrl}/api/refresh`, { method: "POST", headers });
  if (!res.ok) throw new Error(`触发采集失败 (HTTP ${res.status})`);
  const data = await res.json();
  return { message: data.message || "已启动多平台采集任务，请稍候 1~2 分钟后重新拉取快照" };
}
