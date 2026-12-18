import { chromium } from 'playwright-core';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { loadCredentials } from './secure-credentials.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const WORK_DIR = process.env.SOLAR_DATA_DIR || ROOT;
const SNAPSHOT = path.join(WORK_DIR, 'data', 'snapshot.json');
const RESULT = path.join(WORK_DIR, 'data', 'refresh-result.json');
const AUTH = path.join(WORK_DIR, 'auth');

await mkdir(path.join(WORK_DIR, 'data'), { recursive: true }).catch(() => {});
await mkdir(AUTH, { recursive: true }).catch(() => {});
let CREDS = {};
try { CREDS = loadCredentials().platforms; } catch (e) { console.error('[credentials]', e.message); }
const credOf = (id, field) => CREDS?.[id]?.[field] || '';

let _writeQueue = Promise.resolve();
function writeJsonAtomic(file, data) {
  const payload = JSON.stringify(data, null, 2);
  _writeQueue = _writeQueue.then(async () => {
    await mkdir(path.dirname(file), { recursive: true }).catch(() => {});
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, payload, 'utf8');
    await rename(tmp, file);
  }).catch((err) => {
    console.error(`[writeJsonAtomic] ${path.basename(file)} failed:`, err.message);
  });
  return _writeQueue;
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

async function waitUntil(checkFn, timeoutMs = 10000, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await checkFn()) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

async function attachFastRoute(ctx) {
  await ctx.route('**/*', (route) => {
    const type = route.request().resourceType();
    const url = route.request().url().toLowerCase();
    if ((type === 'image' || type === 'media' || type === 'font') && !url.includes('captcha') && !url.includes('verify') && !url.includes('code')) {
      return route.abort();
    }
    return route.continue();
  });
}
import { BROWSER_PATH } from './browser-path.mjs';
const CHROME = BROWSER_PATH;

const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const nowIso = `${today}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`;

function num(text) {
  if (text === null || text === undefined) return null;
  const n = Number(String(text).replace(/[,，\s]/g, '').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function firstMatch(text, re) {
  const m = text.match(re);
  return m ? m[1] : null;
}

function statusOf(value) {
  if (value === 1 || value === '1' || value === '在线' || value === '运行中' || value === '正常') return 'normal';
  if (value === 3 || value === '3' || value === '离线') return 'offline';
  return 'warning';
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--ignore-certificate-errors', '--disable-blink-features=AutomationControlled', '--disable-features=Translate', '--no-proxy-server'],
});

const REAL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 平台改版时选择器常失效：按候选顺序找第一个可见元素，命中非首选时打日志，便于事后补候选。
async function pickLocator(page, selectors, { timeout = 8000 } = {}) {
  const deadline = Date.now() + timeout;
  let round = 0;
  while (Date.now() < deadline) {
    for (let i = 0; i < selectors.length; i++) {
      const sel = selectors[i];
      const loc = page.locator(sel).first();
      try {
        if (await loc.isVisible({ timeout: 400 })) {
          if (i > 0) console.log(`[selector] fallback #${i + 1} -> ${sel}`);
          return loc;
        }
      } catch { }
    }
    round++;
    await page.waitForTimeout(250);
  }
  return null;
}

async function fillFirst(page, selectors, value, label) {
  const loc = await pickLocator(page, selectors);
  if (!loc) throw new Error(`${label}输入框未找到（候选 ${selectors.length} 个）`);
  await loc.fill(value);
}

async function clickFirst(page, selectors, label) {
  const loc = await pickLocator(page, selectors);
  if (!loc) throw new Error(`${label}按钮未找到（候选 ${selectors.length} 个）`);
  await loc.click();
}

async function ensureChecked(locator) {
  try {
    if (!(await locator.isVisible().catch(() => false))) return false;
    const already = await locator.evaluate((el) => {
      if (el.tagName === 'INPUT' && el.type === 'checkbox') return Boolean(el.checked);
      const cls = String(el.className || '');
      if (/\b(is-checked|ant-checkbox-checked|checked)\b/.test(cls)) return true;
      const inner = el.querySelector('input[type="checkbox"]');
      if (inner) return Boolean(inner.checked);
      return false;
    }).catch(() => false);
    if (!already) {
      await locator.click({ force: true }).catch(() => {});
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function normStationKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/项目|分布式光伏|分布式|光伏|电站|场站|有限公司|有限责任公司|股份有限公司|公司/g, '')
    .replace(/[\s\-_.·]/g, '');
}

function sameStationName(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const x = normStationKey(a);
  const y = normStationKey(b);
  return Boolean(x && y && (x === y || (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x)))));
}

async function newPage(platformId, { state = true, fastRoute = true, userAgent = null } = {}) {
  const options = {
    viewport: { width: 1600, height: 1000 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    ignoreHTTPSErrors: true,
    userAgent: userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  };
  if (state) {
    try { await readFile(path.join(AUTH, `${platformId}.json`)); options.storageState = path.join(AUTH, `${platformId}.json`); } catch {}
  }
  const ctx = await browser.newContext(options);
  if (fastRoute) await attachFastRoute(ctx);
  const page = await ctx.newPage();
  return { ctx, page };
}

async function attachHuaweiDevices(page, stations, stationListPayload) {
  const list = stationListPayload?.data?.list || stationListPayload?.data || stationListPayload?.list;
  if (!Array.isArray(list)) return;
  const dnByName = new Map();
  for (const item of list) {
    const name = item.name || item.plantName || item.stationName;
    const dn = item.dn || item.plantDn || item.stationDn;
    if (name && dn) dnByName.set(name, dn);
  }
  // 按站顺序 + 每站 3 并发，避免华为后台限流导致随机几台逆变器返回空数据被误判离线
  for (const station of stations) {
    const stationDn = dnByName.get(station.name);
    if (!stationDn) continue;
    const listJson = await page.evaluate(async (dn) => {
      const qs = new URLSearchParams({
        'conditionParams.checkShareStationDn': dn,
        'conditionParams.parentDn': dn,
        'conditionParams.curPage': '1',
        'conditionParams.recordperpage': '100',
        'conditionParams.signals': '50009,50010,50012,50013',
        'conditionParams.sortType': 'BY_DEVICE_NAME',
        'conditionParams.noIncludeMocIds': '20859,20860',
        'conditionParams.maintenance': 'false',
      });
      const res = await fetch('/rest/neteco/web/config/device/v1/device-list?' + qs.toString(), { credentials: 'include' });
      return res.ok ? res.json() : null;
    }, stationDn).catch(() => null);
    const inverters = (listJson?.data || []).filter((d) => d.mocId === 20822 || /逆变器/.test(d.mocTypeName || ''));
    const devices = (await mapConcurrent(inverters.filter((i) => i.dn), 3, async (inv) => {
      let rt = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        rt = await page.evaluate(async (dn) => {
          const res = await fetch('/rest/pvms/web/device/v1/device-realtime-data?deviceDn=' + encodeURIComponent(dn) + '&displayAccessModel=true', { credentials: 'include' });
          return res.ok ? res.json() : null;
        }, inv.dn).catch(() => null);
        if (Array.isArray(rt?.data) && rt.data.length > 0) break;
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
      const signals = {};
      for (const group of (rt?.data || [])) for (const sig of (group?.signals || [])) if (sig?.id != null) signals[sig.id] = sig;
      const val = (id) => {
        const v = signals[id]?.value;
        return v !== null && v !== undefined && String(v).trim() !== '' ? v : signals[id]?.realValue ?? null;
      };
      const rawStatus = String(val(10025) || '').trim();
      const fallbackStatus = String(inv.deviceStatus || '').trim();
      const effectiveStatus = rawStatus || fallbackStatus;
      let status = 'normal';
      if (/离线|断连|未连接|通讯中断/.test(effectiveStatus) || inv.status === 0 || inv.status === '0') {
        status = 'offline';
      } else if (/并网|运行|发电|在线/.test(effectiveStatus)) {
        status = 'normal';
      } else if (/待机|休眠|关机|未发电|初始化/.test(effectiveStatus)) {
        status = 'standby';
      } else if (effectiveStatus) {
        status = 'warning';
      } else {
        // 实时接口重试 3 次仍无数据，不盲目判为离线，标记待确认
        status = 'warning';
      }
      const latest = Math.max(0, ...Object.values(signals).map((sig) => Number(sig?.latestTime) || 0));
      const updatedAt = latest ? new Date(latest * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') + '+08:00' : null;
      const pv = inv.paramValues || {};
      return {
        name: inv.name || inv.originName || '逆变器',
        sn: pv['50012'] || inv.sn || null,
        model: pv['50009'] || inv.model || null,
        status,
        runStatus: effectiveStatus || '接口限流未返回实时状态',
        pAc: num(val(10018)),
        todayKwh: num(val(10032)),
        totalKwh: num(val(10029)),
        temp: num(val(10023)),
        updatedAt,
      };
    })).filter(Boolean);
    if (devices.length) station.devices = devices;
  }
}

async function collectHuawei() {
  const { ctx, page } = await newPage('huawei');
  let stationListPayload = null;
  page.on('response', async (response) => {
    if (response.url().includes('/station/v1/station/station-list')) {
      try { stationListPayload = await response.json(); } catch {}
    }
  });
  try {
    const huaweiEntries = [
      'https://cn.fusionsolar.huawei.com/unisso/login.action',
      'https://cn.fusionsolar.huawei.com/',
      'https://pvms01cn.fusionsolar.huawei.com/',
    ];
    let huaweiLoaded = false;
    let lastNavErr = null;
    for (const entryUrl of huaweiEntries) {
      try {
        await page.goto(entryUrl, { waitUntil: 'domcontentloaded', timeout: 22000 });
        huaweiLoaded = true;
        break;
      } catch (e) {
        lastNavErr = e;
        console.log(`[huawei] entry ${entryUrl} failed: ${String(e?.message || e).split('\n')[0]}`);
      }
    }
    if (!huaweiLoaded) {
      const msg = String(lastNavErr?.message || lastNavErr || '华为入口无法访问').replace(/\x1b\[[0-9;]*m/g, '');
      if (/ERR_NAME_NOT_RESOLVED/i.test(msg)) {
        throw new Error('华为域名 DNS 解析失败（cn.fusionsolar.huawei.com），请检查本机网络/DNS 或代理设置后重试');
      }
      throw new Error(msg.slice(0, 220));
    }
    await waitUntil(async () => {
      if (stationListPayload) return true;
      if (page.url().includes('login.action')) return await page.locator('#username').isVisible().catch(() => false);
      const t = await page.locator('body').innerText().catch(() => '');
      return t.includes('正常电站');
    }, 4500);
    if (page.url().includes('login.action')) {
      await page.fill('#username', credOf('huawei', 'username'));
      await page.fill('#value', credOf('huawei', 'password'));
      await page.locator('#value').press('Enter');
      await waitUntil(async () => {
        if (page.url().includes('login.action')) return false;
        if (stationListPayload) return true;
        const t = await page.locator('body').innerText().catch(() => '');
        return t.includes('正常电站');
      }, 14000);
    }
    if (page.url().includes('login.action')) throw new Error('华为登录未完成');
    await ctx.storageState({ path: path.join(AUTH, 'huawei.json') }).catch(() => {});
    for (const label of ['取消', '知道了', '稍后再说']) {
      const el = page.getByText(label, { exact: true }).first();
      if (await el.isVisible().catch(() => false)) await el.click().catch(() => {});
    }
    const text = await page.locator('body').innerText();
    const normalCount = num(firstMatch(text, /(\d+)\s*正常电站/)) ?? 0;
    const faultCount = num(firstMatch(text, /(\d+)\s*故障电站/)) ?? 0;
    const offlineCount = num(firstMatch(text, /(\d+)\s*断连电站/)) ?? 0;
    const powerKw = num(firstMatch(text, /([\d,.]+)\s*\n\s*kW\s*\n\s*当前功率/)) ?? num(firstMatch(text, /当前功率[\s\S]{0,40}?([\d,.]+)\s*kW/));
    const todayKwh = num(firstMatch(text, /([\d,.]+)\s*\n\s*度\s*\n\s*当日发电量/)) ?? num(firstMatch(text, /当日发电量[\s\S]{0,40}?([\d,.]+)\s*度/));
    const alarmCount = ['紧急告警', '重要告警', '次要告警', '提示告警'].reduce((sum, label) => sum + (num(firstMatch(text, new RegExp(`(\\d+)\\s*${label}`))) ?? 0), 0);

    const rows = await page.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => Array.from(tr.cells).map((td) => (td.innerText || '').replace(/\s+/g, ' ').trim())));
    const heads = await page.locator('thead th').evaluateAll((ths) => ths.map((th) => (th.innerText || '').replace(/\s+/g, ' ').trim()));
    const col = (label) => heads.findIndex((h) => h.includes(label));
    const idxName = col('电站名称');
    const idxCap = col('组串总容量');
    const idxPower = col('当前功率');
    const idxToday = col('当日发电量');
    const parsed = [];
    for (const cells of rows) {
      const name = idxName >= 0 ? cells[idxName] : '';
      if (!name || !cells.some((c) => c === '中国')) continue;
      parsed.push({
        name,
        status: 'normal',
        capacityKwp: num(cells[idxCap]),
        powerKw: num(cells[idxPower]),
        todayKwh: num(cells[idxToday]),
        alarmCount: 0,
      });
    }
    const old = snapshot.platforms.find((p) => p.id === 'huawei') || { id: 'huawei', name: '华为智能光伏', short: '华为', stations: [], capacityKwp: 0, powerKw: 0, todayKwh: 0 };
    const stations = parsed.length ? parsed : old.stations.map((s) => ({ ...s }));
    const payloadList = stationListPayload?.data?.list || stationListPayload?.data || stationListPayload?.list;
    let matchedFromPayload = false;
    if (Array.isArray(payloadList) && payloadList.length) {
      for (const station of stations) {
        const hit = payloadList.find((it) => sameStationName(it.name || it.plantName || it.stationName, station.name));
        if (!hit) continue;
        matchedFromPayload = true;
        const link = Number(hit.stationLinkStatus ?? hit.linkStatus ?? hit.status);
        const aCnt = Number(hit.alarmCount ?? hit.faultCount ?? 0) || 0;
        station.alarmCount = aCnt;
        if (link === 1) station.status = 'offline';
        else if (link === 2 || aCnt > 0) station.status = 'warning';
        else station.status = 'normal';
      }
    }
    if (!matchedFromPayload) {
      let faultLeft = faultCount;
      let offlineLeft = offlineCount;
      for (const station of stations) {
        if (faultLeft > 0) { station.status = 'warning'; faultLeft -= 1; }
        else if (offlineLeft > 0) { station.status = 'offline'; offlineLeft -= 1; }
        else station.status = 'normal';
      }
    }
    await attachHuaweiDevices(page, stations, stationListPayload);
    return {
      ...old,
      lastUpdated: nowIso,
      fetchStatus: 'live',
      capacityKwp: stations.reduce((sum, s) => sum + (s.capacityKwp || 0), 0) || old.capacityKwp,
      powerKw: stations.reduce((sum, s) => sum + (s.powerKw || 0), 0),
      todayKwh: stations.reduce((sum, s) => sum + (s.todayKwh || 0), 0),
      stationCount: normalCount + faultCount + offlineCount || stations.length,
      normalCount: normalCount || stations.filter((s) => s.status === 'normal').length,
      warningCount: faultCount,
      offlineCount,
      alarmCount,
      alarms: stations
        .filter((s) => s.status === 'warning' || s.status === 'offline' || (s.devices || []).some((d) => d.status === 'warning' || d.status === 'offline'))
        .map((s) => {
          const badDevs = (s.devices || []).filter((d) => d.status === 'warning' || d.status === 'offline');
          return {
            platform: '华为智能光伏',
            station: s.name,
            device: badDevs.length ? badDevs.slice(0, 3).map((d) => d.name).join('、') : '华为监控终端',
            level: s.status === 'offline' ? 'offline' : 'warning',
            title: s.status === 'offline' ? '电站断连/离线' : '电站存在运行告警',
            detail: badDevs.length ? `异常逆变器：${badDevs.map((d) => `${d.name}(${d.runStatus || d.status})`).slice(0, 5).join('；')}` : `平台统计告警 ${alarmCount} 条`,
            time: nowIso,
            status: '待处理',
          };
        }),
      stations,
    };
  } finally { await ctx.close(); }
}

async function collectGrowatt() {
  const { ctx, page } = await newPage('growatt', { state: false, fastRoute: false, userAgent: REAL_UA });
  try {
    let listPayload = null;
    let totalPayload = null;
    page.on('response', async (response) => {
      const url = response.url();
      if (url.includes('/selectPlant/getPlantList')) { try { listPayload = await response.json(); } catch {} }
      if (url.includes('/selectPlant/getPlantTotal')) { try { totalPayload = await response.json(); } catch {} }
    });
    await page.goto('https://server-cn.growatt.com/login', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.locator('#val_loginAccount').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    await page.locator('button.tip_btn').click().catch(() => {});
    await fillFirst(page, [
      '#val_loginAccount',
      'input[name="userName"]',
      'input[placeholder*="账号"]',
      'input[placeholder*="用户名"]',
    ], credOf('growatt', 'username'), '古瑞瓦特账号');
    await fillFirst(page, [
      '#val_loginPwd',
      'input[type="password"]',
      'input[placeholder*="密码"]',
    ], credOf('growatt', 'password'), '古瑞瓦特密码');
    await page.locator('.loginB').click();
    await waitUntil(() => Boolean(listPayload), 18000);
    if (!listPayload) {
      if (page.url().includes('/login')) {
        await page.goto('https://server-cn.growatt.com/selectPlant', { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
        await page.waitForTimeout(2000);
      }
      listPayload = await page.evaluate(async () => {
        const res = await fetch('/selectPlant/getPlantList', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: 'currPage=1&pageSize=50' });
        return res.ok ? res.json() : null;
      }).catch(() => null);
    }
    if (!listPayload || !Array.isArray(listPayload.datas)) {
      const bodySnippet = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120);
      if (/密码错误|用户名|账号不存在|验证码/.test(bodySnippet)) {
        throw new Error(`古瑞瓦特登录校验未通过：${bodySnippet}`);
      }
      throw new Error('古瑞瓦特电站列表读取失败（可能登录超时或网络波动，请重试）');
    }
    const stations = listPayload.datas.map((d) => ({
      name: d.plantName,
      status: (num(d.onlineNum) || 0) > 0 ? 'normal' : 'offline',
      capacityKwp: num(d.nominalPower) || null,
      powerKw: num(d.currentPac),
      todayKwh: num(d.eToday),
      alarmCount: 0,
    }));
    for (const station of stations) {
      const meta = listPayload.datas.find((d) => d.plantName === station.name);
      if (!meta?.id) continue;
      try {
        await page.goto('https://server-cn.growatt.com/selectPlant', { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(4000);
        const clicked = await page.getByText(station.name, { exact: true }).first()
          .click({ force: true, timeout: 6000 }).then(() => true).catch(() => false);
        if (!clicked) {
          console.log('growatt select fallback', station.name);
          await ctx.addCookies([{ name: 'b2SelectedPlantId', value: String(meta.id), domain: 'server-cn.growatt.com', path: '/' }]);
        }
        await page.waitForTimeout(3000);
        await page.goto('https://server-cn.growatt.com/plantbC/plantDevice/getInvPage', { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(5000);
        await page.waitForFunction(() => Array.from(document.querySelectorAll('tbody tr')).some((tr) => tr.offsetParent !== null && tr.querySelectorAll('td').length >= 10), null, { timeout: 12000 }).catch(() => {});
        await page.waitForTimeout(800);
        const rows = await page.locator('tbody tr').evaluateAll((trs) => trs.filter((tr) => tr.offsetParent !== null).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.innerText || '').replace(/\s+/g, ' ').trim())));
        station.devices = rows.filter((cells) => cells.length >= 15 && cells[1] && cells[5]).map((c) => ({
          name: c[3] || c[1],
          sn: c[1],
          model: c[5],
          status: c[2].includes('离线') ? 'offline' : /告警|故障|异常/.test(c[2]) ? 'warning' : /待机|等待|休眠/.test(c[2]) ? 'standby' : ((Number(String(c[6]).replace(/[^\d.]/g, '')) || 0) > 0 ? 'normal' : 'standby'),
          runStatus: c[2] || '并网运行',
          pAc: (Number(String(c[6]).replace(/[^\d.]/g, '')) || 0) / 1000,
          todayKwh: Number(String(c[9]).replace(/[^\d.]/g, '')) || 0,
          totalKwh: Number(String(c[11]).replace(/[^\d.]/g, '')) || 0,
          temp: null,
          updatedAt: c[14] || null,
        }));
        if (station.devices.length) station.deviceUpdatedAt = station.devices[0].updatedAt;
        if (!station.devices.length) {
          const trCount = await page.locator('tbody tr').count().catch(() => -1);
          const cookie = (await ctx.cookies()).find((c) => c.name === 'b2SelectedPlantId')?.value || '';
          const head = (await page.locator('body').innerText().catch(() => '')).slice(0, 160).replace(/\s+/g, '|');
          console.log('growatt devices empty', station.name, 'url=', page.url(), 'tr=', trCount, 'cookie=', cookie, 'body=', head);
        }
      } catch (error) { console.log('growatt devices', station.name, error.message); }
    }
    const old = snapshot.platforms.find((p) => p.id === 'growatt') || { id: 'growatt', name: '古瑞瓦特', short: '古瑞瓦特', stations: [], capacityKwp: 0, powerKw: 0, todayKwh: 0 };
    const total = totalPayload?.obj || {};
    return {
      ...old,
      lastUpdated: nowIso,
      fetchStatus: 'live',
      capacityKwp: num(total.nominalPower) || old.capacityKwp,
      powerKw: stations.reduce((sum, s) => sum + (s.powerKw || 0), 0),
      todayKwh: stations.reduce((sum, s) => sum + (s.todayKwh || 0), 0),
      stationCount: stations.length,
      normalCount: stations.filter((s) => s.status === 'normal').length,
      warningCount: stations.filter((s) => s.status === 'warning').length,
      offlineCount: stations.filter((s) => s.status === 'offline').length,
      alarmCount: stations.reduce((sum, s) => sum + (s.devices || []).filter((d) => d.status === 'warning' || d.status === 'offline').length, 0),
      alarms: stations
        .filter((s) => s.status === 'warning' || s.status === 'offline' || (s.devices || []).some((d) => d.status === 'warning' || d.status === 'offline'))
        .map((s) => {
          const badDevs = (s.devices || []).filter((d) => d.status === 'warning' || d.status === 'offline');
          return {
            platform: '古瑞瓦特',
            station: s.name,
            device: badDevs.length ? badDevs.slice(0, 3).map((d) => d.name).join('、') : '古瑞瓦特逆变器',
            level: s.status === 'offline' ? 'offline' : 'warning',
            title: s.status === 'offline' ? '电站离线' : '设备存在告警/离线',
            detail: badDevs.length ? `异常设备：${badDevs.map((d) => `${d.name}(${d.runStatus || d.status})`).slice(0, 5).join('；')}` : '请核查古瑞瓦特平台告警明细',
            time: nowIso,
            status: '待处理',
          };
        }),
      stations,
    };
  } finally { await ctx.close(); }
}

async function collectIsolarcloud() {
  let { ctx, page } = await newPage('isolarcloud', { state: false, fastRoute: false, userAgent: REAL_UA });
  let edgeBrowser = null;
  try {
    const gotoIsolar = async () => {
      const first = 'https://web3.isolarcloud.com.cn/?lang=zh_CN';
      const second = 'https://www.isolarcloud.com/?lang=zh_CN';
      try {
        await page.goto(first, { waitUntil: 'domcontentloaded', timeout: 30000 });
        console.log(`[isolar] loaded ${first} -> ${page.url()}`);
        return;
      } catch (err) {
        if (!/ERR_BLOCKED_BY_CLIENT|ERR_FAILED|ERR_TIMED_OUT|Timeout|chrome-error/i.test(String(err?.message || err))) throw err;
        console.log(`[isolar] first goto failed: ${String(err?.message || err).split('\n')[0]}`);
      }
      await ctx.close().catch(() => {});
      ({ ctx, page } = await newPage('isolarcloud', { state: false, fastRoute: false, userAgent: REAL_UA }));
      try {
        await page.goto(second, { waitUntil: 'domcontentloaded', timeout: 30000 });
        console.log(`[isolar] fallback loaded ${second} -> ${page.url()}`);
      } catch (err) {
        console.log(`[isolar] fallback failed: ${String(err?.message || err).split('\n')[0]}`);
        throw new Error(`阳光云被浏览器/网络策略拦截（ERR_BLOCKED_BY_CLIENT），请检查安全软件、扩展或网络白名单`);
      }
    };
    try {
      await gotoIsolar();
    } catch (err) {
      console.log(`[isolar] Chrome fallback failed; trying Edge: ${String(err?.message || err)}`);
      await ctx.close().catch(() => {});
      edgeBrowser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--ignore-certificate-errors', '--disable-blink-features=AutomationControlled', '--disable-features=Translate'] });
      ctx = await edgeBrowser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', ignoreHTTPSErrors: true, userAgent: REAL_UA });
      page = await ctx.newPage();
      await page.goto('https://www.isolarcloud.com/?lang=zh_CN', { waitUntil: 'domcontentloaded', timeout: 30000 });
      console.log(`[isolar] Edge loaded -> ${page.url()}`);
    }
    await page.locator('input[placeholder="账号"]').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    // 阳光云会把国内账号重定向到国际站（web3...com.hk）；优先点“服务器站点”切回中国站。
    // 站点选择器缺失或国际站不可达时，直接改走中国站入口，避免拿国内账号登录国际网关。
    if (page.url().includes('isolarcloud.com.hk')) {
      const site = page.locator('input[placeholder="服务器站点"]');
      let switched = false;
      try {
        await site.first().waitFor({ state: 'visible', timeout: 8000 });
        await site.first().click();
        await page.waitForTimeout(800);
        const cn = page.getByText('中国站', { exact: true }).first();
        if (await cn.count().catch(() => 0)) {
          await cn.click({ force: true }).catch(() => {});
          await waitUntil(async () => page.url().includes('isolarcloud.com.cn') || !page.url().includes('isolarcloud.com.hk'), 10000).catch(() => {});
          switched = !page.url().includes('isolarcloud.com.hk');
          console.log(`[isolar] switched site -> ${page.url()}`);
        }
      } catch (err) {
        console.log(`[isolar] site switch skipped: ${String(err?.message || err).split('\n')[0]}`);
      }
      if (!switched) {
        const cnUrl = 'https://web3.isolarcloud.com.cn/?lang=zh_CN';
        console.log(`[isolar] site selector unavailable, goto ${cnUrl}`);
        await page.goto(cnUrl, { waitUntil: 'domcontentloaded', timeout: 30000 })
          .catch((err) => console.log(`[isolar] cn goto failed: ${String(err?.message || err).split('\n')[0]}`));
        await waitUntil(async () => !page.url().includes('isolarcloud.com.hk'), 8000).catch(() => {});
        console.log(`[isolar] cn page -> ${page.url()}`);
      }
      await page.locator('input[placeholder="账号"]').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    }
    await page.locator('button:has-text("是的，我同意")').click().catch(() => {});
    await fillFirst(page, [
      'input[placeholder="账号"]',
      'input[placeholder="用户名"]',
      'input[name="username"]',
      '#username',
    ], credOf('isolarcloud', 'username'), '阳光云账号');
    await fillFirst(page, [
      'input[placeholder="密码"]',
      'input[type="password"]',
      'input[name="password"]',
      '#password',
    ], credOf('isolarcloud', 'password'), '阳光云密码');
    await page.locator('label:has-text("我已阅读并同意隐私政策")').last().click({ force: true }).catch(() => {});
    await page.locator('button:has-text("登录")').filter({ visible: true }).last().click();
    await waitUntil(async () => {
      if (page.url().includes('#/login')) return false;
      const t = await page.locator('body').innerText().catch(() => '');
      return t.includes('装机功率') && t.includes('当日发电');
    }, 18000);
    if (page.url().includes('#/login')) throw new Error('阳光云登录未完成');
    const dashText = await page.locator('body').innerText();
    await page.getByText('电站', { exact: true }).first().click({ timeout: 8000 }).catch(() => {});
    await waitUntil(async () => {
      const t = await page.locator('body').innerText().catch(() => '');
      const hasCount = /正常\s*（\d+）/.test(t) || /异常\s*（\d+）/.test(t);
      const visRows = await page.locator('.el-table__body tbody tr, table tbody tr').evaluateAll((trs) =>
        trs.filter((tr) => tr.offsetParent !== null && /(MWp|kWp|MW|kW|正常|故障|告警|离线)/.test(tr.innerText || '')).length
      ).catch(() => 0);
      return hasCount && visRows > 0;
    }, 12000);
    const text = await page.locator('body').innerText();
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    const old = snapshot.platforms.find((p) => p.id === 'isolarcloud') || { id: 'isolarcloud', name: '阳光云', short: '阳光云', stations: [], capacityKwp: 0, powerKw: 0, todayKwh: 0, warningCount: 0, normalCount: 0, offlineCount: 0, note: '' };
    const warningCount = num(firstMatch(text, /异常（(\d+)）/)) ?? num(firstMatch(text, /异常\s*（(\d+)）/)) ?? old.warningCount;
    const normalCount = num(firstMatch(text, /正常（(\d+)）/)) ?? old.normalCount;
    const offlineCount = num(firstMatch(text, /离线（(\d+)）/)) ?? old.offlineCount;
    const capacityKwp = (num(firstMatch(dashText, /装机功率 \(MWp\)\s*\n?\s*([\d,.]+)/)) ?? 0) * 1000 || old.capacityKwp;
    const powerKw = (num(firstMatch(dashText, /实时功率 \(MW\)\s*\n?\s*([\d,.]+)/)) ?? 0) * 1000 || old.powerKw;
    const todayKwh = num(firstMatch(dashText, /当日发电 \(度\)\s*\n?\s*([\d,.]+)/)) ?? old.todayKwh;
    const alarmBlock = dashText.slice(Math.max(0, dashText.indexOf('故障告警')), dashText.indexOf('故障告警') + 120);
    const alarmNumbers = (alarmBlock.match(/\d+/g) || []).map(Number);
    const faultCount = Number.isFinite(alarmNumbers[0]) ? alarmNumbers[0] : 30;
    const alarmWarn = Number.isFinite(alarmNumbers[1]) ? alarmNumbers[1] : 3;
    let seedStations = Array.isArray(old.stations) ? old.stations : [];
    if (!seedStations.length) {
      const discovered = [];
      // 优先直接解析可见的电站表格行，避免冷启动时行序变化导致 0 站
      const tableRows = await page.locator('.el-table__body tbody tr, table tbody tr').evaluateAll((trs) =>
        trs
          .filter((tr) => tr.offsetParent !== null)
          .map((tr) => Array.from(tr.cells || []).map((td) => (td.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean))
      ).catch(() => []);
      for (const cells of tableRows) {
        const joined = cells.join(' ');
        if (!/(MWp|kWp|MW|kW|正常|故障|告警|离线)/.test(joined)) continue;
        if (/^日\s*一\s*二/.test(joined) || /^\d{6,}$/.test(joined.replace(/\s+/g, ''))) continue;
        const candName = cells.find((c) => c.length >= 2 && !/^(正常|故障|告警|离线|待机|并网|已并网|--|\d+\.?\d*\s*(kW|MW|kWp|MWp|kWh|MWh|度|%)?)$/.test(c)) || '';
        if (!candName || discovered.some((x) => x.name === candName)) continue;
        const stStatus = /离线/.test(joined) ? 'offline' : /故障|告警|异常/.test(joined) ? 'warning' : 'normal';
        const capM = joined.match(/([\d,.]+)\s*(MWp|kWp)/i);
        const powM = joined.match(/([\d,.]+)\s*(MW|kW)(?!p|h)/i);
        const kwhM = joined.match(/([\d,.]+)\s*(MWh|kWh|度)/i);
        discovered.push({
          name: candName,
          status: stStatus,
          alarmCount: 0,
          capacityKwp: capM ? (num(capM[1]) || 0) * (/mwp/i.test(capM[2]) ? 1000 : 1) : 0,
          powerKw: powM ? (num(powM[1]) || 0) * (/^mw$/i.test(powM[2]) ? 1000 : 1) : 0,
          todayKwh: kwhM ? (num(kwhM[1]) || 0) * (/mwh/i.test(kwhM[2]) ? 1000 : 1) : 0,
        });
      }
      if (!discovered.length) {
        for (let i = 0; i < lines.length; i += 1) {
          const stWord = lines[i];
          if (stWord === '正常' || stWord === '故障' || stWord === '告警' || stWord === '离线') {
            const candName = lines[i - 2] || lines[i - 1] || '';
            if (candName && candName.length >= 2 && !/^(正常|故障|告警|离线|电站名称|全部|状态)$/.test(candName) && !discovered.some((x) => x.name === candName)) {
              discovered.push({ name: candName, status: 'normal', alarmCount: 0, capacityKwp: 0, powerKw: 0, todayKwh: 0 });
            }
          }
        }
      }
      seedStations = discovered;
      console.log(`[isolar] cold-start discovered ${seedStations.length} stations`);
    }
    const stations = seedStations.map((station) => {
      const idx = lines.findIndex((line) => line === station.name || (line.startsWith(station.name) && line.length <= station.name.length + 2));
      let status = station.status;
      let alarmCount = station.alarmCount;
      let capacityKwp = station.capacityKwp;
      let powerKw = station.powerKw;
      let todayKwh = station.todayKwh;
      if (idx >= 0) {
        let cursor = idx + 2;
        if (lines[cursor] === '正常' || lines[cursor] === '故障' || lines[cursor] === '告警' || lines[cursor] === '离线') {
          status = lines[cursor] === '离线' ? 'offline' : lines[cursor] === '正常' ? 'normal' : 'warning';
          const countMatch = (lines[cursor + 1] || '').match(/^\((\d+)\)$/);
          if (countMatch) alarmCount = Number(countMatch[1]);
          cursor += countMatch ? 2 : 1;
          const capText = lines[cursor + 1] || '';
          const powerText = lines[cursor + 2] || '';
          const todayText = lines[cursor + 3] || '';
          if (/MWp|kWp/.test(capText)) capacityKwp = num(capText) * (/MWp/.test(capText) ? 1000 : 1);
          if (/MW|kW/.test(powerText) && !/^--/.test(powerText)) powerKw = num(powerText) * (/MW(?!p)/.test(powerText) ? 1000 : 1);
          if (/度|MWh|kWh/.test(todayText) && !/^--/.test(todayText)) todayKwh = num(todayText) * (/MWh/.test(todayText) ? 1000 : 1);
        }
      }
      return { ...station, status, alarmCount, capacityKwp, powerKw, todayKwh };
    });
    let faultDetails = [];
    let faultTotal = 0;
    try {
      await page.getByText('设备', { exact: true }).first().click({ timeout: 8000 });
      await page.waitForTimeout(2500);
      try {
        const deviceText = await page.locator('body').innerText();
        const deviceTotal = Number(firstMatch(deviceText, /共\s*(\d+)\s*条/)) || 0;
        const devicePages = deviceTotal > 0 ? Math.ceil(deviceTotal / 20) : 1;
        const rawDevices = [];
        let prevFirstSig = '';
        for (let pageNo = 1; pageNo <= Math.min(devicePages, 15); pageNo += 1) {
          if (pageNo > 1) {
            const pager = page.locator('.el-pager li.number').filter({ hasText: new RegExp(`^\\s*${pageNo}\\s*$`) }).first();
            if (await pager.count()) await pager.click().catch(() => {});
            else await page.locator('.btn-next:not([disabled])').first().click().catch(() => {});
            await waitUntil(async () => {
              const firstTxt = await page.locator('tbody tr').first().innerText().catch(() => '');
              const sig = firstTxt.replace(/\s+/g, ' ').trim().slice(0, 80);
              return Boolean(sig && sig !== prevFirstSig);
            }, 5000);
            await page.waitForTimeout(600);
          }
          const pageRows = await page.locator('tbody tr').evaluateAll((trs) => trs.filter((tr) => tr.offsetParent !== null).map((tr) => Array.from(tr.cells).map((td) => (td.innerText || '').replace(/\s+/g, ' ').trim())));
          if (pageRows.length) prevFirstSig = pageRows[0].join(' ').slice(0, 80);
          rawDevices.push(...pageRows);
        }
        const seenSn = new Set();
        const devices = rawDevices.filter((c) => c.length >= 7 && c[0] && c[2]).map((c) => {
          const statusText = c[3] || '';
          const powerText = c[5] || '';
          const pVal = /kW/i.test(powerText) ? (num(powerText) || 0) : (num(powerText) || 0) / 1000;
          const isOff = /离线|断连/.test(statusText);
          const isWarn = /故障|告警|异常/.test(statusText);
          const isStandby = /待机|休眠|停机/.test(statusText) || (!isOff && !isWarn && pVal <= 0);
          return {
            name: c[0],
            model: c[1],
            sn: c[2],
            status: isOff ? 'offline' : isWarn ? 'warning' : isStandby ? 'standby' : 'normal',
            runStatus: statusText || (isOff ? '离线' : isWarn ? '告警' : isStandby ? '待机' : '运行中'),
            pAc: pVal,
            todayKwh: num(c[4]) || 0,
            totalKwh: null,
            temp: null,
            stationName: c[6] || '',
            updatedAt: nowIso,
          };
        }).filter((d) => {
          const k = `${d.sn}|${d.name}`;
          if (seenSn.has(k)) return false;
          seenSn.add(k);
          return true;
        });
        // 若冷启动阶段电站页未解析出站点，但设备列表已抓到所属电站，则自动按电站聚合并补齐
        if (devices.length) {
          const byStation = new Map();
          for (const d of devices) {
            if (!d.stationName) continue;
            if (!byStation.has(d.stationName)) byStation.set(d.stationName, []);
            byStation.get(d.stationName).push(d);
          }
          for (const [sName, sDevs] of byStation.entries()) {
            if (!stations.some((s) => s.name === sName)) {
              const allOff = sDevs.every((d) => d.status === 'offline');
              const anyWarn = sDevs.some((d) => d.status === 'warning' || d.status === 'offline');
              stations.push({
                name: sName,
                status: allOff ? 'offline' : anyWarn ? 'warning' : 'normal',
                alarmCount: 0,
                capacityKwp: 0,
                powerKw: Number(sDevs.reduce((acc, d) => acc + (Number(d.pAc) || 0), 0).toFixed(2)),
                todayKwh: Number(sDevs.reduce((acc, d) => acc + (Number(d.todayKwh) || 0), 0).toFixed(2)),
                devices: sDevs,
                deviceUpdatedAt: nowIso,
              });
            }
          }
        }
        stations.forEach((station) => {
          const matched = devices.filter((d) => sameStationName(d.stationName, station.name));
          // 页面改版或翻页抖动导致明细解析为空/严重缩水时保留上一轮更完整的设备清单
          const prevLen = Array.isArray(station.devices) ? station.devices.length : 0;
          if (matched.length && (prevLen === 0 || matched.length >= Math.floor(prevLen * 0.6))) {
            station.devices = matched;
            station.deviceUpdatedAt = nowIso;
          }
        });
      } catch (err) {
        console.log('isolarcloud devices', err.message);
      }
      await page.getByText('故障列表', { exact: true }).first().click({ timeout: 8000 });
      await page.waitForTimeout(3500);
      const faultText = await page.locator('body').innerText();
      faultTotal = Number(firstMatch(faultText, /共\s*(\d+)\s*条/)) || 0;
      const pages = faultTotal > 0 ? Math.ceil(faultTotal / 20) : 1;
      const rows = [];
      for (let pageNo = 1; pageNo <= Math.min(pages, 10); pageNo += 1) {
        if (pageNo > 1) {
          const pager = page.locator('.el-pager li.number').filter({ hasText: new RegExp(`^\\s*${pageNo}\\s*$`) }).first();
          if (await pager.count()) await pager.click();
          else await page.locator('.btn-next').click();
          await page.waitForTimeout(1800);
        }
        const pageRows = await page.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => Array.from(tr.cells).map((td) => (td.innerText || '').replace(/\s+/g, ' ').trim())));
        rows.push(...pageRows);
      }
      const faultHeaders = await page.locator('thead th').evaluateAll((ths) =>
        ths.map((th) => (th.innerText || '').replace(/\s+/g, '').trim())
      ).catch(() => []);
      const fCol = (re, fallback) => {
        const idx = faultHeaders.findIndex((h) => re.test(h));
        return idx >= 0 ? idx : fallback;
      };
      const iTitle = fCol(/故障名称|告警名称|名称/, 1);
      const iType = fCol(/类型|级别/, 2);
      const iCode = fCol(/故障码|告警码|代码/, 3);
      const iStation = fCol(/电站|场站/, 4);
      const iDevice = fCol(/设备名称|设备|逆变器/, 6);
      const iModel = fCol(/型号|规格/, 7);
      const iTime = fCol(/发生时间|时间/, 8);
      const seen = new Set();
      faultDetails = rows.map((cells) => ({
        title: cells[iTitle] || cells[1] || '故障',
        type: cells[iType] || cells[2] || '故障',
        code: cells[iCode] || cells[3] || '--',
        station: cells[iStation] || cells[4] || '',
        device: cells[iDevice] || cells[6] || '',
        model: cells[iModel] || cells[7] || '',
        time: cells[iTime] || cells[8] || '',
      })).filter((item) => {
        if (!item.station || !item.time) return false;
        const key = `${item.station}|${item.device}|${item.title}|${item.time}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } catch (err) {
      faultDetails = [];
    }

    const grouped = {};
    faultDetails.forEach((item) => { grouped[item.station] = (grouped[item.station] || 0) + 1; });
    if (faultDetails.length) {
      stations.forEach((station) => { station.alarmCount = grouped[station.name] || 0; });
    }

    const detailed = faultDetails.length > 0;
    const alarms = [];
    if (detailed) {
      faultDetails.forEach((item) => alarms.push({
        platform: old.name,
        station: item.station,
        device: item.device,
        level: 'fault',
        title: item.title,
        detail: `${item.device}${item.model ? ` · ${item.model}` : ''} · 故障码 ${item.code}`,
        time: item.time,
        status: '待处理',
      }));
      if (alarmWarn > 0) alarms.push({
        platform: old.name,
        station: '平台汇总',
        level: 'warning',
        title: `${alarmWarn} 条平台告警待确认`,
        detail: '平台未提供逐条告警明细',
        time: '—',
        status: '待确认',
      });
    } else {
      stations.filter((s) => s.status === 'warning').forEach((s) => alarms.push({
        platform: old.name, station: s.name, level: 'fault', title: `${s.alarmCount || 0} 项故障待处理`, detail: '平台未展开逐条明细', time: '—', status: '待处理',
      }));
      if (alarmWarn > 0) alarms.push({ platform: old.name, station: '平台汇总', level: 'warning', title: `${alarmWarn} 条告警待确认`, detail: '平台当前活动告警', time: '—', status: '待确认' });
    }
    return {
      ...old,
      lastUpdated: nowIso,
      fetchStatus: 'live',
      capacityKwp,
      powerKw,
      todayKwh,
      stationCount: stations.length,
      normalCount,
      warningCount,
      offlineCount,
      alarmCount: detailed ? faultDetails.length + alarmWarn : faultCount + alarmWarn,
      alarms,
      stations,
      note: detailed
        ? `已接入 ${faultDetails.length} 条待处理故障明细；另有 ${alarmWarn} 条平台告警未提供逐条明细`
        : old.note,
    };
  } finally { await ctx.close().catch(() => {}); if (edgeBrowser) await edgeBrowser.close().catch(() => {}); }
}

async function collectGinlong() {
  const { ctx, page } = await newPage('ginlong');
  try {
    await page.goto('https://www.ginlongcloud.com/overview/plantStation', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const hasGinlongStationRows = async () => page.locator('tbody tr').evaluateAll((trs) =>
      trs.some((tr) => {
        if (tr.offsetParent === null) return false;
        const t = (tr.innerText || '').replace(/\s+/g, ' ').trim();
        if (/^日\s*一\s*二/.test(t) || /^\d{6,}$/.test(t.replace(/\s+/g, ''))) return false;
        return /^(在线|离线|报警)/.test(t) || /(kW|MW|kWp|MWp)/.test(t);
      })
    ).catch(() => false);

    await waitUntil(async () => {
      if (page.url().includes('/login')) return await page.locator('input[placeholder*="用户名"]').isVisible().catch(() => false);
      return await hasGinlongStationRows();
    }, 15000);
    if (page.url().includes('/login')) {
      await fillFirst(page, [
        'input[placeholder*="用户名"]',
        'input[placeholder*="账号"]',
        'input[name="username"]',
        '#username',
      ], credOf('ginlong', 'username'), '锦浪账号');
      await fillFirst(page, [
        'input[placeholder="密码"]',
        'input[type="password"]',
        'input[name="password"]',
      ], credOf('ginlong', 'password'), '锦浪密码');
      await ensureChecked(page.locator('.el-checkbox').last());
      await page.locator('button:has-text("登录")').filter({ visible: true }).last().click();
      await waitUntil(async () => !page.url().includes('/login') && await hasGinlongStationRows(), 18000);
    }
    await ctx.storageState({ path: path.join(AUTH, 'ginlong.json') }).catch(() => {});
    const text = await page.locator('body').innerText();
    const old = snapshot.platforms.find((p) => p.id === 'ginlong') || { id: 'ginlong', name: '锦浪云', short: '锦浪', stations: [], capacityKwp: 0, powerKw: 0, todayKwh: 0 };
    // 严格过滤掉隐藏的日期选择器日历行（日一二三四五六、293012345 等），仅保留真实可见的电站数据行
    const rows = await page.locator('tbody tr').evaluateAll((trs) =>
      trs
        .filter((tr) => tr.offsetParent !== null)
        .map((tr) => (tr.innerText || '').replace(/\s+/g, ' ').trim())
        .filter((t) => t && !/^日\s*一\s*二/.test(t) && !/^\d{6,}$/.test(t.replace(/\s+/g, '')) && (/^(在线|离线|报警)/.test(t) || /(kW|MW|kWp|MWp)/.test(t)))
    );
    const deviceRecords = await fetchGinlongDevices(page).catch((error) => { console.log('ginlong devices', error.message); return []; });
    const isGarbageName = (n) => !n || /^日一二三四五六$/.test(n.replace(/\s+/g, '')) || /^\d{5,}$/.test(n.replace(/\s+/g, ''));
    let ginSeed = (Array.isArray(old.stations) ? old.stations : []).filter((s) => !isGarbageName(s.name));
    if (!ginSeed.length && rows.length) {
      ginSeed = rows.map((r) => {
        const status = r.startsWith('在线') ? 'normal' : r.startsWith('报警') ? 'warning' : 'offline';
        const parts = r.split(/\s+/);
        const name = /^(在线|离线|报警)$/.test(parts[0]) ? (parts[1] || r.slice(0, 24)) : (parts[0] || r.slice(0, 24));
        const powerM = r.match(/([\d.]+)(k|M)W\s+([\d.]+)(k|M)Wp/);
        const powerKw = powerM ? (powerM[2] === 'M' ? Number(powerM[1]) * 1000 : Number(powerM[1])) : 0;
        const capKwp = powerM ? (powerM[4] === 'M' ? Number(powerM[3]) * 1000 : Number(powerM[3])) : 0;
        return { name, status, powerKw, capacityKwp: capKwp, todayKwh: 0, alarmCount: 0 };
      }).filter((s) => !isGarbageName(s.name));
    }
    // 兜底：若设备接口返回了真实 stationName，补全 ginSeed 中缺失的电站
    if (deviceRecords.length) {
      const seenNames = new Set(ginSeed.map((s) => s.name));
      for (const r of deviceRecords) {
        const sn = String(r.stationName || '').trim();
        if (!sn || isGarbageName(sn) || seenNames.has(sn)) continue;
        seenNames.add(sn);
        ginSeed.push({ name: sn, status: 'normal', powerKw: 0, capacityKwp: 0, todayKwh: 0, alarmCount: 0 });
      }
    }
    const excluded = ginSeed.filter((station) => station.name.includes('马鞍一纺'));
    const stations = ginSeed
      .filter((station) => !station.name.includes('马鞍一纺'))
      .map((station) => {
      const row = rows.find((r) => r.includes(station.name));
      if (!row) return station;
      const status = row.startsWith('在线') ? 'normal' : row.startsWith('报警') ? 'warning' : 'offline';
      const powerM = row.match(/([\d.]+)(k|M)W\s+([\d.]+)(k|M)Wp/);
      let powerKw = station.powerKw;
      if (powerM) powerKw = powerM[2] === 'M' ? Number(powerM[1]) * 1000 : Number(powerM[1]);
      return { ...station, status, powerKw };
    });
    for (const station of stations) {
      station.devices = deviceRecords.filter((r) => sameStationName(r.stationName, station.name)).map((r) => ({
        name: r.name,
        sn: r.sn,
        model: r.inverterSeries || r.model,
        status: r.state === 0 ? 'offline' : r.state === 1 ? ((Number(r.pac) || 0) > 0 ? 'normal' : 'standby') : 'warning',
        runStatus: r.state === 0 ? '离线' : r.state === 1 ? ((Number(r.pac) || 0) > 0 ? '并网运行' : '待机（无出力）') : '报警',
        pAc: Number(r.pac) || 0,
        todayKwh: Number(r.etoday1 ?? r.etoday) || 0,
        totalKwh: Number(r.etotal1 ?? r.etotal) || 0,
        temp: null,
        updatedAt: r.dataTimestampStr || null,
      }));
      if (station.devices.length) {
        station.deviceUpdatedAt = station.devices[0].updatedAt;
        if (!station.powerKw) {
          station.powerKw = Number(station.devices.reduce((acc, d) => acc + (Number(d.pAc) || 0), 0).toFixed(2));
        }
        if (!station.todayKwh) {
          station.todayKwh = Number(station.devices.reduce((acc, d) => acc + (Number(d.todayKwh) || 0), 0).toFixed(2));
        }
        const allOff = station.devices.every((d) => d.status === 'offline');
        const anyWarn = station.devices.some((d) => d.status === 'warning');
        if (allOff) station.status = 'offline';
        else if (anyWarn) station.status = 'warning';
      }
    }
    const sum = (key) => excluded.reduce((total, station) => total + (Number(station[key]) || 0), 0);
    const alarm = num(firstMatch(text, /报警\((\d+)\)/)) ?? 0;
    const capacityKwp = stations.reduce((total, station) => total + (Number(station.capacityKwp) || 0), 0) || old.capacityKwp;
    const powerKw = Math.max(0, ((num(firstMatch(text, /([\d.]+)MW\s*\n\s*实时功率/)) ?? 0) * 1000 || old.powerKw) - sum('powerKw'));
    const todayKwh = Math.max(0, ((num(firstMatch(text, /([\d.]+)MWh\s*\n\s*当日发电量/)) ?? 0) * 1000 || old.todayKwh) - sum('todayKwh'));
    return {
      ...old,
      lastUpdated: nowIso,
      fetchStatus: 'live',
      capacityKwp,
      powerKw,
      todayKwh,
      stationCount: stations.length,
      normalCount: stations.filter((s) => s.status === 'normal').length,
      warningCount: stations.filter((s) => s.status === 'warning').length,
      offlineCount: stations.filter((s) => s.status === 'offline').length,
      alarmCount: alarm,
      alarms: stations
        .filter((s) => s.status === 'warning' || s.status === 'offline' || (s.devices || []).some((d) => d.status === 'warning' || d.status === 'offline'))
        .map((s) => {
          const badDevs = (s.devices || []).filter((d) => d.status === 'warning' || d.status === 'offline');
          return {
            platform: '锦浪云',
            station: s.name,
            device: badDevs.length ? badDevs.slice(0, 3).map((d) => d.name).join('、') : '锦浪逆变器',
            level: s.status === 'offline' ? 'offline' : 'warning',
            title: s.status === 'offline' ? '电站离线' : '锦浪逆变器报警',
            detail: badDevs.length ? `异常设备：${badDevs.map((d) => `${d.name}(${d.runStatus || d.status})`).slice(0, 5).join('；')}` : `平台显示报警 ${alarm} 项`,
            time: nowIso,
            status: '待处理',
          };
        }),
      stations,
      note: '已按需求排除马鞍一纺1.42MW光伏电站',
    };
  } finally { await ctx.close(); }
}

async function fetchGinlongDevices(page) {
  const deviceId = await page.evaluate(() => localStorage.getItem('headerDeviceId') || '');
  const body = JSON.stringify({ stationType: '0', currentPage: 1, pageSize: 500, pageNo: 1, localTime: Date.now(), localTimeZone: 8, language: '1' });
  const date = new Date().toUTCString();
  const md5 = crypto.createHash('md5').update(body).digest('base64');
  const key = Buffer.from('NTcwNDM4MzUzNjYwNGE4Yg==', 'base64').toString() + Buffer.from('Yjk0YzgzZWJjMDU5YWE4Yw==', 'base64').toString();
  const signed = 'POST\n' + md5 + '\napplication/json\n' + date + '\n/inverter/listV2';
  const authorization = 'WEB 2424:' + crypto.createHmac('sha1', key).update(signed).digest('base64');
  const res = await page.request.post('https://www.ginlongcloud.com/api/inverter/listV2', {
    headers: { 'content-type': 'application/json;charset=UTF-8', 'content-md5': md5, authorization, time: date, 'device-id': deviceId, platform: 'Web', 'x-cloud-platform': 'GLY', version: '5.3.121', language: '1', 'x-theme': 'light' },
    data: body,
  });
  if (!res.ok()) throw new Error('锦浪设备接口 HTTP ' + res.status());
  const json = await res.json();
  return json?.data?.page?.records || [];
}

async function collectGoodwe() {
  const GOODWE_ORIGIN = 'https://cn-semsplus.goodwe.com';
  // 若旧版 auth/goodwe.json 仅保存了国际站 semsplus.goodwe.com 缓存，自动忽略以防干扰中国区登录
  let useState = true;
  try {
    const authRaw = await readFile(path.join(AUTH, 'goodwe.json'), 'utf8');
    if (authRaw.includes('semsplus.goodwe.com') && !authRaw.includes('cn-semsplus.goodwe.com')) {
      useState = false;
    }
  } catch {}
  const { ctx, page } = await newPage('goodwe', { state: useState });
  try {
    let interceptedGoodweToken = null;
    let lastLoginApiError = '';
    page.on('response', async (resp) => {
      try {
        const u = resp.url();
        if (/login|crosslogin|oauth|token/i.test(u)) {
          const j = await resp.json().catch(() => null);
          const tk = j?.data?.token || j?.data?.sp_token || j?.token || j?.data?.accessToken;
          if (tk && typeof tk === 'string') interceptedGoodweToken = tk;
          else if (j && ((j.code != null && j.code !== 0 && j.code !== 200 && j.code !== '0' && j.code !== '200') || j.hasError)) {
            const em = j.msg || j.message || j.errorMsg || '';
            if (em) lastLoginApiError = String(em).trim();
          }
        }
      } catch {}
    });
    const readGoodweToken = async () => {
      if (interceptedGoodweToken) return interceptedGoodweToken;
      return await page.evaluate(() => {
        const keys = ['sp_token', 'token', 'access_token', 'Authorization', 'sems_token'];
        for (const k of keys) {
          const v = localStorage.getItem(k) || sessionStorage.getItem(k);
          if (v && v !== 'null' && v !== 'undefined') return v.replace(/^"|"$/g, '');
        }
        return null;
      }).catch(() => null);
    };

    const doGoodweLogin = async () => {
      lastLoginApiError = '';
      if (!page.url().includes('#/login') || !page.url().includes('cn-semsplus.goodwe.com')) {
        await page.goto(`${GOODWE_ORIGIN}/#/login`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      }
      await page.locator('#account, input[placeholder*="账号"], input[placeholder*="手机"], input[placeholder*="邮箱"]').first().waitFor({ state: 'visible', timeout: 12000 }).catch(() => {});
      await page.locator('button:has-text("接受 Cookies"), button:has-text("同意")').first().click().catch(() => {});
      await fillFirst(page, ['#account', 'input[placeholder*="账号"]', 'input[placeholder*="手机"]', 'input[placeholder*="邮箱"]', 'input[type="text"]'], credOf('goodwe', 'username'), '固德威账号');
      await fillFirst(page, ['#pwd', 'input[type="password"]', 'input[placeholder*="密码"]'], credOf('goodwe', 'password'), '固德威密码');
      const boxes = page.locator('input[type=checkbox], .el-checkbox, .ant-checkbox-wrapper');
      for (let i = 0; i < await boxes.count(); i++) {
        await ensureChecked(boxes.nth(i));
      }
      await page.getByRole('button', { name: /登\s*录/ }).last().click({ force: true }).catch(async () => {
        await page.locator('button[type="submit"], .login-btn').first().click({ force: true });
      });
      await waitUntil(async () => !page.url().includes('#/login') || Boolean(await readGoodweToken()) || Boolean(lastLoginApiError), 22000);
      await page.waitForTimeout(1000);
      if (lastLoginApiError && !(await readGoodweToken())) {
        throw new Error(`固德威登录返回：${lastLoginApiError}`);
      }
      const loginText = await page.locator('body').innerText().catch(() => '');
      if (page.url().includes('#/login') && /账号或密码错误|账号不存在|密码错误|登录异常|请完成安全验证|滑块验证/i.test(loginText)) {
        throw new Error('固德威账号密码错误或触发安全验证，请在设置中核对密码后重试');
      }
      if (!(await readGoodweToken())) {
        throw new Error(`固德威登录态获取失败（当前页 ${page.url()}）`);
      }
    };

    await page.goto(`${GOODWE_ORIGIN}/#/station_monitor`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(1500);
    if (page.url().includes('#/login') || !(await readGoodweToken())) await doGoodweLogin();

    const makeApi = (tk) => async (url, body) => page.evaluate(async ({ url, body, token }) => {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', token, currentlang: 'zh-CN' }, body: JSON.stringify(body), credentials: 'include' });
      return res.json();
    }, { url, body, token: tk });

    const names = Array.isArray(CREDS?.goodwe?.stationFilter) && CREDS.goodwe.stationFilter.length
      ? CREDS.goodwe.stationFilter
      : [];
    const normName = (value) => String(value || '')
      .toLowerCase()
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/项目|分布式光伏|分布式|光伏|电站|场站|有限公司|有限责任公司|公司/g, '')
      .replace(/[\s\-_.·]/g, '');
    const matchName = (a, b) => {
      const x = normName(a); const y = normName(b);
      return Boolean(x && y && (x === y || x.includes(y) || y.includes(x)));
    };
    const queryStation = (name) => api('/web/sems/sems-plant/api/portal/stations/page', {
      queryFieldReqList: [{ queryField: 'UNIFIED_STATION_TEXT_SEARCH', queryValue: name }],
      current: 1,
      size: 50,
    }).catch((err) => { console.log(`[goodwe] query ${name} failed: ${err.message}`); return null; });
    const queryAllStations = async () => {
      const all = [];
      for (let current = 1; current <= 5; current += 1) {
        const res = await api('/web/sems/sems-plant/api/portal/stations/page', { current, size: 100 }).catch((err) => {
          console.log(`[goodwe] list page ${current} failed: ${err.message}`);
          return null;
        });
        if (!res?.data) break;
        const list = res.data.dataList || [];
        all.push(...list);
        const total = Number(res.data.total ?? res.data.totalCount ?? all.length);
        if (all.length >= total || !list.length) break;
      }
      return all;
    };
    const resolveStations = async () => {
      const found = new Map();
      if (!names.length) {
        const all = await queryAllStations();
        for (const item of all) found.set(String(item.id), item);
        return [...found.values()];
      }
      for (const name of names) {
        const res = await queryStation(name);
        const list = res?.data?.dataList || [];
        const item = list.find((x) => matchName(x.name, name));
        if (item) found.set(String(item.id), item);
      }
      if (found.size < names.length) {
        const all = await queryAllStations();
        for (const name of names) {
          if ([...found.values()].some((s) => matchName(s.name, name))) continue;
          const item = all.find((x) => matchName(x.name, name));
          if (item) found.set(String(item.id), item);
        }
        if (!found.size && !CREDS?.goodwe?.stationFilter && all.length) {
          for (const item of all) found.set(String(item.id), item);
        }
      }
      return [...found.values()];
    };
    let token = await readGoodweToken();
    console.log(`[goodwe] token ${token ? 'present' : 'missing'}`);
    if (!token) await doGoodweLogin();
    token = await readGoodweToken();
    if (!token) throw new Error('固德威登录态失效');
    let api = makeApi(token);
    let found = await resolveStations();
    if (!found.length) {
      await doGoodweLogin();
      token = await readGoodweToken();
      if (!token) throw new Error('固德威登录态失效');
      api = makeApi(token);
      found = await resolveStations();
    }
    const minCapacityKwp = Number(CREDS?.goodwe?.minCapacityKwp ?? 195);
    const rawFoundCount = found.length;
    if (!names.length && Number.isFinite(minCapacityKwp) && minCapacityKwp > 0) {
      found = found.filter((item) => {
        const cap = Number(item.pvInstallP ?? item.installedPower ?? item.capacity ?? 0);
        return Number.isFinite(cap) && cap >= minCapacityKwp;
      });
    }
    console.log(`[goodwe] capacity filter (>=${minCapacityKwp}kWp): kept ${found.length}/${rawFoundCount} stations: ${found.map((x) => x.name).join(' | ')}`);
    await ctx.storageState({ path: path.join(AUTH, 'goodwe.json') }).catch(() => {});
    const stations = found.map((item) => ({
      name: item.name,
      stationId: item.id,
      status: statusOf(item.status),
      capacityKwp: item.pvInstallP ?? item.installedPower ?? null,
      powerKw: item.pSystem ?? null,
      todayKwh: item.productionToday ?? null,
      alarmCount: 0,
    }));
    const stationErrors = names.filter((name) => !stations.some((s) => matchName(s.name, name))).map((name) => ({ name, error: '指定电站未匹配' }));
    console.log(`[goodwe] stations ${stations.length}`);
    const alarmPromise = api('/web/sems/sems-alarm/api/v2/alarm/page', { startTime: `${today} 00:00:00`, endTime: `${today} 23:59:59`, timeType: 1, status: 0, pageIndex: 1, pageSize: 500 }).catch(() => null);
    await Promise.all(stations.map(async (station) => {
      try {
        const devData = await api('/web/sems/sems-plant/api/web/device/centralized/page', {
          deviceTypeList: ['INVERTER'], current: 1, size: 100, stationId: station.stationId,
        });
        const children = (devData?.data?.dataList || []).flatMap((group) => group.children || []);
        station.devices = children.map((d) => {
          const status = d.faultStatus ? 'warning' : d.status === 0 ? 'offline' : d.status === 5 || d.runningStatus ? 'normal' : 'warning';
          return {
            name: d.name || d.sn || '逆变器',
            sn: d.sn || '',
            model: d.model || '',
            status,
            powerKw: num(d.pAc),
            todayKwh: num(d.proToday),
            totalKwh: num(d.proTotal),
            temperatureC: num(d.cavityTemperature),
            lastUpdate: nowIso,
          };
        });
        station.deviceCount = station.devices.length;
        station.deviceUpdatedAt = nowIso;
      } catch (err) {
        station.devices = [];
        station.deviceCount = 0;
        station.deviceError = '设备级数据读取失败';
      }
    }));
    const alarmData = await alarmPromise;
    const alarmList = alarmData?.data?.dataList || [];
    const actualNames = stations.map((s) => s.name);
    const ownAlarms = alarmList.filter((a) => actualNames.some((n) => matchName(n, a.stationname)));
    const alarmCount = ownAlarms.length;
    const alarms = ownAlarms.map((a) => ({ platform: '固德威（总）', station: a.stationname, level: a.alarmLevel?.includes('Fault') ? 'fault' : 'warning', title: a.warningNameZh || '设备告警', detail: `${a.deviceName || ''} · ${a.warningNameZh || ''}`, time: a.happentimes || '当前' }));
    if (!stations.length) throw new Error(`固德威未匹配到容量 ≥ ${minCapacityKwp} kWp 的电站（原始共 ${rawFoundCount} 站）`);
    const old = snapshot.platforms.find((p) => p.id === 'goodwe') || { id: 'goodwe', name: '固德威（总）', short: '固德威', stations: [], capacityKwp: 0, powerKw: 0, todayKwh: 0 };
    return {
      ...old,
      lastUpdated: nowIso,
      fetchStatus: 'live',
      capacityKwp: stations.reduce((sum, s) => sum + (s.capacityKwp || 0), 0),
      powerKw: stations.reduce((sum, s) => sum + (s.powerKw || 0), 0),
      todayKwh: stations.reduce((sum, s) => sum + (s.todayKwh || 0), 0),
      stationCount: stations.length,
      normalCount: stations.filter((s) => s.status === 'normal').length,
      warningCount: stations.filter((s) => s.status === 'warning').length,
      offlineCount: stations.filter((s) => s.status === 'offline').length,
      alarmCount,
      alarms,
      stations,
      stationErrors,
    };
  } finally { await ctx.close(); }
}

async function collectHopewind() {
  const t0 = Date.now();
  const { ctx, page } = await newPage('hopewind');
  try {
    const login = async () => {
      await page.goto('https://www.hopewindcloud.com/#/login', { waitUntil: 'commit', timeout: 45000 });
      const userSel = 'input[placeholder*="账号"], input[placeholder*="用户名"]';
      const passSel = 'input[type="password"], input[placeholder="密码"]';
      await page.waitForSelector(userSel, { timeout: 75000 });
      await page.locator('button:has-text("接受协议")').click({ timeout: 2000 }).catch(() => {});
      await page.fill(userSel, credOf('hopewind', 'username'));
      await page.fill(passSel, credOf('hopewind', 'password'));
      await ensureChecked(page.locator('.el-checkbox').last());
      const loginBtn = page.locator('.login-form-button');
      await loginBtn.waitFor({ state: 'visible', timeout: 10000 });
      await loginBtn.click({ force: true }).catch(async () => {
        await loginBtn.evaluate(el => el.click());
      });
      // 登录 API 成功后站点常仍停在 #/login，不自动跳转；先给页面 8 秒完成鉴权，再由外层强制打开监控页。
      await page.waitForTimeout(8000);
    };

    const dynamicNodes = new Map();
    page.on('response', async (resp) => {
      try {
        const u = resp.url();
        if (!/plant|station|monitor|tree|list|overview/i.test(u) || resp.status() !== 200) return;
        const ct = resp.headers()['content-type'] || '';
        if (!ct.includes('json')) return;
        const j = await resp.json().catch(() => null);
        const walk = (node) => {
          if (!node || typeof node !== 'object') return;
          if (Array.isArray(node)) { node.forEach(walk); return; }
          const n = node.plantName || node.stationName || node.name || node.title;
          const id = node.plantId || node.stationId || node.nodeId || node.id;
          if (n && id && String(id).length >= 6 && typeof n === 'string') {
            dynamicNodes.set(n.trim(), String(id));
          }
          Object.values(node).forEach(walk);
        };
        walk(j);
      } catch {}
    });

    const monitorUrl = 'https://www.hopewindcloud.com/#/cloud/monitor-center/operation-monitor/index';
    await page.goto(monitorUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const ready = await Promise.race([
      page.waitForSelector('.matrix-card', { timeout: 8000 }).then(() => 'cards').catch(() => null),
      page.waitForSelector('input[placeholder*="用户名"]', { timeout: 8000 }).then(() => 'login').catch(() => null),
    ]);
    if (ready !== 'cards') {
      await login();
      await page.goto(monitorUrl, { waitUntil: 'commit', timeout: 45000 });
      await page.waitForSelector('.matrix-card', { timeout: 20000 }).catch(() => {});
    }
    await page.waitForSelector('.matrix-card', { timeout: 60000 });
    await ctx.storageState({ path: path.join(AUTH, 'hopewind.json') }).catch(() => {});

    const cards = await page.locator('.matrix-card').evaluateAll((els) => els.map((card) => ({
      name: (card.querySelector('.matrix-card__header-title')?.innerText || '').trim(),
      header: (card.querySelector('.matrix-card__header')?.innerText || '').replace(/\s+/g, ' ').trim(),
      body: (card.querySelector('.matrix-card__body')?.innerText || '').replace(/\s+/g, ' ').trim(),
    })));
    const stations = cards.filter((c) => c.name).map((card) => {
      const cap = card.header.match(/([\d.]+)\s*(kWp|MWp)/i);
      const power = card.body.match(/实时功率\s*([\d.]+)\s*kW/);
      const today = card.body.match(/日发电量\s*([\d.]+)\s*度/);
      const alarm = card.body.match(/报警\s*(\d+)\s*个/);
      const status = /报警/.test(card.body) ? 'warning' : /离线/.test(card.body) ? 'offline' : 'normal';
      return {
        name: card.name,
        status,
        capacityKwp: cap ? Number(cap[1]) * (cap[2].toLowerCase() === 'mwp' ? 1000 : 1) : null,
        powerKw: power ? Number(power[1]) : null,
        todayKwh: today ? Number(today[1]) : null,
        alarmCount: alarm ? Number(alarm[1]) : 0,
        detail: card.body.match(/逆变器数量\s*(\d+)\s*台/)?.[0] || '',
      };
    });
    if (!stations.length) throw new Error('禾望云电站列表读取失败');
    console.log(`[hopewind] station list ${stations.length} in ${Date.now() - t0}ms`);

    const old = snapshot.platforms.find((p) => p.id === 'hopewind') || { id: 'hopewind', name: '禾望云', short: '禾望', stations: [], capacityKwp: 0, powerKw: 0, todayKwh: 0 };
    const prevStations = new Map((old?.stations || []).map((x) => [x.name, x]));
    const hopewindNodes = Object.fromEntries(dynamicNodes.entries());

    for (const st of stations) {
      const prev = prevStations.get(st.name);
      if (prev?.devices?.length) {
        st.devices = prev.devices;
        st.deviceUpdatedAt = prev.deviceUpdatedAt;
        st.deviceCount = prev.deviceCount;
      }
    }

    // 并发打开各电站设备页并使用动态元素等待，避免 4x20s 固定空等导致逆变器数据超时丢失
    const deviceResults = await Promise.all(stations.map(async (st) => {
      const nodeEntry = Object.entries(hopewindNodes).find(([k]) => sameStationName(k, st.name));
      const node = nodeEntry ? nodeEntry[1] : null;
      if (!node) return { name: st.name, error: '未捕获到设备页节点 ID' };
      let dp;
      try {
        dp = await ctx.newPage();
        await dp.goto('https://www.hopewindcloud.com/#/cloud/details/device-details/index?type=plant&node=' + node, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await waitUntil(async () => {
          const hasTab = await dp.getByText('设备', { exact: true }).last().isVisible().catch(() => false);
          const hasRow = await dp.locator('.el-table__body .el-table__row').first().isVisible().catch(() => false);
          return hasTab || hasRow;
        }, 18000);
        const later = dp.getByRole('button', { name: '下次再说' });
        if (await later.isVisible().catch(() => false)) {
          await later.click({ timeout: 2000 }).catch(() => {});
          await dp.waitForTimeout(300);
        }
        const devTab = dp.getByText('设备', { exact: true }).last();
        if (await devTab.isVisible().catch(() => false)) {
          await devTab.click({ timeout: 6000 }).catch(() => {});
        }
        await dp.locator('.el-table__body .el-table__row').first().waitFor({ state: 'visible', timeout: 18000 }).catch(() => {});
        await dp.waitForTimeout(800);
        const rows = await dp.locator('.el-table__body .el-table__row').evaluateAll((rs) =>
          rs.map((r) => [...r.querySelectorAll('.el-table__cell, td')].map((c) => (c.innerText || '').trim()))
        );
        return { name: st.name, rows };
      } catch (e) {
        return { name: st.name, error: String(e.message || e).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 80) };
      } finally {
        if (dp) await dp.close().catch(() => {});
      }
    }));

    for (const result of deviceResults) {
      const st = stations.find((x) => x.name === result.name);
      const prev = prevStations.get(result.name);
      if (result.rows?.length) {
        st.devices = result.rows.map((c) => ({
          name: c[3], sn: c[4], model: c[7] || '—',
          status: /离线|断连/.test(c[1]) ? 'offline' : /告警|报警|故障/.test(c[1]) ? 'warning' : /待机|休眠|停机/.test(c[1]) ? 'standby' : ((parseFloat(c[14]) || 0) > 0 ? 'normal' : 'standby'),
          runStatus: c[1] || '并网运行', pAc: parseFloat(c[14]) || 0,
          todayKwh: parseFloat(c[19]) || null, totalKwh: parseFloat(c[22]) || null,
          temp: null, updatedAt: nowIso,
        }));
        st.deviceCount = st.devices.length;
        st.deviceUpdatedAt = nowIso;
        st.deviceNote = '来自运行概况 > 设备';
        delete st.deviceError;
      } else if (prev?.devices?.length) {
        st.devices = prev.devices;
        st.deviceUpdatedAt = prev.deviceUpdatedAt;
        st.deviceCount = prev.deviceCount;
        st.deviceError = '本次设备页未读出，保留缓存' + (result.error ? '：' + result.error : '');
      } else {
        st.deviceError = '设备明细读取失败' + (result.error ? '：' + result.error : '');
      }
    }
    console.log(`[hopewind] devices done in ${Date.now() - t0}ms: ${deviceResults.map((r) => r.name + '=' + (r.rows?.length || 0)).join(', ')}`);

    const alarms = stations.filter((s) => s.alarmCount > 0).map((s) => ({
      platform: '禾望云', station: s.name, device: '逆变器', level: 'warning', title: '电站报警', detail: `平台显示报警 ${s.alarmCount} 个`, time: '当前', status: '待处理',
    }));
    return {
      ...old,
      lastUpdated: nowIso,
      fetchStatus: 'live',
      capacityKwp: stations.reduce((sum, s) => sum + (s.capacityKwp || 0), 0),
      powerKw: stations.reduce((sum, s) => sum + (s.powerKw || 0), 0),
      todayKwh: stations.reduce((sum, s) => sum + (s.todayKwh || 0), 0),
      stationCount: stations.length,
      normalCount: stations.filter((s) => s.status === 'normal').length,
      warningCount: stations.filter((s) => s.status === 'warning').length,
      offlineCount: stations.filter((s) => s.status === 'offline').length,
      alarmCount: stations.reduce((sum, s) => sum + (s.alarmCount || 0), 0),
      alarms,
      stations,
      note: alarms.length ? `${alarms.map((a) => a.station).join('、')}存在报警` : '已用新密码重新接入',
    };
  } finally {
    await ctx.close();
  }
}


async function collectWe() {
  const { ctx, page } = await newPage('we-goodwe');
  try {
    try {
      await page.goto('https://we.goodwe.com/home/', { waitUntil: 'commit', timeout: 20000 });
    } catch (err) {
      console.log(`[we] initial goto failed: ${String(err?.message || err).split('\n')[0]}`);
      await page.goto('https://we.goodwe.com/home/', { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    }
    const enterBtn = page.locator('.enter-Kr5qj');
    await enterBtn.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    if (await enterBtn.isVisible().catch(() => false)) {
      await enterBtn.click({ force: true }).catch(() => {});
      await waitUntil(async () => !(await enterBtn.isVisible().catch(() => false)), 7000);
      await page.waitForTimeout(1200);
    }
    const api = async (pathname) => {
      const result = await page.evaluate(async (p) => {
        const res = await fetch(p, { credentials: 'include' });
        return { status: res.status, json: res.ok ? await res.json() : null };
      }, pathname);
      if (result.status !== 200 || !result.json) throw new Error(`WE 接口异常 ${result.status}`);
      return result.json;
    };
    const definitions = [
      {
        id: '180666294906710016',
        name: '重庆红旗杰勋车轮639.74KW分布式光伏场站',
        points: [
          { name: '总关口监测点', deviceName: '红旗关口红外', id: '1809141330178342912' },
          { name: '并网1监测点', deviceName: '红旗1并网远红外', id: '1806663802809352192' },
          { name: '并网2监测点', deviceName: '红旗2并网远红外', id: '1806663861873541120' },
        ],
      },
      {
        id: '181533891088101376',
        name: '常州鼎智智能控制科技1.48MW分布式光伏场站',
        points: [
          { name: '总关口监测点', deviceName: '鼎智关口红外', id: '1815340576028098560' },
          { name: '并网1监测点', deviceName: '鼎智1并网红外', id: '1815340601151979520' },
          { name: '并网2监测点', deviceName: '鼎智2并网红外', id: '1815340641933197312' },
        ],
      },
    ];
    const stations = await Promise.all(definitions.map(async (station) => {
      const points = await Promise.all(station.points.map(async (point) => {
        const json = await api(`/api/run-sentinel/terminal_collector/dataCollector/${point.id}/running_data`);
        const metricMap = Object.fromEntries((json?.data?.t0LastPackageUnifiedMetricResps || []).map((m) => [m.tag, m.value ?? null]));
        return {
          name: point.name,
          deviceName: point.deviceName,
          values: {
            upTotal: metricMap.oe ?? null,
            upSharp: metricMap.oeSharp ?? null,
            upPeak: metricMap.oePeak ?? null,
            upFlat: metricMap.oeFlat ?? null,
            upValley: metricMap.oeValley ?? null,
            downTotal: metricMap.oep ?? null,
            downSharp: metricMap.oepSharp ?? null,
            downPeak: metricMap.oepPeak ?? null,
            downFlat: metricMap.oepFlat ?? null,
            downValley: metricMap.oepValley ?? null,
          },
        };
      }));
      return { id: station.id, name: station.name, points };
    }));
    const validCount = stations.reduce((acc, st) => acc + st.points.reduce((pAcc, pt) => pAcc + Object.values(pt.values || {}).filter((v) => v != null).length, 0), 0);
    if (validCount === 0) {
      throw new Error('WE 平台登录态失效或未返回底码数值，请在「计量底码」页点击「输入验证码采集」');
    }
    return {
      name: '固德威 WE 平台',
      short: 'WE',
      url: 'https://we.goodwe.com/home/',
      fetchStatus: 'live',
      lastUpdated: nowIso,
      note: '底码为电表累计示数，不是当日电量；上行=正向用电，下行=反向上网。',
      stations,
    };
  } finally {
    await ctx.close();
  }
}

let snapshot;
try {
  snapshot = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
} catch {
  snapshot = { meta: {}, platforms: [] };
}
if (!snapshot || typeof snapshot !== 'object') snapshot = { meta: {}, platforms: [] };
if (!snapshot.meta || typeof snapshot.meta !== 'object') snapshot.meta = {};
if (!Array.isArray(snapshot.platforms)) snapshot.platforms = [];

// 组串/MPPT 明细由 collect-strings.mjs 独立采集，刷新时按 SN 保留，避免整轮覆盖丢失。
const stringCache = new Map();
try {
  const diskCache = JSON.parse(await readFile(path.join(WORK_DIR, 'data', 'strings-cache.json'), 'utf8'));
  for (const [sn, c] of Object.entries(diskCache || {})) {
    stringCache.set(sn, { mppt: c.mppt || [], strings: c.strings || [], collectedAt: c.at || null });
  }
  console.log(`[strings] cache file entries ${stringCache.size}`);
} catch {}
for (const p of snapshot.platforms || []) {
  for (const st of p.stations || []) {
    for (const d of st.devices || []) {
      if (d.strings) stringCache.set(d.sn, d.strings);
    }
  }
}

const jobs = [
  ['huawei', collectHuawei],
  ['growatt', collectGrowatt],
  ['isolarcloud', collectIsolarcloud],
  ['ginlong', collectGinlong],
  ['goodwe', collectGoodwe],
  ['hopewind', collectHopewind],
];
const platformFilterRaw = (process.env.REFRESH_ONLY || process.env.SOLAR_PLATFORMS || '').trim();
if (platformFilterRaw) {
  const only = new Set(platformFilterRaw.split(',').map((x) => x.trim()).filter(Boolean));
  if (only.size) jobs.splice(0, jobs.length, ...jobs.filter(([id]) => only.has(id)));
}

const refreshT0 = Date.now();
const timings = {};
const failures = [];
function classifyFailure(message) {
  if (/ERR_BLOCKED_BY_CLIENT|ERR_BLOCKED|blocked by client/i.test(message)) return 'blocked';
  if (/Timeout|timed out|超时/i.test(message)) return 'timeout';
  if (/登录|login|token|sp_token/i.test(message)) return 'login';
  if (/stations 0|查询|匹配|读取失败/i.test(message)) return 'query';
  return 'collect';
}

const wePromise = (async () => {
  const t = Date.now();
  try {
    const data = await collectWe();
    timings.we = Date.now() - t;
    snapshot.wePlatform = data;
    delete snapshot.weHistory;
    await writeJsonAtomic(SNAPSHOT, snapshot);
    try {
      const { appendWeMeteringHistory } = await import('./ops-store.mjs');
      appendWeMeteringHistory(data, nowIso);
    } catch (histErr) {
      console.error('[ops-store] we history append failed:', histErr?.message || histErr);
    }
    return { ok: true, data };
  } catch (error) {
    timings.we = Date.now() - t;
    const msg = String(error?.message || error).slice(0, 300);
    if (snapshot.wePlatform) {
      snapshot.wePlatform.fetchStatus = 'error';
      snapshot.wePlatform.note = `登录态失效或读取失败，当前展示上次底码：${msg}`;
    }
    return { ok: false, error: msg, stage: classifyFailure(msg) };
  }
})();

function withPlatformTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} 采集超时（>${Math.round(ms / 1000)}s），请检查网络或平台登录状态`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

await Promise.allSettled(jobs.map(async ([id, fn]) => {
  const t = Date.now();
  const attemptTimeout = (id === 'hopewind' || id === 'isolarcloud') ? 115000 : 75000;
  try {
    let value;
    try {
      value = await withPlatformTimeout(fn(), attemptTimeout, id);
    } catch (firstError) {
      const firstMsg = String(firstError?.message || firstError);
      if (/账号或密码错误|密码错误|账号不存在|未配置/.test(firstMsg)) throw firstError;
      console.log(`[refresh] ${id} first attempt failed: ${firstMsg.split('\n')[0]}; retrying once`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      value = await withPlatformTimeout(fn(), attemptTimeout, id);
    }
    timings[id] = Date.now() - t;
    if (value) {
      const index = snapshot.platforms.findIndex((p) => p.id === id);
      if (index >= 0) snapshot.platforms[index] = { ...snapshot.platforms[index], ...value, fetchStatus: 'live' };
      else snapshot.platforms.push({ id, ...value, fetchStatus: 'live' });
      // 本轮成功则清除该平台旧失败记录
      const fIdx = failures.findIndex((f) => f.id === id);
      if (fIdx >= 0) failures.splice(fIdx, 1);
      snapshot.meta.failures = [...failures];
      snapshot.meta.generatedAt = nowIso;
      snapshot.meta.date = today;
      await writeJsonAtomic(SNAPSHOT, snapshot);
      console.log(`[refresh] ${id} ok in ${timings[id]}ms`);
    }
  } catch (reason) {
    timings[id] = Date.now() - t;
    const msg = String(reason?.message || reason || '未知错误').replace(/\x1b\[[0-9;]*m/g, '').slice(0, 300);
    failures.push({ id, error: msg, stage: classifyFailure(msg), durationMs: timings[id] });
    const old = snapshot.platforms.find((p) => p.id === id);
    if (old) old.fetchStatus = 'cache';
    snapshot.meta.failures = [...failures];
    snapshot.meta.generatedAt = nowIso;
    snapshot.meta.date = today;
    await writeJsonAtomic(SNAPSHOT, snapshot).catch(() => {});
    console.log(`[refresh] ${id} failed in ${timings[id]}ms: ${msg}`);
  }
}));

const weResult = await wePromise;
delete snapshot.weHistory;

snapshot.meta.generatedAt = nowIso;
snapshot.meta.date = today;
snapshot.meta.refreshing = false;
snapshot.meta.lastRefreshAt = nowIso;
snapshot.meta.refreshDurationMs = Date.now() - refreshT0;
snapshot.meta.refreshTimings = timings;
snapshot.meta.refreshMessage = `${failures.length
  ? `已刷新 ${jobs.length - failures.length} 个平台，${failures.length} 个平台未完成；`
  : `${jobs.length} 个平台已刷新（耗时 ${((Date.now() - refreshT0) / 1000).toFixed(1)}s）；`}华鹰、智慧光伏可点击“输入验证码”更新；${weResult.ok ? 'WE 计量底码已更新；' : 'WE 平台登录失效，保留上次底码；'}禾望云已用新账号接入。`;
snapshot.meta.refreshWarning = failures.length > 0 || !weResult.ok;
snapshot.meta.failures = failures;
snapshot.meta.weRefreshOk = weResult.ok;
snapshot.meta.weRefreshError = weResult.ok ? null : weResult.error;
snapshot.meta.refreshSupported = jobs.map(([id]) => id);

if (stringCache.size) {
  let kept = 0;
  for (const p of snapshot.platforms || []) {
    for (const st of p.stations || []) {
      for (const d of st.devices || []) {
        const cached = stringCache.get(d.sn);
        if (cached) { d.strings = cached; kept++; }
      }
    }
  }
  console.log(`[strings] preserved ${kept} device string records`);
}
await writeJsonAtomic(SNAPSHOT, snapshot);
try {
  const { appendAlarms, recordTelemetry } = await import('./ops-store.mjs');
  appendAlarms(snapshot, nowIso);
  recordTelemetry(snapshot, nowIso);
} catch (err) {
  console.error('[ops-store] record failed:', err?.message || err);
}
await writeJsonAtomic(RESULT, {
  message: snapshot.meta.refreshMessage,
  warning: snapshot.meta.refreshWarning,
  failures,
  refreshed: jobs.length - failures.length,
  durationMs: Date.now() - refreshT0,
  timings,
  weOk: weResult.ok,
  weError: weResult.ok ? null : weResult.error,
});
// 本地采集快照已写入 data/snapshot.json
console.log(JSON.stringify({ ok: true, durationMs: Date.now() - refreshT0, timings, failures, refreshedAt: nowIso }, null, 2));
await browser.close();
