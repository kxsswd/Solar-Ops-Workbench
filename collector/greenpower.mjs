import { device, measure, mergeDevices, observeDevices, metric, dayKeys, powerKeys } from "./inverter-reader.mjs";

const rows = v => {
  if (Array.isArray(v)) return v;
  for (const value of [v?.obj,v?.data,v?.result,v?.list,v?.rows,v?.records]) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") {
      const children = rows(value);
      if (children.length) return children;
      if ("factoryId" in value || "id" in value || "currentPower" in value || "value" in value) return [value];
    }
  }
  return [];
};


export function greenpowerDevices(payload, factoryId) {
  if (!Array.isArray(payload?.SSobj)) return [];
  const units = new Map((payload.titles || []).map(t => [t.pointName, t.unit]));
  return payload.SSobj.flatMap(row => {
    if (!row.deviceName || !Array.isArray(row.detailList) || /电表|汇流箱|环境监测/.test(row.deviceName)) return [];
    const data = { deviceName:row.deviceName, sn: row.deviceSn || row.sn, model:row.devModel, statusName: row.statusName };
    for (const t of row.detailList) {
      if (t.factoryId != null && String(t.factoryId) !== String(factoryId)) continue;
      const value = measure(t.value, t.unit || units.get(t.pointName));
      if (value == null) continue;
      if (/^(总有功|有功功率|交流有功功率|实时功率|输出功率)$/.test(t.pointName)) data.pAc = value;
      if (/^(当日发电量|日发电量|今日发电量|当日电量|日发电)$/.test(t.pointName)) data.todayKwh = value;
      if (/^(总发电量|累计发电量)$/.test(t.pointName)) data.totalKwh = value;
    }
    if (data.pAc == null && data.todayKwh == null && data.totalKwh == null) return [];
    const d = device(data, "greenpower", true);
    return d ? [{ ...d, deviceId: row.deviceId }] : [];
  });
}

export function updateSummary(station, info, expected, complete) {
  station.powerKw = metric(info, [...powerKeys,"totalGeneratePower"], info.powerUnit);
  station.todayKwh = metric(info, dayKeys, info.energyUnit);
  const devices = station.devices || [];
  const valid = complete && !station.deviceError && devices.length > 0 && expected === devices.length;
  const derived = [];
  for (const [key, field, label] of [["powerKw","pAc","功率"],["todayKwh","todayKwh","日发电量"]]) {
    if (station[key] == null && valid && devices.every(d => Number.isFinite(d[field]))) {
      station[key] = Number(devices.reduce((a,d) => a + d[field],0).toFixed(3));
      derived.push(label);
    }
  }
  station.powerMissing = station.powerKw == null;
  station.energyMissing = station.todayKwh == null;
  if (derived.length) station.deviceNote = derived.join("、") + "取自完整逆变器列表合计";
  if (devices.length && !station.deviceError && devices.some(d=>d.todayKwh == null)) {
    station.deviceNote = (station.deviceNote || "") + " · 平台实时接口未返回部分设备日发";
  }
  if (!["warning","offline"].includes(station.status)) {
    station.status = station.powerMissing ? "unknown" : station.powerKw > 0 ? "normal" : "standby";
  }
}

export async function collectGreenpower(page, old) {
  const nowIso = () => new Date().toISOString();
  const request = async (endpoint, params = {}) => page.evaluate(async ({endpoint, params}) => {
    const res = await fetch(endpoint, {
      method: "POST", body: new URLSearchParams(params),
      headers: { "X-Requested-With":"XMLHttpRequest" }, signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const body = await res.text();
    return JSON.parse(body.trim());
  }, {endpoint,params}).catch(() => null);
  const [factories, alarmResp] = await Promise.all([request("/queryReviewFactory"), request("/generalView/indexAlarmData")]);
  const factoryList = rows(factories);
  if (!factoryList.length) throw new Error("华鹰未返回电站列表，请核对会话有效期");
  const stations = [], alarms = [];
  for (const fac of factoryList) {
    const factoryId = String(fac.value ?? fac.factoryId ?? fac.id ?? "");
    if (!factoryId) continue;
    const stats = await request("/queryFactoryStaticDataByIds", { facIds: factoryId });
    const entries = rows(stats);
    const info = entries.find(x => String(x.factoryId ?? x.id) === factoryId)
      ?? (entries.length === 1 && entries[0].factoryId == null ? entries[0] : null)
      ?? stats?.[factoryId] ?? stats?.obj?.[factoryId] ?? stats ?? {};
    const name = fac.name || fac.factoryName || fac.text || fac.label;
    const previous = old.stations?.find(s => String(s.id) === factoryId || (name && s.name === name));
    const channel = Number(fac.additionalData?.channelStatus ?? info.channelStatus);
    const alarmCount = Number(info.alarmCount ?? alarmResp?.obj?.dayCount) || 0;
    const station = {
      ...previous, id:factoryId, name:name || previous?.name || "未命名电站", alarms:[], alarmCount,
      capacityKwp: Number(info.installedCapacity ?? info.capacity) || previous?.capacityKwp || null,
      status: channel === 4 ? "offline" : alarmCount || (Number.isFinite(channel) && ![1,3].includes(channel)) ? "warning" : "normal"
    };
    const watch = observeDevices(page, "greenpower", factoryId);
    let expected = Number(info.inverterCount ?? fac.inverterCount);
    const live = [], reads = [];
    const inventory = new Set();
    const collect = response => {
      const pathname = new URL(response.url()).pathname;
      if (pathname.endsWith("/getBayDeviceTreeNode")) {
        reads.push(response.json().then(groups => {
          for (const group of groups) for (const item of group.children || []) {
            if (item.factoryId != null && String(item.factoryId) !== factoryId) continue;
            if (/逆变器|inverter/i.test(item.name || "")) inventory.add(String(item.name).trim());
          }
        }).catch(() => {}));
      }
      if (pathname.endsWith("/operationOverview/getRealTimeData")) {
        reads.push(response.json().then(data => live.push(...greenpowerDevices(data, factoryId))).catch(() => {}));
      }
    };
    page.on("response", collect);
    let complete = false;
    delete station.deviceNote;
    try {
      await page.goto(new URL("/device_data2?type=1&factoryId=" + encodeURIComponent(factoryId), page.url()).href, {
        waitUntil:"domcontentloaded", timeout:35000
      });
      await page.waitForSelector("table tbody tr, iframe, .el-table__row", {timeout:12000}).catch(()=>{});
      const result = await watch.read();
      await Promise.all(reads);
      if (live.length) result.devices = mergeDevices(live);
      if (inventory.size && !expected) expected = inventory.size;
      if (inventory.size && !result.devices.every(d => inventory.has(d.name))) result.complete = false;
      if (!result.devices.length) throw new Error("设备列表为空");
      station.devices = result.devices;
      station.deviceUpdatedAt = nowIso();
      station.deviceCount = result.devices.length;
      delete station.deviceError;
      complete = result.complete && (!expected || expected === station.deviceCount);
      station.deviceNote = complete ? "华鹰设备实采" : "设备列表未确认完整，未用于合计";
    } catch {
      station.devices = previous?.devices || [];
      station.deviceError = station.devices.length ? "设备读取失败，显示上次缓存" : "本次未读到逆变器明细";
    } finally { watch.stop(); page.off("response",collect); }
    updateSummary(station, info, expected, complete);
    if (station.powerMissing && station.energyMissing && station.deviceError) throw new Error("华鹰未读到汇总或设备数据，已保留旧快照");
    if (alarmCount > 0) {
      const alarmList = Array.isArray(alarmResp?.obj?.list) ? alarmResp.obj.list : [];
      if (alarmList.length) {
        for (const item of alarmList.slice(0, 20)) {
          const entry = {
            platform: old.name || "华鹰",
            station: station.name,
            device: item.deviceName || item.devName || '逆变器',
            level: 'warning',
            title: item.alarmName || item.content || '平台告警',
            detail: item.alarmDesc || item.detail || '',
            time: item.alarmTime || item.createTime || nowIso(),
            status: '待处理',
          };
          station.alarms.push(entry);
          alarms.push(entry);
        }
      } else {
        const entry = {
          platform: old.name || "华鹰",
          station: station.name,
          device: '华鹰监控终端',
          level: 'warning',
          title: `平台当日告警 ${alarmCount} 条`,
          detail: '来自华鹰平台首页告警汇总',
          time: nowIso(),
          status: '待处理',
        };
        station.alarms.push(entry);
        alarms.push(entry);
      }
    }
    stations.push(station);
  }

  if (!stations.length) throw new Error("华鹰缺少有效电站 ID");
  return {
    ...old,
    lastUpdated: nowIso(),
    fetchStatus: 'live',
    capacityKwp: stations.reduce((s, x) => s + (Number(x.capacityKwp) || 0), 0),
    powerKw: stations.reduce((s, x) => s + (Number(x.powerKw) || 0), 0),
    todayKwh: stations.reduce((s, x) => s + (Number(x.todayKwh) || 0), 0),
    stationCount: stations.length,
    normalCount: stations.filter((s) => s.status === 'normal').length,
    warningCount: stations.filter((s) => s.status === 'warning').length,
    offlineCount: stations.filter((s) => s.status === 'offline').length,
    alarmCount: stations.reduce((s, x) => s + (Number(x.alarmCount) || 0), 0),
    alarms,
    stations,
    note: '已通过图形验证码登录，数据为本次实采结果',
  };
}
