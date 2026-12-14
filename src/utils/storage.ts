import { AppSettings, LedgerBundle, LocalDocFile, PlatformCredential, WorkbenchSnapshot } from "../types/solar";

const KEYS = {
  settings: "solar_ops_settings_v1",
  credentials: "solar_ops_local_credentials_v1",
  ledger: "solar_ops_ledger_cache_v1",
  snapshot: "solar_ops_snapshot_cache_v1",
  localDocs: "solar_ops_windows_local_docs_v1",
};

export const DEFAULT_SETTINGS: AppSettings = {
  mode: "hybrid-b",
  githubOwner: "",
  githubRepo: "solar-ops-workbench",
  githubBranch: "data",
  githubProxyPrefix: "",
  githubToken: "",
  encryptPassphrase: "",
  localBridgeUrl: "http://127.0.0.1:8787",
  serverApiUrl: "",
  serverApiToken: "",
  localDocsRoot: "",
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
  return { ...DEFAULT_SETTINGS, ...readJson<Partial<AppSettings>>(KEYS.settings, {}) };
}

export function saveSettings(settings: AppSettings): void {
  writeJson(KEYS.settings, settings);
}

/**
 * 9 大光伏平台账号与密码：严格仅保存在当前设备本地 localStorage，永不上传到公开仓库。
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
  localStorage.removeItem(KEYS.localDocs);
}
