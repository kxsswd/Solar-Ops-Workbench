import { RuntimePlatform } from "../types/solar";

export const APP_VERSION = "1.0.7";
export const DEFAULT_UPDATE_REPO = "kxsswd/Solar-Ops-Workbench";
export const DEFAULT_BROWSER_MIRROR = "https://ghfast.top/";

export interface UpdateCheckResult {
  has_update: boolean;
  current_version: string;
  latest_version: string;
  release_url: string;
  download_url: string;
  asset_name: string;
  notes: string;
}

export interface DownloadProgress {
  downloaded: number;
  total: number;
  percent: number;
  speed_bps?: number;
  channel?: string;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^[vV]/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^[vV]/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function buildAcceleratedDownloadUrl(rawUrl: string, mirrorPrefix?: string): string {
  const clean = (rawUrl || "").trim();
  if (!clean) return "";
  if (!/^https?:\/\/github\.com\//i.test(clean)) return clean;
  const rawPrefix = (mirrorPrefix || "").trim() || DEFAULT_BROWSER_MIRROR;
  const normalized = rawPrefix.endsWith("/") ? rawPrefix : `${rawPrefix}/`;
  return `${normalized}${clean}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatSpeed(bps?: number): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return "";
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

export async function checkForAppUpdate(
  platform: RuntimePlatform,
  repo = DEFAULT_UPDATE_REPO
): Promise<UpdateCheckResult> {
  const cleanRepo = repo.trim() || DEFAULT_UPDATE_REPO;

  if (platform === "windows" || platform === "android") {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<UpdateCheckResult>("check_app_update", {
        repo: cleanRepo,
        currentVersion: APP_VERSION,
        platform,
      });
    } catch {
      // Fallback to browser fetch if Rust check fails
    }
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      const latest = String(data.tag_name || APP_VERSION).replace(/^[vV]/, "");
      const assets: any[] = Array.isArray(data.assets) ? data.assets : [];
      const wantedExt = platform === "windows" ? ".exe" : platform === "android" ? ".apk" : "";
      const hit = wantedExt
        ? assets.find((a) => String(a.name || "").toLowerCase().endsWith(wantedExt))
        : null;
      return {
        has_update: compareSemver(latest, APP_VERSION) > 0,
        current_version: APP_VERSION,
        latest_version: latest,
        release_url: data.html_url || `https://github.com/${cleanRepo}/releases`,
        download_url: hit?.browser_download_url || "",
        asset_name: hit?.name || "",
        notes: data.body || "",
      };
    }
  } catch {
    // Fallback to static version.json
  }

  const fallbackRes = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
  if (fallbackRes.ok) {
    const vf = await fallbackRes.json();
    const latest = String(vf.version || APP_VERSION).replace(/^[vV]/, "");
    return {
      has_update: compareSemver(latest, APP_VERSION) > 0,
      current_version: APP_VERSION,
      latest_version: latest,
      release_url: `https://github.com/${cleanRepo}/releases`,
      download_url: "",
      asset_name: "",
      notes: vf.notes || "",
    };
  }

  throw new Error("检查更新失败，请检查网络连接");
}

export async function openAcceleratedBrowserDownload(
  platform: RuntimePlatform,
  info: UpdateCheckResult,
  mirrorPrefix?: string
): Promise<string> {
  const targetUrl = info.download_url
    ? buildAcceleratedDownloadUrl(info.download_url, mirrorPrefix)
    : info.release_url;
  if (!targetUrl) {
    throw new Error("未找到可用的安装包下载地址");
  }
  if (platform === "windows" || platform === "android") {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_external_url", { url: targetUrl });
    return "已通过系统浏览器打开加速下载链接";
  }
  window.open(targetUrl, "_blank", "noopener,noreferrer");
  return "已打开加速下载链接";
}

export async function runPlatformUpdate(
  platform: RuntimePlatform,
  info: UpdateCheckResult,
  onProgress?: (p: DownloadProgress) => void,
  mirrorPrefix?: string
): Promise<string> {
  if (platform === "ios-pwa" || platform === "web") {
    if ("caches" in window) {
      const names = await caches.keys();
      await Promise.all(names.map((n) => caches.delete(n)));
    }
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    const u = new URL(window.location.href);
    u.searchParams.set("v_refresh", String(Date.now()));
    window.location.replace(u.toString());
    return "正在清理缓存并刷新最新版…";
  }

  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  let unlisten: (() => void) | null = null;
  if (onProgress) {
    unlisten = await listen<DownloadProgress>("update-download-progress", (ev) => {
      onProgress(ev.payload);
    });
  }

  const cleanMirror = (mirrorPrefix || "").trim() || undefined;

  try {
    if (platform === "windows") {
      if (!info.download_url) {
        await invoke("open_external_url", { url: info.release_url });
        return "已打开 GitHub Releases 下载页面";
      }
      await invoke<string>("download_and_run_windows_installer", {
        url: info.download_url,
        filename: info.asset_name || `SolarOpsWorkbench-${info.latest_version}.exe`,
        mirrorPrefix: cleanMirror,
      });
      return "新版安装包已下载完成并自动拉起安装向导";
    }

    if (platform === "android") {
      if (!info.download_url) {
        await invoke("open_external_url", { url: info.release_url });
        return "已打开 GitHub Releases 下载页面";
      }
      const apkPath = await invoke<string>("download_android_apk_in_app", {
        url: info.download_url,
        filename: info.asset_name || `solar-ops-workbench-${info.latest_version}.apk`,
        mirrorPrefix: cleanMirror,
      });
      const nativeInstaller = (window as any).NativeAndroidInstaller;
      if (nativeInstaller && typeof nativeInstaller.installApk === "function") {
        const res = nativeInstaller.installApk(apkPath);
        if (res === "OK") return "APK 已下载完成，正在拉起系统安装界面…";
        if (res === "NEED_PERMISSION") return "请在系统设置中允许「安装未知应用」后再次点击更新";
        throw new Error(String(res).replace(/^ERR:/, ""));
      }
      await invoke("open_external_url", { url: buildAcceleratedDownloadUrl(info.download_url, cleanMirror) });
      return "APK 下载完成，已打开加速下载链接";
    }

    return "无需更新";
  } finally {
    if (unlisten) unlisten();
  }
}
