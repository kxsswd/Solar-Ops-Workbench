import { AppSettings, LedgerBundle, LocalDocFile, PlatformCredential, WorkbenchSnapshot } from "../types/solar";

const KEYS = {
  settings: "solar_ops_settings_v2",
  legacySettings: "solar_ops_settings_v1",
  credentials: "solar_ops_local_credentials_v1",
  ledger: "solar_ops_ledger_cache_v1",
  snapshot: "solar_ops_snapshot_cache_v1",
  rawLive: "solar_ops_raw_live_cache_v2",
  localDocs: "solar_ops_windows_local_docs_v1",
};

export const DEFAULT_SETTINGS: AppSettings = {
  mode: "local-direct",
  githubOwner: "kxsswd",
  githubRepo: "Solar-Ops-Workbench",
  githubBranch: "data",
  githubProxyPrefix: "",
  githubToken: "",
  encryptPassphrase: "",
  localBridgeUrl: "http://127.0.0.1:18787",
  serverApiUrl: "",
  serverApiToken: "",
  localDocsRoot: "",
  autoRefreshMinutes: 0,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn(`[storage] Failed saving ${key}:`, e);
  }
}

export function loadSettings(): AppSettings {
  const v2 = readJson<Partial<AppSettings> | null>(KEYS.settings, null);
  if (v2) {
    const merged = { ...DEFAULT_SETTINGS, ...v2 };
    if (merged.localBridgeUrl === "http://127.0.0.1:8787") {
      merged.localBridgeUrl = "http://127.0.0.1:18787";
    }
    return merged;
  }
  const v1 = readJson<Partial<AppSettings>>(KEYS.legacySettings, {});
  return {
    ...DEFAULT_SETTINGS,
    ...v1,
    mode: v1.mode === "custom-server" ? "custom-server" : "local-direct",
  };
}

export function saveSettings(settings: AppSettings): void {
  writeJson(KEYS.settings, settings);
}

/**
 * 9 大光伏平台账号与密码：100% 仅保存在当前设备本地 localStorage，永不上传 GitHub。
 */
export function loadLocalCredentials(): Record<string, PlatformCredential> {
  return readJson<Record<string, PlatformCredential>>(KEYS.credentials, {});
}

export function saveLocalCredentials(creds: Record<string, PlatformCredential>): void {
  writeJson(KEYS.credentials, creds);
}

export function loadCachedLedger(): LedgerBundle | null {
  return readJson<LedgerBundle | null>(KEYS.ledger, null);
}

export function saveCachedLedger(ledger: LedgerBundle): void {
  writeJson(KEYS.ledger, ledger);
}

export function loadCachedSnapshot(): WorkbenchSnapshot | null {
  return readJson<WorkbenchSnapshot | null>(KEYS.snapshot, null);
}

export function saveCachedSnapshot(snapshot: WorkbenchSnapshot): void {
  writeJson(KEYS.snapshot, snapshot);
}

export function loadCachedRawLive(): any | null {
  return readJson<any | null>(KEYS.rawLive, null);
}

export function saveCachedRawLive(rawLive: any): void {
  writeJson(KEYS.rawLive, rawLive);
}

export interface LocalDocsCache {
  rootPath: string;
  scannedAt: string;
  totalFiles: number;
  files: LocalDocFile[];
}

export function loadLocalDocsCache(): LocalDocsCache | null {
  return readJson<LocalDocsCache | null>(KEYS.localDocs, null);
}

export function saveLocalDocsCache(cache: LocalDocsCache): void {
  writeJson(KEYS.localDocs, cache);
}

export function clearAllLocalCaches(): void {
  localStorage.removeItem(KEYS.ledger);
  localStorage.removeItem(KEYS.snapshot);
  localStorage.removeItem(KEYS.rawLive);
  localStorage.removeItem(KEYS.localDocs);
}
