import { validatePlatformConfig, type PlatformConfig } from "../../collector/platform-config.mjs";
import { PV_PLATFORMS } from "../data/platforms";

const key = "solar_ops_private_platforms_v1";

export function readMobileConfig(): PlatformConfig {
  try {
    return validatePlatformConfig(JSON.parse(localStorage.getItem(key) || "{}"));
  } catch {
    return validatePlatformConfig({});
  }
}

export async function initializePlatformUrl(windows: boolean) {
  const platform = PV_PLATFORMS.find(p => p.id === "zhihui");
  if (!platform) return;
  if (!windows) {
    platform.url = readMobileConfig().zhihuiUrl;
    return;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const url = await invoke<string>("local_zhihui_url");
    if (url) platform.url = validatePlatformConfig({ zhihuiUrl: url }).zhihuiUrl;
  } catch {
    platform.url = "";
  }
}

export async function importMobileConfig(file: File) {
  if (file.size > 256 * 1024) throw new Error("平台配置文件超过 256 KB");
  const parsed = validatePlatformConfig(JSON.parse(await file.text()));
  if (!parsed.zhihuiUrl && !parsed.weStations.length) throw new Error("缺少智慧光伏入口或 WE 配置");
  const origin = parsed.zhihuiUrl ? new URL(parsed.zhihuiUrl).origin : "未设置";
  const notice = parsed.zhihuiUrl.startsWith("http:") ? "\n该地址使用明文 HTTP，存在账号泄露风险。" : "";
  if (!window.confirm("将替换本机的私有平台配置。请先核对接收登录信息的智慧光伏地址 " + origin +
      notice + "\nWE 站点数 " + parsed.weStations.length + "。确认导入吗？")) return false;
  localStorage.setItem(key, JSON.stringify(parsed));
  await initializePlatformUrl(false);
  return true;
}
