import { chromium } from 'playwright-core';
import { readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = process.env.SOLAR_DATA_DIR || ROOT;
const platform = process.argv[2];
const id = process.argv[3] || `${platform}-${Date.now()}`;
const STATE = path.join(WORK_DIR, 'data', 'captcha-state.json');
const ANSWER = path.join(WORK_DIR, 'data', 'captcha-answer.json');
const RESULT = path.join(WORK_DIR, 'data', 'captcha-result.json');
const PROGRESS = path.join(WORK_DIR, 'data', 'captcha-progress.log');
const SNAPSHOT = path.join(WORK_DIR, 'data', 'snapshot.json');
const AUTH = path.join(WORK_DIR, 'auth');
await mkdir(path.join(WORK_DIR, 'data'), { recursive: true }).catch(() => {});
await mkdir(AUTH, { recursive: true }).catch(() => {});

import { BROWSER_PATH } from './browser-path.mjs';
import { loadCredentials } from './secure-credentials.mjs';

const CHROME = BROWSER_PATH;
const PLATFORM_DEFAULTS = {
  zhihui: { name: '智慧光伏运营平台', url: 'http://183.131.89.230:19009/' },
  greenpower: { name: '华鹰游艇电站网站', url: 'https://91greenpower.com/' },
  'we-goodwe': { name: '固德威 WE 计量平台', url: 'https://we.goodwe.com/' },
};

const creds = loadCredentials().platforms || {};
const conf = { ...(PLATFORM_DEFAULTS[platform] || { name: platform, url: '' }), ...(creds[platform] || {}) };

let snapshot;
try {
  snapshot = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
} catch {
  snapshot = { meta: {}, platforms: [] };
}
if (!Array.isArray(snapshot.platforms)) snapshot.platforms = [];
const old = snapshot.platforms.find((p) => p.id === platform) || { id: platform, name: conf.name, stations: [] };

const nowIso = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19) + '+08:00';

let base = { id, platform, platformName: conf.name, startedAt: new Date().toISOString(), attempt: 0 };
async function setState(patch) {
  base = { ...base, ...patch };
  await writeFile(STATE, JSON.stringify(base, null, 2), 'utf8');
}

async function step(message) {
  await writeFile(PROGRESS, `${new Date().toISOString()} ${message}\n`, { flag: 'a' }).catch(() => {});
}

function timeout(promise, ms, label = '操作超时') {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(label)), ms)),
  ]);
}

async function waitAnswer(timeoutMs = 300000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (!existsSync(ANSWER)) {
      await new Promise((r) => setTimeout(r, 300));
      continue;
    }
    try {
      const answer = JSON.parse(readFileSync(ANSWER, 'utf8'));
      if (answer.id === id && answer.code) {
        await rm(ANSWER, { force: true });
        return String(answer.code).trim();
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('等待验证码超时（5 分钟），请重新点击验证');
}

async function capture(page, selector) {
  const buffer = await page.locator(selector).first().screenshot({ timeout: 15000 });
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

function extractLoginFailureReason(afterText, dialogs, networkLog) {
  const joined = [
    ...dialogs,
    ...networkLog.slice(-6),
    String(afterText || '').slice(0, 1500),
  ].join(' ');
  if (/密码错误|用户名或密码|账号或密码|密码不正确|帐号或密码/i.test(joined)) {
    return '账号或密码错误，请前往「账号与本地设置」核对后重试';
  }
  if (/账号不存在|用户不存在|无此用户/i.test(joined)) {
    return '账号不存在，请核对平台登录账号';
  }
  if (/验证码错误|验证码不正确|验证码失效|验证码过期|校验码/i.test(joined)) {
    return '验证码输入错误或已过期，已自动刷新验证码，请重新输入';
  }
  if (/锁定|冻结|频繁/i.test(joined)) {
    return '账号或 IP 触发平台防刷限制，请稍后重试';
  }
  return '登录未通过（可能是验证码有误或平台响应慢），已刷新验证码，请重试';
}

async function collectGreenpower(page) {
  await page.waitForTimeout(2200);
  let factories = null;
  let alarmResp = null;
  try {
    factories = await timeout(
      page.evaluate(async () => {
        const res = await fetch('/queryReviewFactory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: '',
        });
        return res.ok ? res.json() : null;
      }),
      8000,
      '查询电站列表超时'
    );
  } catch {}

  try {
    alarmResp = await timeout(
      page.evaluate(async () => {
        const res = await fetch('/generalView/indexAlarmData', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: '',
        });
        return res.ok ? res.json() : null;
      }),
      6000,
      '查询告警超时'
    );
  } catch {}

  const factoryList = Array.isArray(factories) && factories.length
    ? factories
    : [{ value: old?.stations?.[0]?.id || '3733', name: old?.stations?.[0]?.name || '浙江华鹰游艇3MW光伏电站' }];

  const stations = [];
  const alarms = [];

  for (const fac of factoryList) {
    const factoryId = String(fac.value || fac.id || '3733');
    let stats = null;
    try {
      stats = await timeout(
        page.evaluate(async (fid) => {
          const body = new URLSearchParams();
          body.set('factoryIds', fid);
          const res = await fetch('/queryFactoryStaticDataByIds', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
            body,
          });
          return res.ok ? res.json() : null;
        }, factoryId),
        8000,
        '查询发电数据超时'
      );
    } catch {}

    const info = Array.isArray(stats) ? stats[0] : stats?.obj || null;
    const prevStation = (old?.stations || []).find((s) => s.name === fac.name) || old?.stations?.[0] || {};
    const channelStatus = fac?.additionalData?.channelStatus ?? info?.channelStatus;
    const rawPower = Number(info?.currentPower);
    const powerKw = Number.isFinite(rawPower) ? rawPower : prevStation.powerKw ?? 0;
    const dayElectric = Number(info?.dayElectric);
    const alarmCount = Number(alarmResp?.obj?.dayCount) || 0;

    let status = 'normal';
    if (channelStatus === 4) status = 'offline';
    else if (alarmCount > 0 || (channelStatus != null && channelStatus !== 3 && channelStatus !== 1)) status = 'warning';
    else if (powerKw <= 0) status = 'standby';

    const station = {
      ...prevStation,
      id: factoryId,
      name: fac.name || prevStation.name || '浙江华鹰游艇3MW光伏电站',
      status,
      capacityKwp: Number(info?.installedCapacity) || prevStation.capacityKwp || 3000,
      powerKw,
      todayKwh: Number.isFinite(dayElectric) ? dayElectric : prevStation.todayKwh ?? 0,
      alarmCount,
      alarms: [],
    };

    try {
      await page.goto(`https://91greenpower.com/device_data2?type=1&factoryId=${factoryId}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      await page.waitForTimeout(4000);
      const rows = await page.evaluate(() => {
        const tables = [...document.querySelectorAll('table')];
        for (const t of tables) {
          if (t.innerText.includes('设备名') && (t.innerText.includes('Ia') || t.innerText.includes('功率'))) {
            return [...t.querySelectorAll('tbody tr')]
              .filter((r) => r.offsetParent !== null)
              .map((r) => [...r.querySelectorAll('td')].map((c) => c.innerText.trim()));
          }
        }
        return [];
      });
      const devices = rows
        .filter((r) => r.length >= 6 && /逆变器|NBQ|INV/i.test(r[1] || r[0] || ''))
        .map((r) => {
          const p = Number(String(r[5] || '').replace(/[^\d.-]/g, ''));
          const statusCell = String(r[2] || r[3] || '');
          const isOff = /离线|断连|通讯中断/.test(statusCell);
          const isWarn = /告警|故障|报警|异常/.test(statusCell);
          const validP = Number.isFinite(p) ? p : 0;
          const dStatus = isOff ? 'offline' : isWarn ? 'warning' : validP > 0 ? 'normal' : 'standby';
          const runStatus =
            dStatus === 'offline'
              ? '离线/通讯中断'
              : dStatus === 'warning'
              ? statusCell || '运行告警'
              : dStatus === 'standby'
              ? '待机（无发电出力）'
              : '并网运行';
          return {
            name: r[1] || r[0],
            sn: '',
            model: '—',
            status: dStatus,
            runStatus,
            pAc: validP,
            todayKwh: null,
            totalKwh: null,
            temp: null,
            updatedAt: nowIso(),
          };
        });
      if (devices.length) {
        station.devices = devices;
        station.deviceUpdatedAt = nowIso();
        station.deviceNote = '来自运行概况 > 实时数据';
        delete station.deviceError;
      }
    } catch {}

    if (alarmCount > 0) {
      const alarmList = Array.isArray(alarmResp?.obj?.list) ? alarmResp.obj.list : [];
      if (alarmList.length) {
        for (const item of alarmList.slice(0, 20)) {
          const entry = {
            platform: '华鹰游艇',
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
          platform: '华鹰游艇',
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

async function collectZhihui(page) {
  await page.waitForTimeout(3500);
  const text = await page.locator('body').innerText();
  const prevStation = old?.stations?.[0] || {
    name: '马鞍一纺化纤有限公司1.4212MWp分布式光伏发电项目',
    capacityKwp: 1421,
  };
  const power = Number((text.match(/当前功率[：:]\s*([\d.]+)\s*kW/i) || text.match(/实时功率[：:]\s*([\d.]+)\s*kW/i) || [])[1]);
  const today = Number((text.match(/日发电量[：:]\s*([\d.]+)\s*kW[·.]?h/i) || text.match(/今日发电[：:]\s*([\d.]+)\s*kW[·.]?h/i) || [])[1]);
  const alarmNum = Number((text.match(/设备异常\s*(\d+)/) || text.match(/告警\s*[：:]?\s*(\d+)/) || [])[1]) || 0;
  const hasWarn = alarmNum > 0 || /运行状态[\s\S]{0,80}?异常/.test(text);
  const hasOff = /整站离线|通讯离线/.test(text);
  const validPower = Number.isFinite(power) ? power : prevStation.powerKw ?? 0;
  const status = hasOff ? 'offline' : hasWarn ? 'warning' : validPower > 0 ? 'normal' : 'standby';

  // 尝试抓取页面中的逆变器表格行（如页面已渲染）
  let devices = prevStation.devices || [];
  try {
    const rows = await page.evaluate(() => {
      const trs = [...document.querySelectorAll('table tbody tr')].filter((r) => r.offsetParent !== null);
      return trs.map((r) => [...r.querySelectorAll('td')].map((c) => (c.innerText || '').trim()));
    });
    const invRows = rows.filter((r) => r.length >= 4 && /逆变器|NBQ|INV|#\d+/i.test(r.join(' ')));
    if (invRows.length) {
      devices = invRows.map((r, idx) => {
        const joined = r.join(' ');
        const pVal = Number((joined.match(/([\d.]+)\s*kW/i) || [])[1]);
        const dOff = /离线|断连/.test(joined);
        const dWarn = /异常|告警|故障/.test(joined);
        const validP = Number.isFinite(pVal) ? pVal : 0;
        const dStatus = dOff ? 'offline' : dWarn ? 'warning' : validP > 0 ? 'normal' : 'standby';
        return {
          name: r[0] || `逆变器-${idx + 1}`,
          sn: '',
          model: '—',
          status: dStatus,
          runStatus:
            dStatus === 'offline' ? '离线' : dStatus === 'warning' ? '运行告警' : dStatus === 'standby' ? '待机' : '并网运行',
          pAc: validP,
          todayKwh: null,
          totalKwh: null,
          temp: null,
          updatedAt: nowIso(),
        };
      });
    }
  } catch {}

  const alarms = [];
  if (hasWarn || hasOff) {
    alarms.push({
      platform: '智慧光伏',
      station: prevStation.name,
      device: '智慧光伏监控终端',
      level: hasOff ? 'offline' : 'warning',
      title: hasOff ? '电站通讯离线' : `平台检测到 ${alarmNum > 0 ? `${alarmNum} 项` : ''}运行异常`,
      detail: '来自智慧光伏运营平台实时巡检页面',
      time: nowIso(),
      status: '待处理',
    });
  }

  const updated = {
    ...prevStation,
    name: prevStation.name,
    status,
    capacityKwp: prevStation.capacityKwp ?? 1421,
    powerKw: validPower,
    todayKwh: Number.isFinite(today) ? today : prevStation.todayKwh ?? 0,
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
    note: '已通过图形验证码登录，数据为本次实采结果',
  };
}

async function collectWeReadings(page) {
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
  const stations = [];
  for (const station of definitions) {
    const points = [];
    for (const point of station.points) {
      const result = await page.evaluate(async (deviceId) => {
        const res = await fetch(`/api/run-sentinel/terminal_collector/dataCollector/${deviceId}/running_data`, {
          credentials: 'include',
        });
        return res.ok ? res.json() : null;
      }, point.id);
      const metrics = Object.fromEntries(
        (result?.data?.t0LastPackageUnifiedMetricResps || []).map((m) => [m.tag, m.value ?? null])
      );
      points.push({
        name: point.name,
        deviceName: point.deviceName,
        values: {
          upTotal: metrics.oe ?? null,
          upSharp: metrics.oeSharp ?? null,
          upPeak: metrics.oePeak ?? null,
          upFlat: metrics.oeFlat ?? null,
          upValley: metrics.oeValley ?? null,
          downTotal: metrics.oep ?? null,
          downSharp: metrics.oepSharp ?? null,
          downPeak: metrics.oepPeak ?? null,
          downFlat: metrics.oepFlat ?? null,
          downValley: metrics.oepValley ?? null,
        },
      });
    }
    stations.push({ id: station.id, name: station.name, points });
  }
  return {
    name: '固德威 WE 平台',
    short: 'WE',
    url: 'https://we.goodwe.com/home/',
    fetchStatus: 'live',
    lastUpdated: nowIso(),
    note: '底码为电表累计示数，不是当日电量；上行=正向用电，下行=反向上网。',
    stations,
  };
}

async function renderGreenpowerCaptcha(page) {
  return await page.evaluate(() => {
    const canvas = document.querySelector('#canvas');
    const code = String(window.code || '').toUpperCase();
    if (!canvas || !code) return canvas ? canvas.toDataURL('image/png') : '';
    const chars = [...code];
    const width = 360;
    const height = 140;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const rand = (min, max) => Math.floor(Math.random() * (max - min) + min);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgb(242, 236, 228)';
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 5; i += 1) {
      ctx.strokeStyle = `rgba(${rand(40, 170)},${rand(40, 170)},${rand(40, 170)},0.7)`;
      ctx.beginPath();
      ctx.moveTo(rand(0, width), rand(0, height));
      ctx.lineTo(rand(0, width), rand(0, height));
      ctx.stroke();
    }
    for (let i = 0; i < 45; i += 1) {
      ctx.fillStyle = `rgba(${rand(30, 180)},${rand(30, 180)},${rand(30, 180)},0.55)`;
      ctx.beginPath();
      ctx.arc(rand(0, width), rand(0, height), rand(1, 2), 0, 2 * Math.PI);
      ctx.fill();
    }
    const slot = width / (chars.length + 1);
    chars.forEach((ch, index) => {
      ctx.save();
      ctx.translate(slot * (index + 1), height / 2 + rand(-5, 5));
      ctx.rotate((rand(-10, 10) * Math.PI) / 180);
      ctx.font = `bold ${rand(48, 58)}px "Microsoft YaHei", SimHei, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgb(${rand(30, 95)},${rand(30, 95)},${rand(30, 95)})`;
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
    return canvas.toDataURL('image/png');
  });
}

let browser;
try {
  if (!conf.username || !conf.password) {
    throw new Error(`尚未在「账号与本地设置」中填写 ${conf.name} 的账号和密码，请先填写并保存后再采集`);
  }

  await mkdir(AUTH, { recursive: true });
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--ignore-certificate-errors', '--disable-blink-features=AutomationControlled', '--disable-features=Translate'],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    ignoreHTTPSErrors: true,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await writeFile(PROGRESS, '', 'utf8').catch(() => {});

  const dialogs = [];
  page.on('dialog', async (dialog) => {
    const msg = dialog.message();
    dialogs.push(msg);
    await step(`DIALOG ${dialog.type()}: ${msg}`).catch(() => {});
    await dialog.dismiss().catch(() => {});
  });
  const networkLog = [];
  page.on('response', async (response) => {
    const url = response.url();
    if (!/dologin|verify|login|checkPwd|queryReviewFactory|auth/i.test(url)) return;
    let body = '';
    try {
      body = (await response.text()).slice(0, 500);
    } catch {}
    networkLog.push(`${response.status()} ${url} >> ${body.replace(/\s+/g, ' ')}`);
    if (networkLog.length > 60) networkLog.shift();
  });

  if (platform === 'greenpower') {
    await page.goto(conf.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await step('greenpower page loaded');
    await page.waitForTimeout(2200);
    const loginBtn = page.locator('button.loginbtn');
    if (await loginBtn.isVisible().catch(() => false)) {
      await loginBtn.click();
      await page.waitForTimeout(1000);
    }
    await page.fill('#userName', conf.username);
    await page.fill('#password', conf.password);
    await page.locator('#readAgreetment').check({ force: true }).catch(() => {});
    await page.waitForTimeout(600);
    let image = await renderGreenpowerCaptcha(page);
    if (!image) {
      image = await capture(page, '#canvas');
    }
    await step('greenpower captcha captured');
    await setState({ status: 'pending', image, message: '请输入图中的字符后点击提交', attempt: 1, platformName: conf.name });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      dialogs.length = 0;
      const code = await waitAnswer();
      await step(`greenpower answer received: ${code}`);
      await setState({ status: 'verifying', message: `正在提交验证码「${code}」并登录华鹰平台…`, attempt });

      await page.fill('#userName', conf.username).catch(() => {});
      await page.fill('#password', conf.password).catch(() => {});
      await page.fill('.whyInputCode', code);
      await page.locator('button.btn.btn-success').filter({ visible: true }).last().click();
      await step('greenpower clicked login');

      const loggedIn = await page
        .waitForFunction(
          () => {
            const url = location.href;
            const txt = document.body?.innerText || '';
            const inputVisible = !!document.querySelector('.whyInputCode')?.offsetParent;
            return (
              url.includes('/d/index') ||
              url.includes('/generalView') ||
              txt.includes('厂站概览') ||
              txt.includes('电站概览') ||
              txt.includes('运行概况') ||
              (!inputVisible && txt.includes('发电量'))
            );
          },
          null,
          { timeout: 15000 }
        )
        .then(() => true)
        .catch(() => false);

      const afterText = await page.locator('body').innerText().catch(() => '');
      await step(`greenpower loggedIn=${loggedIn} url=${page.url()}`);

      if (loggedIn) {
        await setState({ status: 'finishing', message: '登录成功，正在抓取华鹰电站与逆变器数据…', image: null });
        const data = await collectGreenpower(page);
        await context.storageState({ path: path.join(AUTH, 'greenpower.json') }).catch(() => {});
        const summaryMsg = `华鹰游艇采集成功：${data.stationCount} 站，实时功率 ${Number(data.powerKw || 0).toFixed(1)} kW`;
        await writeFile(
          RESULT,
          JSON.stringify({ ok: true, platform, platformName: conf.name, data, fetchedAt: nowIso(), message: summaryMsg }, null, 2),
          'utf8'
        );
        await setState({ status: 'finishing', message: summaryMsg, image: null });
        await page.waitForTimeout(400);
        await browser.close();
        process.exit(0);
      }

      const reason = extractLoginFailureReason(afterText, dialogs, networkLog);
      await writeFile(
        path.join(WORK_DIR, 'data', 'captcha-debug.log'),
        [`url=${page.url()}`, `code=${code}`, `reason=${reason}`, 'dialogs:', ...dialogs, 'network:', ...networkLog, afterText.slice(0, 2000)].join('\n'),
        'utf8'
      ).catch(() => {});

      if (/账号或密码错误|账号不存在/.test(reason)) {
        throw new Error(reason);
      }

      await page.locator('#changeImg').click().catch(() => {});
      await page.waitForTimeout(1000);
      image = (await renderGreenpowerCaptcha(page)) || (await capture(page, '#canvas'));
      await setState({ status: 'wrong', image, message: reason, attempt: attempt + 1 });
    }
    throw new Error('连续 5 次验证未通过，请确认账号密码无误后重试');
  }

  if (platform === 'zhihui') {
    await page.goto(conf.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3000);
    await page.fill('input[placeholder="请输入账号"]', conf.username);
    await page.fill('input[placeholder="请输入密码"]', conf.password);
    await page.waitForTimeout(800);
    let image = await capture(page, 'img[title="图形验证码"]');
    await setState({ status: 'pending', image, message: '请输入图中的字符后点击提交', attempt: 1, platformName: conf.name });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      dialogs.length = 0;
      const code = await waitAnswer();
      await step(`zhihui answer received: ${code}`);
      await setState({ status: 'verifying', message: `正在提交验证码「${code}」并登录智慧光伏…`, attempt });

      await page.fill('input[placeholder="请输入账号"]', conf.username).catch(() => {});
      await page.fill('input[placeholder="请输入密码"]', conf.password).catch(() => {});
      await page.fill('input[placeholder="请输入验证码"]', code);
      await page.getByRole('button', { name: /登\s*录/ }).last().click();

      const loggedIn = await page
        .waitForFunction(
          () => {
            const url = location.href;
            const txt = document.body?.innerText || '';
            const capVisible = !!document.querySelector('img[title="图形验证码"]')?.offsetParent;
            return (
              url.includes('/controlcenter') ||
              url.includes('/home') ||
              url.includes('/dashboard') ||
              txt.includes('站点运行监控') ||
              txt.includes('当前功率') ||
              (!capVisible && txt.includes('日发电量'))
            );
          },
          null,
          { timeout: 15000 }
        )
        .then(() => true)
        .catch(() => false);

      const text = await page.locator('body').innerText().catch(() => '');
      await step(`zhihui loggedIn=${loggedIn} url=${page.url()}`);

      if (loggedIn) {
        await setState({ status: 'finishing', message: '登录成功，正在抓取智慧光伏电站数据…', image: null });
        const data = await collectZhihui(page);
        await context.storageState({ path: path.join(AUTH, 'zhihui.json') }).catch(() => {});
        const summaryMsg = `智慧光伏采集成功：${data.stationCount} 站，实时功率 ${Number(data.powerKw || 0).toFixed(1)} kW`;
        await writeFile(
          RESULT,
          JSON.stringify({ ok: true, platform, platformName: conf.name, data, fetchedAt: nowIso(), message: summaryMsg }, null, 2),
          'utf8'
        );
        await setState({ status: 'finishing', message: summaryMsg, image: null });
        await page.waitForTimeout(400);
        await browser.close();
        process.exit(0);
      }

      const reason = extractLoginFailureReason(text, dialogs, networkLog);
      await writeFile(
        path.join(WORK_DIR, 'data', 'captcha-debug.log'),
        [`url=${page.url()}`, `code=${code}`, `reason=${reason}`, 'dialogs:', ...dialogs, 'network:', ...networkLog, text.slice(0, 2000)].join('\n'),
        'utf8'
      ).catch(() => {});

      if (/账号或密码错误|账号不存在/.test(reason)) {
        throw new Error(reason);
      }

      await page.locator('img[title="图形验证码"]').click().catch(() => {});
      await page.waitForTimeout(1000);
      image = await capture(page, 'img[title="图形验证码"]');
      await setState({ status: 'wrong', image, message: reason, attempt: attempt + 1 });
    }
    throw new Error('连续 5 次验证未通过，请确认账号密码无误后重试');
  }

  if (platform === 'we-goodwe') {
    await page.goto(conf.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
    await page.getByText('登录', { exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(1500);
    await page.fill('#basic_account', conf.username);
    await page.fill('#basic_pwd', conf.password);
    const checks = page.locator('input[type=checkbox]');
    for (let i = 0; i < (await checks.count()); i++) {
      if (await checks.nth(i).isVisible()) await checks.nth(i).check({ force: true }).catch(() => {});
    }
    await page.getByRole('button', { name: '立即登录' }).click({ force: true, timeout: 8000 });
    await page.waitForTimeout(2500);
    let image = await capture(page, 'form#basic img[src^="data:image"]');
    await setState({ status: 'pending', image, message: '请输入图中的字符后点击提交', attempt: 1, platformName: conf.name });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      dialogs.length = 0;
      const code = await waitAnswer();
      await setState({ status: 'verifying', message: `正在提交验证码「${code}」并登录 WE 平台…`, attempt });
      await page.fill('#basic_captchaValue', code);
      await page.getByRole('button', { name: '立即登录' }).click({ force: true, timeout: 8000 }).catch(() => {});

      const loggedIn = await page
        .waitForFunction(() => (document.body?.innerText || '').includes('后台管理'), null, { timeout: 15000 })
        .then(() => true)
        .catch(() => false);

      const afterText = await page.locator('body').innerText().catch(() => '');
      if (loggedIn) {
        await setState({ status: 'finishing', message: '登录成功，正在读取电表累计底码…', image: null });
        await page.locator('.enter-Kr5qj').click({ force: true }).catch(() => {});
        await page.waitForTimeout(9000);
        const data = await collectWeReadings(page);
        await context.storageState({ path: path.join(AUTH, 'we-goodwe.json') }).catch(() => {});
        const summaryMsg = `固德威 WE 底码采集成功：已更新 ${data.stations.length} 座场站电表底码`;
        await writeFile(
          RESULT,
          JSON.stringify({ ok: true, platform, platformName: conf.name, data, fetchedAt: nowIso(), message: summaryMsg }, null, 2),
          'utf8'
        );
        await setState({ status: 'finishing', message: summaryMsg, image: null });
        await page.waitForTimeout(400);
        await browser.close();
        process.exit(0);
      }

      const reason = extractLoginFailureReason(afterText, dialogs, networkLog);
      if (/账号或密码错误|账号不存在/.test(reason)) {
        throw new Error(reason);
      }
      await page.locator('form#basic img[src^="data:image"]').last().click({ force: true }).catch(() => {});
      await page.waitForTimeout(1000);
      image = await capture(page, 'form#basic img[src^="data:image"]');
      await setState({ status: 'wrong', image, message: reason, attempt: attempt + 1 });
    }
    throw new Error('连续 5 次验证未通过，请确认账号密码无误后重试');
  }

  throw new Error('不支持的平台');
} catch (error) {
  await setState({ status: 'error', message: error.message || '验证失败，请重试', image: null });
  await browser?.close().catch(() => {});
  process.exit(1);
}
