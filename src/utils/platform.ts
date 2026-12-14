import { RuntimePlatform } from "../types/solar";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    __TAURI__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
}

export function detectRuntimePlatform(): RuntimePlatform {
  if (typeof navigator === "undefined") return "web";
  const ua = navigator.userAgent || "";
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isWindows = /Windows/i.test(ua);

  if (isTauriRuntime()) {
    if (isAndroid) return "android";
    if (isWindows) return "windows";
    return "windows";
  }

  if (isIOS) return "ios-pwa";
  if (isAndroid) return "android";
  return "web";
}

/**
 * 仅 Windows 桌面端（Tauri）支持选取本地文件夹并自动匹配电站具体资料文件；
 * iOS 免签网页版与 Android 端仅展示电站基础资料信息。
 */
export function supportsLocalDocsLibrary(): boolean {
  return isTauriRuntime() && detectRuntimePlatform() === "windows";
}

export function getPlatformBadgeLabel(p: RuntimePlatform): string {
  switch (p) {
    case "windows":
      return "Windows 桌面版";
    case "android":
      return isTauriRuntime() ? "Android 原生版" : "Android 网页版";
    case "ios-pwa":
      return "iOS 免签网页版";
    default:
      return "Web 网页版";
  }
}
