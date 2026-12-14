import { detectRuntimePlatform, isTauriRuntime } from "../utils/platform";

export const APP_VERSION = "1.0.1";

declare global {
  interface Window {
    NativeAndroidInstaller?: {
      canInstall?: () => boolean;
      requestInstallPermission?: () => string;
      installApk?: (apkPath: string) => string;
    };
  }
}

export interface UpdateCheckInfo {
  version: string;
  current_version: string;
  notes: string;
  release_url: string;
  windows_exe: string;
  android_apk: string;
}

export function isNewerSemver(remote: string, local: string): boolean {
  const a = String(remote).replace(/^v/i, "").split(".").map(Number);
  const b = String(local).replace(/^v/i, "").split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

export async function checkForAppUpdate(
  repoFullName: string
): Promise<{ hasNew: boolean; remoteVer: string; info: UpdateCheckInfo }> {
  const repo = repoFullName.trim() || "kxsswd/Solar-Ops-Workbench";
  const fallbackVersionUrl = "./version.json";
  let info: UpdateCheckInfo | null = null;

  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const owner = repo.split("/")[0] || "kxsswd";
    const name = repo.split("/")[1] || "Solar-Ops-Workbench";
    const pagesVersionUrl = `https://${owner}.github.io/${name}/version.json`;
    info = await invoke<UpdateCheckInfo>("check_app_update", {
      repo,
      fallbackVersionUrl: pagesVersionUrl,
    });
  } else {
    const res = await fetch(`${fallbackVersionUrl}?t=${Date.now()}`, { cache: "no-store" });
    if (res.ok) {
      info = (await res.json()) as UpdateCheckInfo;
    }
  }

  if (!info || !info.version) {
    throw new Error("未获取到云端版本清单，请确认网络或 GitHub 仓库名配置");
  }
  const remoteVer = String(info.version).replace(/^v/i, "");
  return {
    hasNew: isNewerSemver(remoteVer, APP_VERSION),
    remoteVer,
    info,
  };
}

export async function installAppUpdate(
  info: UpdateCheckInfo,
  onProgress?: (pct: number) => void
): Promise<string> {
  const platform = detectRuntimePlatform();
  const remoteVer = String(info.version || "latest").replace(/^v/i, "");

  if (platform === "windows" && isTauriRuntime()) {
    if (!info.windows_exe) throw new Error("最新 Release 中未找到 Windows (.exe) 安装包");
    const { invoke } = await import("@tauri-apps/api/core");
    const { listen } = await import("@tauri-apps/api/event");
    const unlisten = await listen<{ percent: number }>("update-download-progress", (ev) => {
      onProgress?.(Number(ev.payload?.percent || 0));
    });
    try {
      await invoke("download_and_run_windows_installer", {
        url: info.windows_exe,
        version: remoteVer,
      });
      return "正在启动新版 Windows 安装程序…";
    } finally {
      unlisten();
    }
  }

  if (platform === "android" && isTauriRuntime()) {
    if (!info.android_apk) throw new Error("最新 Release 中未找到 Android (.apk) 安装包");
    const { invoke } = await import("@tauri-apps/api/core");
    const { listen } = await import("@tauri-apps/api/event");
    const unlisten = await listen<{ percent: number }>("update-download-progress", (ev) => {
      onProgress?.(Number(ev.payload?.percent || 0));
    });
    try {
      const savedPath = await invoke<string>("download_android_apk_in_app", {
        url: info.android_apk,
        version: remoteVer,
      });
      const bridge = window.NativeAndroidInstaller;
      if (bridge?.installApk) {
        const res = String(bridge.installApk(savedPath) || "");
        if (res === "LAUNCHED") return "已下载完成并自动拉起安卓系统安装界面";
        if (res === "NEED_PERMISSION") return "请在系统设置中开启「允许安装未知应用」后再次点击安装";
        return res;
      }
      return `APK 已下载至：${savedPath}`;
    } finally {
      unlisten();
    }
  }

  // iOS 免签网页版（PWA）：清空缓存与 Service Worker 并强制刷新
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {
    // ignore
  }
  const sep = location.href.includes("?") ? "&" : "?";
  location.replace(location.href.replace(/[?&]v_refresh=\d+/g, "") + sep + "v_refresh=" + Date.now());
  return "正在刷新至最新网页版…";
}
