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
import { recognizeCaptchaDataUrl } from './ocr.mjs';
const CHROME = BROWSER_PATH;
import { loadCredentials } from './secure-credentials.mjs';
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

const pad = (n) => String(n).padStart(2, '0');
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
    if (!existsSync(ANSWER)) { await new Promise((r) => setTimeout(r, 400)); continue; }
    try {
      const answer = JSON.parse(readFileSync(ANSWER, 'utf8'));
      if (answer.id === id && answer.code) {
        await rm(ANSWER, { force: true });
        return String(answer.code);
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('等待验证码超时，请重新点击验证');
}

async function capture(page, selector) {
  const buffer = await page.locator(selector).screenshot({ timeout: 15000 });
  return `data:image/png;base64,${buffer.toString('base64')}`;
}


async function tryAutoCaptcha(image, platform) {
  try {
    const ocr = await recognizeCaptchaDataUrl(image, platform);
    await step(`ocr text=${ocr.text || ''} conf=${ocr.confidence || 0} ok=${!!ocr.ok}`);
    if (ocr.ok && ocr.confidence >= 20) return ocr;
  } catch (error) {
    await step(`ocr failed: ${error.message || error}`);
  }
  return null;
}

async function collectGreenpower(page) {
  await page.waitForTimeout(2500);
  let stations = null;
  let stats = null;
  let alarm = null;
  try {
    stations = await timeout(page.evaluate(async () => {
      const res = await fetch('/queryReviewFactory', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: '' });
      return res.ok ? res.json() : null;
    }), 6000, '查询电站超时');
  } catch {}
  const factoryId = stations?.[0]?.value || old?.stations?.[0]?.id || '3733';
  try {
    stats = await timeout(page.evaluate(async (factoryId) => {
      const body = new URLSearchParams();
      body.set('factoryIds', factoryId);
      const res = await fetch('/queryFactoryStaticDataByIds', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body });
      return res.ok ? res.json() : null;
    }, factoryId), 6000, '查询发电数据超时');
  } catch {}
  try {
    alarm = await timeout(page.evaluate(async () => {
      const res = await fetch('/generalView/indexAlarmData', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: '' });
      return res.ok ? res.json() : null;
    }), 5000, '查询告警超时');
  } catch {}

  const info = Array.isArray(stats) ? stats[0] : stats?.obj || null;
  const channelStatus = stations?.[0]?.additionalData?.channelStatus ?? info?.channelStatus;
  const status = channelStatus === 3 ? 'normal' : channelStatus === 4 ? 'offline' : 'warning';
  const stationName = stations?.[0]?.name || old?.stations?.[0]?.name || '浙江华鹰游艇3MW光伏电站';
  const dayElectric = Number(info?.dayElectric);
  const alarmCount = Number(alarm?.obj?.dayCount) || 0;
  const station = {
    ...(old?.stations?.[0] || {}),
    name: stationName,
    status,
    capacityKwp: old?.stations?.[0]?.capacityKwp ?? 3000,
    powerKw: Number.isFinite(Number(info?.currentPower)) && Number(info?.currentPower) > 0 ? Number(info.currentPower) : null,
    todayKwh: Number.isFinite(dayElectric) ? dayElectric : old?.stations?.[0]?.todayKwh ?? null,
    alarmCount,
  };
  try {
    await page.goto(`https://91greenpower.com/device_data2?type=1&factoryId=${factoryId}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(5000);
    const rows = await page.evaluate(() => {
      const tables = [...document.querySelectorAll('table')];
      for (const t of tables) {
        if (t.innerText.includes('设备名') && t.innerText.includes('Ia')) {
          return [...t.querySelectorAll('tbody tr')]
            .filter((r) => r.offsetParent !== null)
            .map((r) => [...r.querySelectorAll('td')].map((c) => c.innerText.trim()));
        }
      }
      return [];
    });
    const devices = rows
      .filter((r) => r.length >= 9 && /逆变器/.test(r[1] || ''))
      .map((r) => {
        const p = Number(r[5]);
        const running = Number.isFinite(p) && p > 0;
        return {
          name: r[1],
          sn: '',
          model: '—',
          status: running ? 'normal' : 'warning',
          runStatus: running ? '运行中' : '待机/无功率',
          pAc: Number.isFinite(p) ? p : null,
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
  return {
    ...old,
    lastUpdated: nowIso(),
    fetchStatus: 'live',
    capacityKwp: station.capacityKwp,
    powerKw: station.powerKw,
    todayKwh: station.todayKwh,
    stationCount: 1,
    normalCount: status === 'normal' ? 1 : 0,
    warningCount: status === 'warning' ? 1 : 0,
    offlineCount: status === 'offline' ? 1 : 0,
    alarmCount,
    alarms: [],
    stations: [station],
    note: '已通过图形验证码重新登录，数据为本次采集结果',
  };
}

async function collectZhihui(page) {
  await page.waitForTimeout(5000);
  const text = await page.locator('body').innerText();
  const station = old?.stations?.[0] || { name: '马鞍一纺化纤有限公司1.4212MWp分布式光伏发电项目', capacityKwp: 1421 };
  const power = Number((text.match(/当前功率：\s*([\d.]+)\s*kW/) || [])[1]);
  const today = Number((text.match(/日发电量：\s*([\d.]+)\s*kW·h/) || [])[1]);
  const status = /运行状态[\s\S]{0,80}?异常|设备异常\s*[1-9]/.test(text) ? 'warning' : /离线/.test(text) ? 'offline' : 'normal';
  const updated = {
    ...station,
    name: station.name,
    status,
    capacityKwp: station.capacityKwp ?? 1421,
    powerKw: Number.isFinite(power) ? power : station.powerKw ?? null,
    todayKwh: Number.isFinite(today) ? today : station.todayKwh ?? null,
    alarmCount: 0,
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
    alarmCount: 0,
    alarms: [],
    stations: [updated],
    note: '已通过图形验证码重新登录，数据为本次采集结果',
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
        const res = await fetch(`/api/run-sentinel/terminal_collector/dataCollector/${deviceId}/running_data`, { credentials: 'include' });
        return res.ok ? res.json() : null;
      }, point.id);
      const metrics = Object.fromEntries((result?.data?.t0LastPackageUnifiedMetricResps || []).map((m) => [m.tag, m.value ?? null]));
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
  await mkdir(AUTH, { recursive: true });
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--ignore-certificate-errors', '--disable-blink-features=AutomationControlled', '--disable-features=Translate'],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 3,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    ignoreHTTPSErrors: true,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await writeFile(PROGRESS, '', 'utf8').catch(() => {});
  page.on('dialog', async (dialog) => {
    await step(`DIALOG ${dialog.type()}: ${dialog.message()}`).catch(() => {});
    await dialog.dismiss().catch(() => {});
  });
  const networkLog = [];
  page.on('response', async (response) => {
    const url = response.url();
    if (!/dologin|verify|login|checkPwd|queryReviewFactory/i.test(url)) return;
    let body = '';
    try { body = (await response.text()).slice(0, 500); } catch {}
    networkLog.push(`${response.status()} ${url} >> ${body.replace(/\s+/g, ' ')}`);
    if (networkLog.length > 60) networkLog.shift();
  });

  if (platform === 'greenpower') {
    await page.goto(conf.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await step('page loaded');
    await page.waitForTimeout(3000);
    await page.locator('button.loginbtn').click();
    await page.waitForTimeout(1200);
    await page.fill('#userName', conf.username);
    await page.fill('#password', conf.password);
    await page.locator('#readAgreetment').check({ force: true }).catch(() => {});
    await page.waitForTimeout(800);
    let image = await renderGreenpowerCaptcha(page);
    await step('captcha captured');
    await setState({ status: 'pending', image, message: '请输入图中的字符', attempt: 1, platformName: conf.name });
    let autoTried = false;

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      let code = null;
      if (!autoTried) {
        autoTried = true;
        const ocr = await tryAutoCaptcha(image, 'greenpower');
        if (ocr) {
          code = ocr.text;
          await setState({ status: 'verifying', message: `本地识别：${code}，正在验证…`, attempt, ocr: { text: code, confidence: ocr.confidence } });
        }
      }
      if (!code) {
        code = await waitAnswer();
        await step(`answer received ${code}`);
        await setState({ status: 'verifying', message: '正在验证…', attempt });
      }
      await page.fill('.whyInputCode', code);
      await page.locator('button.btn.btn-success').filter({ visible: true }).last().click();
      await step('clicked login');
      await page.waitForTimeout(9000);
      await step(`wait done url=${page.url()}`);
      const afterText = await page.locator('body').innerText();
      await step('body read');
      const success = page.url().includes('/d/index') || afterText.includes('厂站概览');
      await step(`success=${success}`);
      if (success) {
        await step('collecting greenpower');
        const data = await collectGreenpower(page);
        await step('collected greenpower');
        await context.storageState({ path: path.join(AUTH, 'greenpower.json') }).catch(() => {});
        await writeFile(RESULT, JSON.stringify({ ok: true, platform, platformName: conf.name, data, fetchedAt: nowIso(), message: '华鹰游艇数据已更新' }, null, 2), 'utf8');
        await setState({ status: 'finishing', message: '验证成功，正在更新数据…', image: null });
        await page.waitForTimeout(600);
        await browser.close();
        process.exit(0);
      }
      await writeFile(path.join(ROOT, 'data', 'captcha-debug.log'), [
        `url=${page.url()}`,
        `code=${code}`,
        'network:',
        ...networkLog,
        afterText.slice(0, 3000),
      ].join('\n'), 'utf8').catch(() => {});
      await timeout(page.screenshot({ path: path.join(ROOT, 'data', 'captcha-debug.png') }), 3000).catch(() => {});
      await page.locator('#changeImg').click().catch(() => {});
      await page.waitForTimeout(1200);
      image = await renderGreenpowerCaptcha(page);
      await setState({ status: 'wrong', image, message: '验证码未通过，已换一张，请重新输入', attempt: attempt + 1 });
    }
    throw new Error('连续多次验证码未通过，请重新点击验证');
  }

  if (platform === 'zhihui') {
    await page.goto(conf.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(4000);
    await page.fill('input[placeholder="请输入账号"]', conf.username);
    await page.fill('input[placeholder="请输入密码"]', conf.password);
    await page.waitForTimeout(1200);
    let image = await capture(page, 'img[title="图形验证码"]');
    await setState({ status: 'pending', image, message: '请输入图中的字符', attempt: 1, platformName: conf.name });
    let autoTried = false;

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      let code = null;
      if (!autoTried) {
        autoTried = true;
        const ocr = await tryAutoCaptcha(image, 'zhihui');
        if (ocr) {
          code = ocr.text;
          await setState({ status: 'verifying', message: `本地识别：${code}，正在验证…`, attempt, ocr: { text: code, confidence: ocr.confidence } });
        }
      }
      if (!code) {
        code = await waitAnswer();
        await setState({ status: 'verifying', message: '正在验证…', attempt });
      }
      await page.fill('input[placeholder="请输入验证码"]', code);
      await page.getByRole('button', { name: /登\s*录/ }).last().click();
      await page.waitForTimeout(9000);
      const text = await page.locator('body').innerText();
      if (page.url().includes('/controlcenter') || text.includes('站点运行监控')) {
        const data = await collectZhihui(page);
        await context.storageState({ path: path.join(AUTH, 'zhihui.json') }).catch(() => {});
        await writeFile(RESULT, JSON.stringify({ ok: true, platform, platformName: conf.name, data, fetchedAt: nowIso(), message: '智慧光伏数据已更新' }, null, 2), 'utf8');
        await setState({ status: 'finishing', message: '验证成功，正在更新数据…', image: null });
        await page.waitForTimeout(600);
        await browser.close();
        process.exit(0);
      }
      await page.locator('img[title="图形验证码"]').click().catch(() => {});
      await page.waitForTimeout(1200);
      image = await capture(page, 'img[title="图形验证码"]');
      await setState({ status: 'wrong', image, message: '验证码未通过，已换一张，请重新输入', attempt: attempt + 1 });
    }
    throw new Error('连续多次验证码未通过，请重新点击验证');
  }

  if (platform === 'we-goodwe') {
    await page.goto(conf.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    await page.getByText('登录', { exact: true }).first().click();
    await page.waitForTimeout(1500);
    await page.fill('#basic_account', conf.username);
    await page.fill('#basic_pwd', conf.password);
    const checks = page.locator('input[type=checkbox]');
    for (let i = 0; i < await checks.count(); i++) if (await checks.nth(i).isVisible()) await checks.nth(i).check({ force: true }).catch(() => {});
    await page.getByRole('button', { name: '立即登录' }).click({ force: true, timeout: 8000 });
    await page.waitForTimeout(2500);
    let image = await capture(page, 'form#basic img[src^="data:image"]');
    await setState({ status: 'pending', image, message: '请输入图中的字符', attempt: 1, platformName: conf.name });

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const code = await waitAnswer();
      await setState({ status: 'verifying', message: '正在验证…', attempt });
      await page.fill('#basic_captchaValue', code);
      await page.getByRole('button', { name: '立即登录' }).click({ force: true, timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(12000);
      const afterText = await page.locator('body').innerText();
      if (afterText.includes('后台管理')) {
        await page.locator('.enter-Kr5qj').click({ force: true }).catch(() => {});
        await page.waitForTimeout(11000);
        const data = await collectWeReadings(page);
        await context.storageState({ path: path.join(AUTH, 'we-goodwe.json') }).catch(() => {});
        await writeFile(RESULT, JSON.stringify({ ok: true, platform, platformName: conf.name, data, fetchedAt: nowIso(), message: 'WE 平台底码已更新' }, null, 2), 'utf8');
        await setState({ status: 'finishing', message: '验证成功，正在更新底码…', image: null });
        await page.waitForTimeout(600);
        await browser.close();
        process.exit(0);
      }
      await page.locator('form#basic img[src^="data:image"]').last().click({ force: true }).catch(() => {});
      await page.waitForTimeout(1200);
      image = await capture(page, 'form#basic img[src^="data:image"]');
      await setState({ status: 'wrong', image, message: '验证码未通过，已换一张，请重新输入', attempt: attempt + 1 });
    }
    throw new Error('连续多次验证码未通过，请重新点击验证');
  }

  throw new Error('不支持的平台');
} catch (error) {
  await setState({ status: 'error', message: error.message || '验证失败，请重试', image: null });
  await browser?.close().catch(() => {});
  process.exit(1);
}
