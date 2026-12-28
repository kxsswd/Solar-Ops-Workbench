import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { validatePlatformConfig } from "../collector/platform-config.mjs";
import { loadPlatformConfig, requireWeStations } from "../collector/private-platforms.mjs";

const mock = {
  zhihuiUrl: "https://example.test/",
  weStations: [{id:"01", name:"示例站", points:[{ id:"001", name:"示例表", deviceName:"模拟设备" }]}],
  ginlongExclude: ["排除样例"]
};

test("private settings stay separate from accounts and never silently reset on parse failure",()=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solar-config-"));
  try {
    const file = path.join(dir,"data","platforms.local.json");
    assert.throws(()=>requireWeStations(loadPlatformConfig(dir)));
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, "\uFEFF"+JSON.stringify(mock));
    assert.deepEqual(loadPlatformConfig(dir),mock);
    assert.deepEqual(requireWeStations(loadPlatformConfig(dir)),mock.weStations);
    fs.writeFileSync(file, "{");
    assert.throws(()=>loadPlatformConfig(dir));
    assert.equal(fs.readFileSync(file,"utf8"),"{");
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("invalid origins, numeric IDs, empty exclusions and duplicate meters fail validation",()=>{
  for(const zhihuiUrl of ["file:///local","https://user@example.test","https://example.test/?x=1"]) {
    assert.throws(()=>validatePlatformConfig({zhihuiUrl}));
  }
  const st=mock.weStations[0];
  assert.throws(()=>validatePlatformConfig({weStations:[{...st,id:1}]}));
  assert.throws(()=>validatePlatformConfig({weStations:[{...st,points:[...st.points,...st.points]}]}));
  assert.throws(()=>validatePlatformConfig({ginlongExclude:[" "]}));
  assert.deepEqual(validatePlatformConfig({...mock,additionalKey:true}),mock);
});

test("Android imports the validated local file and injects only WE definitions into the WE extractor",async()=>{
  const app=await build({stdin:{contents:'export * from "./src/services/privatePlatforms";export * from "./src/services/androidExtractors";',resolveDir:process.cwd()},bundle:true,write:false,platform:"node",format:"esm"});
  const api=await import("data:text/javascript;base64,"+Buffer.from(app.outputFiles[0].contents).toString("base64"));
  const cache=new Map();
  globalThis.localStorage={getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)};
  globalThis.window={confirm:()=>false};
  const file={size:300,text:()=>JSON.stringify(mock)};
  assert.equal(await api.importMobileConfig(file),false);
  assert.equal(cache.size,0);
  window.confirm=()=>true;
  assert.equal(await api.importMobileConfig(file),true);
  assert.deepEqual(api.readMobileConfig(),mock);
  const js=api.buildAndroidExtractorJs("we-goodwe",mock.weStations);
  assert.ok(js.includes(JSON.stringify(mock.weStations)));
  assert.ok(!js.includes(mock.zhihuiUrl));
  assert.ok(!api.buildAndroidExtractorJs("goodwe",mock.weStations).includes("模拟设备"));
});
