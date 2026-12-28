// Read the previous installation as text. Never execute files from the selected folder.
import fs from "node:fs";
import path from "node:path";
import { validatePlatformConfig } from "../collector/platform-config.mjs";

function parseMeters(source) {
  const match = source.match(/const definitions = (\[[\s\S]*?\n\s*\]);/);
  if (!match) throw new Error("旧版计量配置未找到");
  return JSON.parse(match[1].replace(/\b(id|name|deviceName|points):/g,'"$1":')
    .replaceAll("'", '"').replace(/,\s*([\]}])/g,"$1"));
}

try {
  if (!process.argv[2] || !process.env.APPDATA) throw new Error();
  const dir = path.resolve(process.argv[2], "resources", "collector");
  const captcha = fs.readFileSync(path.join(dir,"captcha-session.mjs"),"utf8");
  const refresh = fs.readFileSync(path.join(dir,"refresh.mjs"),"utf8");
  const zhihuiUrl = captcha.match(/zhihui: \{ name: '[^']+', url: '([^']+)'/)[1];
  const weStations = parseMeters(captcha);
  const exclude = refresh.match(/const excluded = ginSeed\.filter\(\(station\) => station.name.includes\('([^']+)'\)/)[1];
  if (!weStations.length || JSON.stringify(weStations) !== JSON.stringify(parseMeters(refresh))) throw new Error();
  const config = validatePlatformConfig({ zhihuiUrl, weStations, ginlongExclude: [exclude] });
  const data = path.join(process.env.APPDATA, "com.solarops.workbench", "collector-data", "data");
  const file = path.join(data, "platforms.local.json");
  fs.mkdirSync(data,{ recursive: true });
  if (fs.existsSync(file)) {
    const old = validatePlatformConfig(JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,"")));
    if (JSON.stringify(old) !== JSON.stringify(config)) throw new Error();
    console.log("配置已存在且与原安装一致，未写入");
  } else {
    fs.writeFileSync(file,JSON.stringify(config,null,2),{ flag:"wx", mode:0o600 });
    console.log("平台配置已迁移至当前 Windows 用户目录");
  }
} catch {
  console.error("迁移失败。请检查原版安装目录、配置格式及已有文件。不会覆盖已有配置。");
  process.exitCode=1;
}
