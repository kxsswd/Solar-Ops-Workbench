import fs from "node:fs";
import path from "node:path";
import { validatePlatformConfig } from "./platform-config.mjs";

export function loadPlatformConfig(workDir) {
  try {
    const file = path.join(workDir, "data", "platforms.local.json");
    return validatePlatformConfig(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
  } catch (error) {
    if (error.code === "ENOENT") return validatePlatformConfig({});
    throw new Error("平台配置读取失败，请检查本机 data/platforms.local.json");
  }
}

export function requireWeStations(config) {
  if (!config.weStations.length) throw new Error("请先在本机 platforms.local.json 中配置 WE 电表");
  return config.weStations;
}
