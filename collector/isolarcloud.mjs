// The portal puts the station name and its description in one multiline cell.
const norm = value => String(value || "").trim().replace(/\s+/g, "");
const serials = row => new Set((row.devices || []).map(d => d.sn).filter(Boolean));
const sameSize = (a,b) => a.capacityKwp > 0 && Math.abs(a.capacityKwp - b.capacityKwp) < 0.01;
const names = row => [row.name, ...(row.aliases || [])].filter(Boolean);

export function uniquePlant(stations, key) {
  const value = norm(key);
  if (!value) return null;
  const exact = stations.filter(s => norm(s.name) === value);
  const matches = exact.length ? exact : stations.filter(s => names(s).some(n => norm(n) === value));
  return matches.length === 1 ? matches[0] : null;
}

function reading(text, energy = false) {
  const match = String(text ?? "").replace(/[,\s·]/g,"").match(/^(-?\d+(?:\.\d+)?)(MWp?|kWp?|W|MWh|kWh|Wh|度|万度)?$/i);
  if (!match) return null;
  const unit = (match[2] || "").toLowerCase();
  if (energy && /^(mw|kw|w)p?$/.test(unit)) return null;
  return Number(match[1]) * (unit === "万度" ? 10000 : /^mw/.test(unit) ? 1000 : /^wh?$/.test(unit) ? 0.001 : 1);
}

export function parsePlantTable(headers,rows) {
  const find = (pattern,fallback) => {
    const i = headers.findIndex(h => pattern.test(h.replace(/\s/g,"")));
    return i < 0 ? fallback : i;
  };
  const nameCol = find(/电站名称|场站名称/,-1);
  const statusCol = find(/状态/,1);
  const capCol = find(/装机/,3);
  const powerCol = find(/^(实时|当前|有功|输出|发电)?功率/,4);
  const dayCol = find(/(当日|今日|日发电)/,5);
  if (nameCol < 0 || !headers.some(s => /装机/.test(s))) return [];
  return rows.flatMap(cells => {
    const parts = String(cells[nameCol] || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!parts.length || parts[0] === "--") return [];
    const state = cells[statusCol] || "";
    const powerKw = reading(cells[powerCol]);
    const todayKwh = reading(cells[dayCol],true);
    return [{
      name: parts[0], aliases: parts.length > 1 ? [parts.join(" ")] : [],
      capacityKwp: reading(cells[capCol]), powerKw, todayKwh,
      powerMissing: powerKw == null, energyMissing: todayKwh == null,
      status: /离线/.test(state) ? "offline" : /异常|告警|故障/.test(state) ? "warning" :
        powerKw == null ? "unknown" : powerKw > 0 ? "normal" : "standby",
      alarmCount: Number(state.match(/[(（]\s*(\d+)/)?.[1] || 0),
    }];
  });
}

// Only collapse a legacy pair when the device source and the platform summary
// corroborate a unique mapping. A shared substring alone is not evidence.
export function canonicalPlatform(platform) {
  if (platform?.id !== "isolarcloud" || !Array.isArray(platform.stations)) return platform;
  const all = platform.stations;
  if (!all.length || platform.stationTableVerified) return platform;
  const owners = all.filter(s => s.devices?.some(d => d.sn && norm(d.stationName) === norm(s.name)));
  if (!owners.length || owners.length === all.length) return platform;
  const retired = all.filter(s => !owners.includes(s));
  const candidates = retired.map(row => owners.filter(owner => {
    if (!sameSize(row,owner) || !norm(row.name).startsWith(norm(owner.name))) return false;
    if (row.id && owner.id && row.id !== owner.id) return false;
    const a = serials(row), b = serials(owner);
    if (a.size) return a.size === b.size && [...a].every(sn => b.has(sn));
    return String(row.name).trim().startsWith(owner.name + " ");
  }));
  if (candidates.some(v => v.length !== 1) || new Set(candidates.map(v => v[0])).size !== retired.length) return platform;
  const total = owners.reduce((sum,s)=>sum+Number(s.capacityKwp || 0),0);
  if (!platform.capacityKwp || Math.abs(total-platform.capacityKwp)>Math.max(5,total*0.001)) return platform;
  const stations = owners.map(s=>{
    const i=candidates.findIndex(v=>v[0]===s);
    return i<0 ? s : {...s,aliases:[...new Set([...(s.aliases || []),...names(retired[i])])]};
  });
  return { ...platform, stations, stationCount:stations.length,
    alarms: (platform.alarms || []).map(a=>({...a,station:uniquePlant(stations,a.station)?.name || a.station})) };
}

export function attachPlantDevices(stations,devices) {
  const byStation = new Map(stations.map(s=>[s,[]]));
  const assigned = new Map();
  for (const d of devices) {
    const station = uniquePlant(stations,d.stationName);
    if (!station || !d.sn) throw new Error("阳光云设备归属不唯一，已保留上次明细");
    if (assigned.has(d.sn)) {
      if (assigned.get(d.sn) !== station) throw new Error("阳光云设备跨站冲突，已保留上次明细");
      continue;
    }
    assigned.set(d.sn,station);
    byStation.get(station).push(d);
  }
  return byStation;
}

// Wait for the table contents to change, not just the highlighted page number.
export async function readDevicePages(page, total) {
  const rows = [];
  if (!Number.isInteger(total) || total < 1) throw new Error("设备总数未知");
  const seen = new Set();
  while (rows.length < total) {
    const read = () => page.locator("tbody tr:visible").evaluateAll(trs =>
      trs.filter(tr => tr.cells.length >= 7).map(tr => Array.from(tr.cells, cell => cell.innerText.trim().replace(/\s+/g," ")))
    );
    let batch;
    // During a page change Element UI can briefly show old rows mixed with the new ones.
    let previous = "";
    for (let retry = 0; retry < 32; retry++) {
      const current = await read();
      const valid = current.length && current.every(row=>row[2] && row[2]!=="--" && !seen.has(row[2]));
      const signature = valid ? JSON.stringify(current.map(row=>row[2])) : "";
      if (signature && signature===previous) { batch=current; break; }
      previous=signature;
      await page.waitForTimeout(400);
    }
    if (!batch) throw new Error("阳光云设备页重复或缺少序列号");
    for (const row of batch) seen.add(row[2]);
    rows.push(...batch);
    if (rows.length >= total) break;
    const next = page.locator(".el-pagination:visible button.btn-next:visible").first();
    if (!await next.isVisible() || !await next.isEnabled()) throw new Error("阳光云设备分页未读完");
    await next.click({timeout:5000});
  }
  if (rows.length !== total || seen.size !== total) throw new Error("阳光云设备数量不一致");
  return rows;
}
