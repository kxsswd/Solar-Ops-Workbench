// Power in kW, energy in kWh. Never guess units from the magnitude of the reading.
export function measure(raw, unit = "") {
  if (raw == null || typeof raw === "boolean") return null;
  if (typeof raw === "object") return measure(raw.value ?? raw.val, raw.unit || unit);
  const match = String(raw).trim().replace(/[,，\s·]/g, "").match(/^([+-]?(?:\d+\.?\d*|\.\d+))([mk]?wh?|度|千瓦时?|兆瓦时?|瓦时?)?$/i);
  if (!match) return null;
  const u = (match[2] || unit).toLowerCase();
  const scale = /^(w|wh|瓦时?)$/.test(u) ? 0.001 : /^(mw|mwh|兆瓦时?)$/.test(u) ? 1000 : 1;
  const val = Number(match[1]) * scale;
  return Number.isFinite(val) ? val : null;
}

export function metric(row, keys, unit = "") {
  for (const k of keys) {
    const v = measure(row[k], row[k + "Unit"] || unit);
    if (v != null) return v;
  }
  return null;
}
export const powerKeys = ["activePower","totalActivePower","acActivePower","realPower","currentPower","outputPower","actualPower","powerKw","power","pAc","pac","outPower","P"];
export const dayKeys = ["todayKwh","dailyPowerGeneration","dayElectric","dayEnergy","dayCap","dayGeneration","dailyEnergy","eToday","todayPower","dayPower","dayGenerateElec"];
const text = value => String(value ?? "").trim();
const first = (o, names) => names.map(k => text(o[k])).find(s => s && s !== "-" && s !== "--") || "";

export function device(row, platform, scoped = false) {
  const sn = first(row, ["sn","deviceSn","deviceSN","devSn","serialNo","serialNumber","deviceCode","inverterSn","equipmentSn","snCode"]);
  const dev = first(row, ["deviceName","devName","inverterName","equipName","equipmentName","deviceAlias","devAlias"]);
  const name = dev || text(row.name) || sn;
  const model = first(row, ["model","deviceModel","spec","typeName","modelName"]);
  const type = first(row, ["deviceTypeName","deviceType","typeName","category","devTypeName"]);
  if (!name || /汇总|合计|气象|电表|采集器|箱变|并网柜|汇流箱|环境监测|meter|logger/i.test(name + " " + type)) return null;
  const marked = /逆变器|inverter|NBQ|(?:^|[\s#_-])(?:INV|NB|SG|SUN|GW|SOFAR)\d*/i.test([name,model,type].join(" "));
  const pAc = metric(row, powerKeys, row.powerUnit);
  const todayKwh = metric(row, dayKeys, row.energyUnit || row.electricUnit);
  const raw = first(row, ["statusName","stateName","runStatusName","runStatus","deviceStatus","status","state"]);
  if (!marked && !(scoped && (sn || dev)) && !(dev && (sn || row.deviceId) && (pAc != null || todayKwh != null))) return null;
  if (!marked && !raw && pAc == null && todayKwh == null) return null;
  const offline = /离线|断连|通讯中断|offline/i.test(raw) || (platform === "greenpower" && raw === "4");
  const warning = /故障|告警|报警|异常|fault|warn/i.test(raw) && !/无告警|无故障|无报警/.test(raw);
  const status = offline ? "offline" : warning ? "warning" : pAc > 0 ? "normal" :
    pAc === 0 || /待机|休眠|停机/.test(raw) ? "standby" : /并网|正常|运行/.test(raw) ? "normal" : "unknown";
  return { name, sn, model: model || "—", status, runStatus: raw || (status === "unknown" ? "功率未读到" : ""),
    pAc, todayKwh, totalKwh: metric(row, ["totalElectric","totalEnergy","eTotal","totalKwh","totalGenerateElec","totalPower"],row.energyUnit),
    temp: metric(row, ["temperature","temp"]), updatedAt: row.updateTime || row.lastTime || row.collectTime || new Date().toISOString() };
}

export function mergeDevices(list) {
  const byId = new Map(), sns = new Map();
  for (const d of list) if (d?.sn) {
    const id = sns.get(d.name);
    sns.set(d.name, id === undefined || id === d.sn ? d.sn : null);
  }
  for (const d of list) {
    if (!d || (!d.sn && sns.get(d.name) === null)) continue;
    const key = d.sn || sns.get(d.name) || (d.deviceId ? "id:" + d.deviceId : "name:" + d.name);
    const prev = byId.get(key);
    if (!prev) { byId.set(key, d); continue; }
    for (const k of ["sn","model","runStatus","pAc","todayKwh","totalKwh","temp"]) {
      if (prev[k] == null || prev[k] === "" || prev[k] === "—") prev[k] = d[k];
    }
    if (prev.status === "unknown" || ["offline","warning"].includes(d.status)) prev.status = d.status;
  }
  return [...byId.values()];
}

export function extractDevices(json, platform, stationId) {
  const found = [];
  function visit(node, depth) {
    if (!node || typeof node !== "object" || depth > 9) return;
    if (Array.isArray(node)) { for (const item of node) visit(item, depth + 1); return; }
    const scope = node.factoryId ?? node.plantId ?? node.stationId;
    if (stationId && scope != null && String(scope) !== String(stationId)) return;
    const d = device(node, platform);
    if (d) found.push(d);
    for (const item of Object.values(node)) if (typeof item === "object") visit(item, depth + 1);
  }
  visit(json, 0);
  return found;
}

export function tableDevices({ headers, rows }, platform) {
  const titles = headers.map(h => h.replace(/[\s·]/g, ""));
  const col = re => titles.findIndex(t => re.test(t));
  const name = col(/设备名称|逆变器名|设备别名|设备编号|^名称$|^逆变器$/);
  const sn = col(/序列号|设备编码|SN|条形码/i);
  const state = col(/运行状态|设备状态|^状态$|并网状态/);
  const model = col(/型号|设备类型/);
  const power = col(/^(?:实时|当前|交流侧?|交流输出|输出|并网|总有功|有功|瞬时|实时有功|交流有功|当前有功|并网有功)?功率(?!因数)|^Pac/i);
  const day = col(/今日发电|日发电|当日发电|今日电量|日累计电量|发电量\(日\)|日发|^Eday/i);
  const total = col(/总发电|累计发电|累计电量/);
  if ((name < 0 && sn < 0) || (power < 0 && day < 0 && state < 0)) return [];
  const unit = index => titles[index]?.match(/(?:^|[^a-z])([mk]?wh?|千瓦时?|兆瓦时?|瓦时?)(?:$|[^a-z])/i)?.[1];
  return rows.map(c => device({
    deviceName: c[name], sn: c[sn], model: c[model], statusName: c[state],
    pAc: measure(c[power], unit(power)), todayKwh: measure(c[day], unit(day)), totalKwh: measure(c[total], unit(total)),
  }, platform, true)).filter(Boolean);
}

async function tables(frame) {
  return frame.evaluate(() => {
    const clean = c => (c.innerText || c.textContent || "").trim();
    return [...document.querySelectorAll("table")].flatMap(t => {
      if (!t.offsetWidth || t.closest(".el-table__fixed,.el-table__fixed-right,.layui-table-fixed")) return [];
      const container = t.closest(".el-table,.layui-table-view,.ant-table,.bootstrap-table,.datagrid-view,.vxe-table,.ui-jqgrid");
      const head = t.querySelector("thead") || container?.querySelector("thead");
      const headerRow = head?.rows[head.rows.length - 1] || t.querySelector("tr:has(th)");
      if (!headerRow) return [];
      const headers = [...headerRow.cells].map(clean);
      const rows = [...t.querySelectorAll(":scope > tbody > tr")].filter(r => r !== headerRow && r.cells.length >= 2)
        .map(r => [...r.cells].map(clean));
      return rows.length ? [{ headers, rows }] : [];
    });
  });
}

export function observeDevices(page, platform, stationId) {
  const records = [], pending = new Set();
  async function parse(response) {
    if (!response.ok() || !["xhr","fetch"].includes(response.request().resourceType())) return;
    if (/login|captcha|alarm|fault|history|curve|report/i.test(new URL(response.url()).pathname)) return;
    if (platform === "zhihui" && /meterdetails|seriesofdevices/i.test(new URL(response.url()).pathname)) return;
    const payload = await response.json();
    if (platform === "hopewind" && !/device|inverter|plant|equipment/i.test(new URL(response.url()).pathname)) return;
    records.push(...extractDevices(payload, platform, stationId));
  }
  const handle = response => {
    const task = parse(response).catch(() => {}).finally(() => pending.delete(task));
    pending.add(task);
  };
  page.on("response", handle);
  const stop = () => page.off("response", handle);
  return {
    stop,
    async read() {
      const rows = [];
      let complete = true;
      try {
        await page.waitForLoadState("networkidle", {timeout: 4500}).catch(() => {});
        for (const frame of page.frames()) {
          const seen = new Set();
          for (let turn = 0; turn < 100; turn++) {
            const groups = await tables(frame).catch(() => []);
            const parsed = groups.flatMap(g => tableDevices(g, platform));
            if (!parsed.length) break;
            const key = JSON.stringify(parsed.map(d => [d.sn,d.name]));
            if (seen.has(key)) { complete = false; break; }
            seen.add(key);
            rows.push(...parsed);
            const next = frame.locator('.el-pagination .btn-next:visible,.ant-pagination-next:visible,.layui-laypage-next:visible,.pagination li.next:visible,.pagination .page-next:visible,.pagination-next:visible,button[aria-label="下一页"]:visible').first();
            if (!await next.count() || await next.evaluate(el => el.matches(':disabled,[disabled],[aria-disabled="true"],.disabled,.is-disabled,.ant-pagination-disabled,.layui-disabled,.l-btn-disabled'))) break;
            if (turn === 99) { complete = false; break; }
            await next.click({timeout:2500}).catch(() => { complete = false; });
            if (!complete) break;
            for (let attempt = 0; attempt < 20; attempt++) {
              await page.waitForTimeout(250);
              const current = (await tables(frame).catch(() => [])).flatMap(g => tableDevices(g, platform));
              if (current.length && JSON.stringify(current.map(d=>[d.sn,d.name])) !== key) break;
            }
          }
        }
        await Promise.all([...pending]);
        const ids = new Set(rows.flatMap(d => [d.sn, d.name]).filter(Boolean));
        const related = platform === "hopewind" && rows.length
          ? records.filter(d => ids.has(d.sn) || ids.has(d.name)) : records;
        return { devices: mergeDevices([...rows, ...related]), complete };
      } finally { stop(); }
    },
  };
}
