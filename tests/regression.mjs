import { parsePlantTable, canonicalPlatform, attachPlantDevices, readDevicePages } from "../collector/isolarcloud.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { createSchedule } from "../collector/schedule.mjs";
import { measure, extractDevices, tableDevices, mergeDevices } from "../collector/inverter-reader.mjs";
import { readInverters } from "../collector/zhihui.mjs";
import { greenpowerDevices, updateSummary } from "../collector/greenpower.mjs";

const working = fs.mkdtempSync(path.join(os.tmpdir(), "solar-test-"));
process.env.SOLAR_DATA_DIR = working;
const { recordTelemetry, readTelemetryHistory, appendWeMeteringHistory, readWeMeteringHistory } = await import("../collector/ops-store.mjs");
const bundle = await build({
  stdin: { contents: 'export * from "./src/services/dataService";export * from "./src/utils/telemetry";export * from "./src/utils/storage";',resolveDir: process.cwd() },
  bundle:true, write:false, platform:"node",format:"esm"
});
const api = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const cache = new Map();
globalThis.localStorage = { getItem:k=>cache.get(k), setItem:(k,v)=>cache.set(k,v), removeItem:k=>cache.delete(k) };
test.after(()=>fs.rmSync(working,{recursive:true,force:true}));
const at = new Date(); at.setHours(10,0,0,0);
const station = {name:"测试甲", powerKw:40, todayKwh:25, devices:[{sn:"s1",name:"逆变器1", pAc:0, todayKwh:0,status:"standby"}]};
const fixture = () => ({meta:{lastRefreshAt:at.toISOString()},platforms:[{id:"hopewind",fetchStatus:"live",lastUpdated:at.toISOString(),stations:[structuredClone(station)]}]});
const ledger = { stations:[{id:"A",full:"测试甲项目",short:"甲站",platforms:[{id:"hopewind",platName:"测试甲"}]}] };
const merge=(raw,book=ledger)=>api.mergeRawSnapshotWithLedger(raw,book,"test");

test("15 minute deadlines, repeated sync, restart, busy exclusion, sleep and stop",()=>{
  let now=at.getTime(); const file=path.join(working,"schedule.json");const jobs=[];
  let s=createSchedule(file,()=>now);s.configure(15);
  for(let m=1;m<=45;m++){
    now+=60000;s.configure(15);
    if(m===19)s=createSchedule(file,()=>now);
    s.tick(false,p=>jobs.push([m,p]));
  }
  assert.deepEqual(jobs,[[15,null],[30,null],[45,null]]);
  s.configure(30);now+=30*60000;s.tick(true,()=>assert.fail());
  s.tick(false,p=>jobs.push(p));assert.equal(jobs.length,4);
  s.configure(60);now+=180*60000;s.tick(false,p=>jobs.push(p));s.tick(false,()=>assert.fail());
  s.configure(0);now+=3600000;s.tick(false,()=>assert.fail());assert.equal(s.get().nextAt,null);
  assert.throws(()=>s.configure(1));
});

test("midnight has a single WE attempt, shared with coincident full refresh",()=>{
  let now=new Date(2026,2,12,23,45).getTime();
  const file=path.join(working,"midnight.json");const s=createSchedule(file,()=>now);
  s.configure(15);now+=900000;
  const jobs=[];s.tick(false,p=>jobs.push(p));s.tick(false,p=>jobs.push(p));assert.deepEqual(jobs,[null]);
  s.configure(0);now=new Date(2026,2,14,0,1).getTime();s.tick(false,p=>jobs.push(p));
  createSchedule(file,()=>now).tick(false,()=>assert.fail());assert.deepEqual(jobs[1],["we-goodwe"]);
});

test("history persists, samples deduplicate, disk wins over local cache and manual energy survives",()=>{
  const raw=fixture();
  for(let i=0;i<16;i++){
    raw.platforms[0].stations[0].powerKw=i;
    recordTelemetry(raw,new Date(at.getTime()+i*900000).toISOString());
  }
  recordTelemetry(raw,new Date(at.getTime()+15*900000).toISOString());
  raw.telemetryHistory=readTelemetryHistory();
  assert.equal(raw.telemetryHistory.samples.length,16);
  api.saveManualMonthlyEnergy("2026-05",20);
  const first=merge(raw);
  assert.equal(first.telemetryHistory.samples[0].stations.A,0);
  assert.equal(first.telemetryHistory.samples[0].inverters[first.stations[0].inverters[0].id],0);
  raw.telemetryHistory.samples.at(-1).stations["hopewind::测试甲"]=55;
  const out=merge(raw);api.saveCachedSnapshot(out);
  assert.equal(out.telemetryHistory.samples.at(-1).stations.A,55);
  assert.equal(out.telemetryHistory.manualMonthlyEnergy["2026-05"].totalKwh,20);
  assert.equal(api.loadCachedSnapshot().telemetryHistory,undefined);
  assert.equal(api.loadTelemetryHistory().samples.length,12);
  assert.equal(merge(raw).telemetryHistory.samples.length,16);
});

test("empty/missing series have one timestamped live fallback, no fabricated zero or date",()=>{
  const st=merge(fixture()).stations[0];
  const points=api.stationPoints(st,[],"all","");
  assert.equal(points[0].value,40);assert.ok(points[0].fullLabel.startsWith(api.localDateTimeLabel(at)));
  assert.deepEqual(api.stationPoints({...st,sampledAt:null},[],"all",""),[]);
  assert.deepEqual(api.stationPoints(st,[],"today","1999-09-09"),[]);
  const sample={t:api.localDateTimeLabel(at),ts:at.getTime(),stations:{A:0}};
  assert.equal(api.stationPoints(st,[sample,{...sample,stations:{B:8}}],"all","").length,1);
  assert.equal(api.stationPoints(st,[sample],"all","")[0].value,0);
});

test("positive station output wins over device standby, preserves real alarm and offline",()=>{
  for(const book of [ledger,null]){
    const raw=fixture();const s=raw.platforms[0].stations[0];
    assert.equal(merge(raw,book).stations[0].status,"normal");
    s.alarmCount=1;assert.equal(merge(raw,book).stations[0].status,"warning");
    s.status="offline";assert.equal(merge(raw,book).stations[0].status,"offline");
    s.status="normal";s.alarmCount=0;s.powerKw=0;
    assert.equal(merge(raw,book).stations[0].status,"standby");
    s.powerKw=null;assert.equal(merge(raw,book).stations[0].status,"unknown");
  }
});

test("station name collisions never map to the first ledger entry",()=>{
  const resolve=api.stationResolver(["p1","p2"].map(id=>({id,short:"重复",full:"重复",platforms:[{id,platName:"同名"}]})));
  assert.equal(resolve("同名"),null);assert.equal(resolve("p2::同名"),"p2");
});

test("GoodWe capacity threshold, alarm resolution and local time",()=>{
  const raw=fixture();
  raw.platforms.push({id:"goodwe",stations:[{name:"小站",capacityKwp:194.99},{name:"测试乙",capacityKwp:195}]});
  raw.alarmHistory=[{alarm:{station:"测试甲",platformId:"hopewind",device:"d",title:"告警",startTime:at.toISOString()}}];
  const out=merge(raw);
  assert.ok(out.stations.some(s=>s.full==="测试乙"));assert.ok(!out.stations.some(s=>s.full==="小站"));
  assert.ok(out.alarmHistory.some(a=>a.sid==="A"&&a.msg==="告警"));
});

test("inverter columns reorder, W/Wh units, genuine zero and missing values",()=>{
  assert.equal(measure("0 W"),0);assert.equal(measure("0.3MW"),300);assert.equal(measure("--"),null);assert.equal(measure(null),null);
  const [d]=tableDevices({headers:["设备名称","日发电量(Wh)","设备SN","实时功率(W)","状态"],rows:[["逆变器甲","2,500","SN-1","12300","正常"]]},"hopewind");
  assert.equal(d.pAc,12.3);assert.equal(d.todayKwh,2.5);
  const records=extractDevices({data:{records:[{deviceName:"逆变器甲",sn:"SN-1",power:"--"},{deviceName:"逆变器甲",sn:"SN-2",power:0},{deviceName:"电表",sn:"SN-3",power:3}]}},"zhihui");
  assert.equal(records[0].pAc,null);assert.equal(mergeDevices([d,...records]).length,2);
});

test("Greenpower only derives a missing summary from a complete measured list",()=>{
  const s={devices:[{pAc:3,todayKwh:1},{pAc:4,todayKwh:2}]};
  updateSummary(s,{currentPower:0,dayElectric:null},2,true);
  assert.equal(s.powerKw,0);assert.equal(s.todayKwh,3);
  updateSummary(s,{},3,true);assert.equal(s.powerKw,null);
  updateSummary(s,{},2,true);assert.equal(s.powerKw,7);
});


test("Zhihui nested inverter pages keep IDs distinct, exclude meters and preserve stopped units",()=>{
  const records = [
    {id:"d1",name:"逆变器1",totalActivePower:2.5,dailyPowerGeneration:"4.3",runStatus:1},
    {id:"d2",name:"逆变器1",totalActivePower:0,dailyPowerGeneration:0,runStatus:2},
    {id:"d3",name:"电表1",totalActivePower:7}
  ];
  const result = readInverters({data:{pageInfo:{total:2,records}}});
  const units = mergeDevices(result.devices);
  assert.equal(result.total,2);
  assert.equal(units.length,2);
  assert.equal(units[0].sn,"");
  assert.equal(units[0].todayKwh,4.3);
  assert.equal(units[1].deviceId,"d2");
  assert.equal(units[1].runStatus,"停机");
  assert.equal(units[1].pAc,0);
});

test("Greenpower uses point units, factory scope, and dayElectric rather than load",()=>{
  const payload = { titles:[{pointName:"总有功",unit:"W"}],SSobj:[
    {deviceName:"逆变器1",deviceId:"1",detailList:[{factoryId:"a",pointName:"总有功",value:4200}]},
    {deviceName:"逆变器2",deviceId:"2",detailList:[{factoryId:"b",pointName:"总有功",value:1700}]},
    {deviceName:"电表",detailList:[{factoryId:"a",pointName:"总有功",value:6000}]}
  ]};
  const station = { devices:greenpowerDevices(payload,"a") };
  assert.equal(station.devices.length,1);
  assert.equal(station.devices[0].todayKwh,null);
  updateSummary(station,{totalLoad:0,dayElectric:22.1},1,true);
  assert.equal(station.powerKw,4.2);
  assert.equal(station.todayKwh,22.1);
  assert.ok(station.deviceNote.includes("合计"));
});


test("station table reads first line, dynamic fields, units and missing values",()=>{
  const headers=["电站名称","状态","当日发电量","当前功率","装机容量"];
  const rows=[["示例甲站\n示例说明","故障\n(2)","0.3 MWh","0 W","1.25 MWp"],["示例乙站","正常","--","--","100 kWp"]];
  const [a,b]=parsePlantTable(headers,rows);
  assert.equal(a.name,"示例甲站");
  assert.deepEqual(a.aliases,["示例甲站 示例说明"]);
  assert.equal(a.alarmCount,2);
  assert.equal(a.powerKw,0);
  assert.equal(a.capacityKwp,1250);
  assert.equal(a.todayKwh,300);
  assert.equal(b.powerKw,null);
  assert.equal(b.energyMissing,true);
  assert.equal(b.status,"unknown");
});

test("legacy aliases are counted once across current, history, daily energy, devices and alarms",()=>{
  const name="示例甲站",alias=name+" 示例园区";
  const device={name:"设备甲",sn:"a",stationName:name,pAc:10,todayKwh:3};
  const a={name,capacityKwp:1200,powerKw:10,todayKwh:3,devices:[device]};
  const b={...a,name:alias,powerKw:70,todayKwh:6};
  const p={id:"isolarcloud",fetchStatus:"live",lastUpdated:at.toISOString(),capacityKwp:1200,stations:[b,a]};
  const book={stations:[{id:"L1",short:"测试台账",full:"测试台账",platforms:[{id:p.id,platName:alias}]}]};
  const head="isolarcloud::";
  const samples=[{t:api.localDateTimeLabel(at),ts:at.getTime(),totalKw:80,stations:{[head+alias]:70,[head+name]:10},inverters:{[head+alias+"::a"]:70,[head+name+"::a"]:10}}];
  const out=merge({platforms:[p],telemetryHistory:{samples,dailyEnergy:{"2026-01-02":{totalKwh:9,stations:{[alias]:6,[name]:3}}}},
    alarmHistory:[name,alias].map(station=>({alarm:{platformId:p.id,station,title:"模拟设备告警",device:"a",startTime:at.toISOString()}}))},book);
  assert.equal(out.stations.length,1);
  assert.equal(out.stations[0].id,"L1");
  assert.equal(out.stations[0].powerKw,10);
  assert.equal(out.stations[0].inverters.length,1);
  assert.equal(out.telemetryHistory.samples[0].stations.L1,10);
  assert.equal(out.telemetryHistory.samples[0].totalKw,10);
  assert.deepEqual(Object.values(out.telemetryHistory.samples[0].inverters),[10]);
  assert.equal(out.telemetryHistory.dailyEnergy["2026-01-02"].totalKwh,3);
  assert.equal(out.alarmHistory.filter(r=>r.sid==="L1"&&r.msg==="模拟设备告警").length,1);
  assert.equal(samples[0].totalKw,80);
  assert.equal(p.stations.length,2);
  assert.equal(canonicalPlatform({...p,stationTableVerified:true}).stations.length,2);
  assert.equal(canonicalPlatform({...p,stations:[{...a,id:"a"},{...b,id:"b"}]}).stations.length,2);
  assert.equal(canonicalPlatform({...p,stations:[a,{...b,devices:[{...device,sn:"b"}]}]}).stations.length,2);
  assert.equal(canonicalPlatform({...p,capacityKwp:2400}).stations.length,2);
  assert.throws(()=>attachPlantDevices([a,b],[device,{...device,stationName:alias}]));
});


test("station device pagination waits for changed serials and rejects a repeated page",async()=>{
  const stations = [54,7,14,3].map((count,i)=>({name:"测试站"+i,count}));
  const list=stations.flatMap(s=>Array.from({length:s.count},(_,i)=>[s.name+"设备"+i,"model",s.name+"SN"+i,"正常","5度","3 kW",s.name]));
  const pages=[list.slice(0,20),list.slice(20,40),list.slice(40,60),list.slice(60)];
  let i=0;
  const page={
    locator:selector=>selector.includes("tbody")?{evaluateAll:async()=>pages[i]}:{first:()=>({
      isVisible:async()=>true,isEnabled:async()=>i<pages.length-1,click:async()=>{i++}
    })},
    waitForTimeout:async()=>{}
  };
  const rows=await readDevicePages(page,78);
  const assignment=attachPlantDevices(stations,rows.map(row=>({sn:row[2],stationName:row[6]})));
  assert.deepEqual([...assignment.values()].map(devices=>devices.length),[54,7,14,3]);
  assert.equal(new Set(rows.map(row=>row[2])).size,78);
  i=0;
  pages[2][5]=pages[0][2];
  await assert.rejects(readDevicePages(page,78),/重复/);
});

test("corrupt history never overwritten; empty WE readings never appended",()=>{
  const file=path.join(working,"data","telemetry-history.json"); fs.writeFileSync(file,"{");
  assert.throws(()=>recordTelemetry(fixture()));assert.equal(fs.readFileSync(file,"utf8"),"{");
  assert.equal(appendWeMeteringHistory({stations:[]}),false);
  assert.equal(readWeMeteringHistory().records.length,0);
});