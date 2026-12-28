import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "../collector/node_modules/playwright-core/index.mjs";

const temp = fs.mkdtempSync(path.join(os.tmpdir(),"solar-ui-"));
process.env.SOLAR_DATA_DIR = temp;
const { BROWSER_PATH } = await import("../collector/browser-path.mjs");
let browser;
try {
  browser = await chromium.launch({ executablePath:BROWSER_PATH, headless:true });
  const page = await browser.newPage({viewport:{width:1380,height:880},serviceWorkers:"block"});
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  await page.route("**/*",route=>{
    const u = new URL(route.request().url());
    if (u.origin !== "http://127.0.0.1:4173") return route.abort();
    const root = path.resolve("dist");
    const file = path.resolve(root,"." + (u.pathname === "/" ? "/index.html" : u.pathname));
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404});
    return route.fulfill({path:file});
  });
  await page.addInitScript(()=>{
    const now = Date.now();
    const iso = new Date(now).toISOString();
    window.sampleCount = 3;
    window.schedules = [];
    localStorage.setItem("solar_ops_settings_v2",JSON.stringify({mode:"local-direct",autoRefreshMinutes:15}));
    const snapshot = () => ({
      meta:{lastRefreshAt:iso},
      platforms:[{id:"hopewind",fetchStatus:"live",lastUpdated:iso,stations:[
        {name:"测试甲",powerKw:window.sampleCount===5 ? null : 40,todayKwh:25,capacityKwp:100,devices:[
          {sn:"s1",name:"逆变器1",pAc:0,todayKwh:null,status:"standby"}
        ]}
      ]}],
      alarmHistory:[{alarm:{station:"测试甲",platformId:"hopewind",device:"d",title:"合成历史告警",startTime:iso}}],
      telemetryHistory:{
        samples:Array.from({length:window.sampleCount},(_,i)=>{
          const ts=now-(window.sampleCount-i)*900000;
          const t = new Date(ts - new Date(ts).getTimezoneOffset()*60000).toISOString().slice(0,16).replace("T"," ");
          return {ts,t,totalKw:10*i,stations:{"hopewind::测试甲":10*i},inverters:{"hopewind::测试甲::s1":i}};
        }), dailyEnergy:{}
      }
    });
    window.__TAURI_INTERNALS__ = { invoke: async(command,args)=>{
      if (command === "ensure_embedded_collector") return {ok:true,url:"http://127.0.0.1:18787"};
      if (command !== "bridge_http") return [];
      const endpoint = new URL(args.url).pathname;
      if (endpoint === "/api/schedule") window.schedules.push(JSON.parse(args.body).autoRefreshMinutes);
      const data = endpoint === "/api/snapshot" ? snapshot() : {
        ok:true, version:"1.1.1", refreshing:false,hasSnapshot:true, snapshotRevision:window.sampleCount+1,
        schedule:{minutes:15,nextAt:now+900000,lastAt:null,lastError:null}
      };
      return {ok:true,status:200,body:JSON.stringify(data)};
    }};
  });
  const exact = t=>page.getByText(t,{exact:true}).first();
  const count = n=>page.getByText(new RegExp("共\\s*"+n+"\\s*个采样点")).first().waitFor();
  try {
    await page.goto("http://127.0.0.1:4173/");
    await exact("测试甲").waitFor();
    await exact("当前实时功率").click();
    await exact("单电站曲线").click();
    await exact("全部记录").click();
    await count(3);
    await exact("单逆变器曲线").click();
    await count(3);
    await page.reload();
    await exact("测试甲").click();
    await exact("基础资料与曲线").click();
    await exact("测试甲 实时功率曲线").waitFor();
    await count(3);
    await page.evaluate(()=>{window.sampleCount=4;window.dispatchEvent(new Event("focus"));});
    await count(4);
    await page.getByRole("button",{name:/^逆变器\s*\(1\)/}).first().click();
    await page.getByText("功率 0.0 kW · 日发 未读到").first().waitFor();
    await page.reload();
    await exact("测试甲").waitFor();
    await page.evaluate(()=>{window.sampleCount=5;window.dispatchEvent(new Event("focus"));});
    await page.getByText("功率 未读到",{exact:true}).first().waitFor();
    assert.ok(await page.getByText("未读到",{exact:true}).count()>=2);
    console.log("PASS station, inverter, drawer, focus reload, missing and measured zero");
    await page.reload();
    await exact("测试甲").waitFor();
    await page.getByRole("button",{name:/历史/}).first().click();
    await page.getByText("合成历史告警").first().waitFor();
    await exact("账号与本地设置").click();
    await exact("本地采集、局域网共享与更新").click();
    await page.getByText(/下次自动采集/).waitFor();
    assert.ok((await page.evaluate(()=>window.schedules)).includes(15));
    assert.deepEqual(errors,[]);
    console.log("PASS history and schedule display");
  } catch(e) {
    console.log(errors.slice(0,3),(await page.locator("body").innerText()).slice(-620));
    throw e;
  }
} finally {
  await browser?.close();
  fs.rmSync(temp,{recursive:true,force:true});
}
