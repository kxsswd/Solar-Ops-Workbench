import { loadPlatformConfig, requireWeStations } from "./private-platforms.mjs";
import { collectZhihui } from './zhihui.mjs';
import { collectGreenpower } from './greenpower.mjs';
import { observeDevices } from './inverter-reader.mjs';
import { chromium } from 'playwright-core';
import { readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = process.env.SOLAR_DATA_DIR || ROOT;
const localPlatforms = loadPlatformConfig(WORK_DIR);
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
  zhihui: { name: '智慧光伏运营平台', url: localPlatforms.zhihuiUrl },
  greenpower: { name: '华鹰电站网站', url: 'https://91greenpower.com/' },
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

const prevStation = old?.stations?.[0] || {};

async function collectWeReadings(page) {
  const definitions = requireWeStations(localPlatforms);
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

let browser;
try {
  if (platform === 'zhihui' && !localPlatforms.zhihuiUrl) throw new Error('请先在本机 platforms.local.json 中配置智慧光伏入口');
  if (platform === 'zhihui') conf.url = localPlatforms.zhihuiUrl;
  if (platform === 'we-goodwe') requireWeStations(localPlatforms);
  if (!conf.username || !conf.password) {
    throw new Error(`尚未在「账号与本地设置」中填写 ${conf.name} 的账号和密码，请先填写并保存后再采集`);
  }

  await mkdir(AUTH, { recursive: true });
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--ignore-certificate-errors', '--disable-blink-features=AutomationControlled', '--disable-features=Translate', ...(platform === 'zhihui' ? ['--no-proxy-server'] : [])],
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
  page.on('response', response => {
    if (response.status() >= 400) networkLog.push("HTTP " + response.status());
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
    await page.locator('#userName').waitFor({ state: "visible", timeout: 18000 });
    await page.fill('#userName', conf.username);
    await page.fill('#password', conf.password);
    await page.locator('#readAgreetment').check({ force: true }).catch(() => {});
    await page.waitForTimeout(600);
    let image = await capture(page, '#canvas');
    await step('greenpower captcha captured');
    await setState({ status: 'pending', image, message: '请输入图中的字符后点击提交', attempt: 1, platformName: conf.name });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      dialogs.length = 0;
      const code = await waitAnswer();
      await step(`greenpower answer received`);
      await setState({ status: 'verifying', message: `正在提交验证码并登录华鹰平台…`, attempt });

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
            const loginButton = !!document.querySelector('button.loginbtn')?.offsetParent;
            return !loginButton && !inputVisible && (url.includes('/d/index') || url.includes('/generalView') || /厂站概览|电站概览|运行概况/.test(txt));
          },
          null,
          { timeout: 15000 }
        )
        .then(() => true)
        .catch(() => false);

      const afterText = await page.locator('body').innerText().catch(() => '');
      await step(`greenpower loggedIn=${loggedIn}`);

      if (loggedIn) {
        await setState({ status: 'finishing', message: '登录成功，正在抓取华鹰电站与逆变器数据…', image: null });
        const data = await collectGreenpower(page, old);
        await context.storageState({ path: path.join(AUTH, 'greenpower.json') }).catch(() => {});
        const summaryMsg = `华鹰采集成功：${data.stationCount} 站，实时功率 ${data.stations.some(s => s.powerMissing) ? "未读到" : Number(data.powerKw).toFixed(1) + " kW"}`;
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
        [`reason=${reason}`, 'dialogs:', ...dialogs, 'network:', ...networkLog].join('\n'),
        'utf8'
      ).catch(() => {});

      if (/账号或密码错误|账号不存在/.test(reason)) {
        throw new Error(reason);
      }

      await page.locator('#changeImg').click().catch(() => {});
      await page.waitForTimeout(1000);
      image = await capture(page, '#canvas');
      await setState({ status: 'wrong', image, message: reason, attempt: attempt + 1 });
    }
    throw new Error('连续 5 次验证未通过，请确认账号密码无误后重试');
  }

  if (platform === 'zhihui') {
    const watch = observeDevices(page, 'zhihui');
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
      await step(`zhihui answer received`);
      await setState({ status: 'verifying', message: `正在提交验证码并登录智慧光伏…`, attempt });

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
      await step(`zhihui loggedIn=${loggedIn}`);

      if (loggedIn) {
        await setState({ status: 'finishing', message: '登录成功，正在抓取智慧光伏电站数据…', image: null });
        const data = await collectZhihui(page, watch, old, prevStation);
        await context.storageState({ path: path.join(AUTH, 'zhihui.json') }).catch(() => {});
        const summaryMsg = `智慧光伏采集成功：${data.stationCount} 站，实时功率 ${data.stations.some(s => s.powerMissing) ? "未读到" : Number(data.powerKw).toFixed(1) + " kW"}`;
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
        [`reason=${reason}`, 'dialogs:', ...dialogs, 'network:', ...networkLog].join('\n'),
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
      await setState({ status: 'verifying', message: `正在提交验证码并登录 WE 平台…`, attempt });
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
