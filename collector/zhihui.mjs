import { device, mergeDevices } from "./inverter-reader.mjs";

export function readInverters(payload) {
  const data = payload?.data ?? payload?.result ?? payload;
  const records = data?.pageInfo?.records;
  if (!Array.isArray(records)) return { devices: [], total: 0 };
  const devices = records.map(row => {
    const d = device({
      deviceName: row.name,
      deviceSn: row.sn || row.deviceSn || row.serialNo,
      model: row.equipmentModel,
      statusName: row.runStatusName || (Number(row.runStatus) === 2 ? "停机" : ""),
      pAc: row.totalActivePower ?? row.currentPower,
      todayKwh: row.dailyPowerGeneration,
      totalKwh: row.cumulativePowerGeneration,
      updateTime: row.lastCommTime,
      temperature: row.temperature,
    }, "zhihui", true);
    if (!d) return null;
    return { ...d, deviceId: row.id, deviceNo: row.no };
  }).filter(Boolean);
  return { devices, total: Number(data.pageInfo.total ?? data.allNum ?? 0) };
}

export async function collectZhihui(page, watch, old, prevStation) {
  const nowIso = () => new Date().toISOString();
  await page.waitForTimeout(3500);
  const text = await page.locator('body').innerText();
  const power = Number((text.match(/当前功率[：:]\s*([\d.]+)\s*kW/i) || text.match(/实时功率[：:]\s*([\d.]+)\s*kW/i) || [])[1]);
  const today = Number((text.match(/日发电量[：:]\s*([\d.]+)\s*kW[·.]?h/i) || text.match(/今日发电[：:]\s*([\d.]+)\s*kW[·.]?h/i) || [])[1]);
  const alarmNum = Number((text.match(/设备异常\s*(\d+)/) || text.match(/告警\s*[：:]?\s*(\d+)/) || [])[1]) || 0;
  const hasWarn = alarmNum > 0 || /运行状态[\s\S]{0,80}?异常/.test(text);
  const hasOff = /整站离线|通讯离线/.test(text);
  const validPower = Number.isFinite(power) ? power : null;
  let status = hasOff ? 'offline' : hasWarn ? 'warning' : validPower == null ? 'unknown' : validPower > 0 ? 'normal' : 'standby';

  let stationName = prevStation.name;
  const incoming = [], pending = [];
  let expected = 0;
  const receive = response => {
    if (!new URL(response.url()).pathname.endsWith("/getStationDeviceDetails")) return;
    pending.push(response.json().then(payload => {
      const result = readInverters(payload);
      expected = Math.max(expected, result.total);
      incoming.push(...result.devices);
    }).catch(() => {}));
  };
  page.on("response", receive);
  let result;
  try {
    // In the station list the four meters and the inverter list live on different endpoints.
    const details = page.getByText("详情", { exact: true }).filter({ visible: true });
    const count = await details.count();
    let opened = false;
    if (count) {
      if (count > 1 && !stationName) throw new Error("智慧光伏存在多座电站，无法唯一匹配");
      const target = count === 1 ? details.first() : page.locator("tbody tr").filter({ hasText: prevStation.name })
        .getByText("详情", { exact: true }).filter({visible:true});
      if (await target.count() !== 1) throw new Error("智慧光伏无法唯一匹配目标电站，请核对台账");
      const selected = await target.evaluate(el => {
        const row = el.closest("tr");
        const table = el.closest(".el-table") || el.closest("table");
        if (!row || !table) return "";
        const index = [...table.querySelectorAll("thead tr:first-child th")].findIndex(th => /电站名称|场站名称|项目名称|站点名称/.test(th.textContent));
        return row.cells[index]?.innerText.trim() || "";
      });
      if (selected) stationName = selected;
      await target.click({timeout:5000});
      const tab = page.getByText("设备详情", { exact:true }).filter({ visible:true }).first();
      await tab.click({timeout:10000});
      opened = true;
      await page.locator(".el-table").filter({hasText:"总有功功率"}).locator("tbody tr").first()
        .waitFor({ state:"visible", timeout:18000 }).catch(()=>{});
    }
    if (!opened) {
      const labels = ['逆变器', '设备监控', '设备管理', '设备列表', '实时监控', '设备运行', stationName].filter(Boolean);
      for (const label of labels) {
        for (const frame of page.frames()) {
          const target = frame.getByText(label, { exact: false }).filter({ visible: true }).first();
          if (!await target.count().catch(() => 0)) continue;
          if (!await target.click({ timeout: 3000 }).then(() => true, () => false)) continue;
          await frame.waitForSelector('table tbody tr, .el-table__row, .ant-table-row', {timeout:5000}).catch(()=>{});
          if (await frame.locator('thead, .el-table__header').filter({hasText:/逆变器|设备名|序列号|有功功率/}).count().catch(()=>0)) {
            opened = true;
            break;
          }
        }
        if (opened) break;
      }
    }
    result = await watch.read();
    await Promise.all(pending);
  } finally {
    page.off("response", receive);
    watch.stop();
  }
  const liveDevices = incoming.length ? mergeDevices(incoming) : result.devices;
  const complete = expected ? liveDevices.length === expected : result.complete;
  const devices = liveDevices.length ? liveDevices : prevStation.devices || [];
  if (!liveDevices.length && !Number.isFinite(power) && !Number.isFinite(today)) {
    throw new Error("智慧光伏未返回设备或电站数据，保留原快照");
  }
  stationName ||= text.match(/(?:电站名称|场站名称|项目名称)[：:\t ]+([^\n\t]+)/)?.[1]?.trim() || old.name;
  const alarms = [];
  if (hasWarn || hasOff || liveDevices.some((d) => d.status === 'warning' || d.status === 'offline')) {
    const badDevs = liveDevices.filter((d) => d.status === 'warning' || d.status === 'offline');
    alarms.push({
      platform: '智慧光伏',
      station: stationName,
      device: badDevs.length ? badDevs.slice(0, 3).map((d) => d.name).join('、') : '智慧光伏监控终端',
      level: hasOff ? 'offline' : 'warning',
      title: hasOff
        ? '电站通讯离线'
        : badDevs.length
        ? `${badDevs.length} 台逆变器存在运行异常（${badDevs[0].runStatus}）`
        : `平台检测到 ${alarmNum > 0 ? `${alarmNum} 项` : ''}运行异常`,
      detail: '来自智慧光伏运营平台实时巡检页面',
      time: nowIso(),
      status: '待处理',
    });
  }

  const stopped = liveDevices.filter(d => d.runStatus === "停机").length;
  if (stopped && !hasOff) {
    status = "warning";
    alarms.push({ platform: old.name, station: stationName, device: "逆变器",
      level: "warning", title: stopped + " 台逆变器停机", detail: "设备详情显示停机，请核对现场运行状态", time: nowIso(), status: "待处理" });
  }
  const updated = {
    ...prevStation,
    name: stationName,
    status,
    capacityKwp: prevStation.capacityKwp ?? null,
    powerKw: Number.isFinite(power) ? power : null,
    powerMissing: !Number.isFinite(power),
    energyMissing: !Number.isFinite(today),
    deviceUpdatedAt: liveDevices.length ? nowIso() : prevStation.deviceUpdatedAt,
    deviceError: liveDevices.length ? undefined : devices.length ? "未获取新设备数据，显示上次缓存" : "设备列表读取失败",
    deviceNote: complete ? "智慧光伏设备实采" : "设备列表可能不完整",
    deviceCount: devices.length,
    todayKwh: Number.isFinite(today) ? today : null,
    alarmCount: alarmNum || alarms.length,
    devices,
    alarms,
  };

  return {
    ...old,
    lastUpdated: nowIso(),
    fetchStatus: 'live',
    capacityKwp: updated.capacityKwp,
    powerKw: updated.powerKw,
    todayKwh: updated.todayKwh,
    stationCount: 1,
    normalCount: status === 'normal' ? 1 : 0,
    warningCount: status === 'warning' ? 1 : 0,
    offlineCount: status === 'offline' ? 1 : 0,
    alarmCount: updated.alarmCount,
    alarms,
    stations: [updated],
    note: `已通过图形验证码登录，采集到 ${devices.length} 台逆变器`,
  };
}
