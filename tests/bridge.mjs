import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";

const host = "127.0.0.1";
const portProbe = net.createServer();
portProbe.listen(0,host);
await once(portProbe,"listening");
const port = portProbe.address().port;
portProbe.close();
const dir = fs.mkdtempSync(path.join(os.tmpdir(),"solar-bridge-check-"));
const realTime = process.argv.includes("--real-time");
let bridge;
async function call(route,body,origin) {
  const headers = {"Content-Type":"application/json"};
  if (origin) headers.Origin=origin;
  const r=await fetch("http://"+host+":"+port+"/api/"+route,{method:body?"POST":"GET",body:body&&JSON.stringify(body),headers});
  return {status:r.status, data:await r.json()};
}
async function start() {
  bridge=spawn(process.execPath,["local-bridge.mjs"],{cwd:dir,windowsHide:true,env:{...process.env,SOLAR_BIND_HOST:host,PORT:String(port),SOLAR_DATA_DIR:dir,SOLAR_API_TOKEN:""}});
  bridge.stderr.pipe(process.stderr);
  await Promise.race([once(bridge.stdout,"data"),once(bridge,"exit").then(([code])=>{throw Error("Bridge startup failed "+code)})]);
  assert.equal((await call("health")).data.version,"1.1.1");
}
async function stop() {
  if(bridge && bridge.exitCode===null) {
    const closed=once(bridge,"exit");
    await call("shutdown",{}).catch(()=>bridge.kill());
    await closed;
  }
}
try {
  for(const name of ["local-bridge","schedule","isolarcloud","ops-store","browser-path","secure-credentials"]) {
    fs.copyFileSync("collector/"+name+".mjs",path.join(dir,name+".mjs"));
  }
  // Replace the network worker only. The Bridge, process launch and history store are real.
  fs.writeFileSync(path.join(dir,"refresh.mjs"),[
    'import fs from "node:fs";',
    'import {recordTelemetry} from "./ops-store.mjs";',
    'const at=new Date().toISOString();',
    'const snap={meta:{lastRefreshAt:at},platforms:[{id:"fixture",stations:[{name:"demo",powerKw:50,todayKwh:150}]}]};',
    'if(process.env.REFRESH_ONLY!=="we-goodwe"){recordTelemetry(snap,at);fs.writeFileSync("data/snapshot.json",JSON.stringify(snap));}',
    'fs.writeFileSync("data/refresh-result.json",JSON.stringify({failures:[],weOk:true}));'
  ].join("\n"));
  await start();
  assert.equal((await call("schedule",{autoRefreshMinutes:10})).status,400);
  assert.equal((await call("schedule",{autoRefreshMinutes:15},"https://example.test")).status,403);
  const begin=Date.now();
  const next=(await call("schedule",{autoRefreshMinutes:15})).data.nextAt;
  assert.ok(Math.abs(next-begin-900000)<3000);
  await stop();
  await start();
  assert.equal((await call("schedule")).data.nextAt,next);
  console.log("Bridge setting persisted",new Date().toISOString(),realTime);
  if(realTime) {
    for(let i=1;i<=3;i++){
      await wait(begin + i*900000 + 25000 - Date.now());
      const snap=(await call("snapshot")).data;
      assert.equal(snap.telemetryHistory.samples.length,i);
      const actual=snap.telemetryHistory.samples.at(-1).ts;
      assert.ok(Math.abs(actual-begin-i*900000)<24000);
      console.log("scheduled sample",i,new Date(actual).toISOString());
    }
  } else {
    assert.equal((await call("refresh",{})).status,202);
    for(let i=0;i<60&&(await call("health")).data.refreshing;i++) await wait(150);
    assert.equal((await call("snapshot")).data.telemetryHistory.samples.length,1);
    const file = path.join(dir,"data","snapshot.json");
    const original = fs.readFileSync(file,"utf8");
    const runCaptcha = async () => {
      const start = await call("captcha/start",{platform:"zhihui"});
      assert.equal(start.status,200);
      assert.equal((await call("captcha/answer",{id:"stale",code:"x"})).status,409);
      for(let i=0;i<60;i++){
        const state = (await call("captcha/state")).data;
        if (["done","error"].includes(state.status)) return state.status;
        await wait(100);
      }
      assert.fail("captcha timeout");
    };
    fs.writeFileSync(path.join(dir,"captcha-session.mjs"),[
      'import fs from "node:fs";',
      'const data={stations:[{name:"fixture",powerKw:12,todayKwh:13}]};',
      'fs.writeFileSync("data/captcha-result.json",JSON.stringify({ok:true,platform:process.argv[2],data}));'
    ].join("\n"));
    fs.writeFileSync(file,"{");
    assert.equal(await runCaptcha(),"error");
    assert.equal(fs.readFileSync(file,"utf8"),"{");
    fs.writeFileSync(file,original);
    assert.equal(await runCaptcha(),"done");
    assert.equal((await call("snapshot")).data.platforms.length,2);
  }
  assert.equal((await call("schedule",{autoRefreshMinutes:0})).data.nextAt,null);
  console.log("PASS");
} finally {
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
}