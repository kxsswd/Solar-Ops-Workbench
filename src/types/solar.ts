export type RuntimePlatform = "windows" | "android" | "ios-pwa" | "web";

export type DataSourceMode = "local-direct" | "hybrid-b" | "custom-server" | "demo";

export type StationStatus = "offline" | "warning" | "standby" | "normal" | "unknown" | "unmonitored";

export interface DocMeta {
  code: string;
  name: string;
  core: boolean;
}

export interface LocalDocFile {
  id: string;
  sid: string;
  code: string;
  name: string;
  sub: string;
  updated: string;
  size: number;
  absPath: string;
  relPath: string;
  ext: string;
  matchType?: string;
}

export interface EquipmentItem {
  cat: string;
  brand: string;
  model: string;
  qty: string;
  unit: string;
  location: string;
  note: string;
}

export interface ContractItem {
  type: string;
  name: string;
  partyA: string;
  partyB: string;
  number: string;
  sign: string;
  end: string;
  amount: string;
  path: string;
  note: string;
}

export interface StationPlatformRef {
  id: string;
  short: string;
  color: string;
  platName: string;
  aliases?: string[];
  status: "normal" | "warning" | "offline";
  alarms: number;
  mode: "live" | "cache";
  updated?: string;
}

export interface InverterString {
  id: string;
  v: number;
  a: number;
  kw: number;
  status: string;
}

export interface InverterDevice {
  id: string;
  sid: string;
  stationShort: string;
  name: string;
  sn: string;
  model: string;
  platformId: string;
  platformShort: string;
  platformColor: string;
  platformUrl: string;
  status: "offline" | "warning" | "standby" | "normal" | "unknown";
  runStatus: string;
  powerKw: number;
  todayKwh: number;
  totalMwh: number;
  totalMissing?: boolean;
  tempC: number | null;
  lastSeen: string;
  alarmCount: number;
  strings: InverterString[];
  stringsSource: string;
  powerMissing?: boolean;
  energyMissing?: boolean;
  cached?: boolean;
}

export interface AlarmItem {
  id: string;
  sid?: string;
  short?: string;
  inverterId?: string;
  platformId?: string;
  platformShort?: string;
  time: string;
  startTime?: string;
  endTime?: string;
  device: string;
  msg: string;
  level: "fault" | "warning" | "offline";
  state: string;
}

export interface HistoricalAlarmRecord {
  id: string;
  key: string;
  sid?: string;
  short?: string;
  inverterId?: string;
  platformId?: string;
  platformShort?: string;
  device: string;
  msg: string;
  level: "fault" | "warning" | "offline";
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt?: string;
  active: boolean;
}

export interface PowerSamplePoint {
  t: string; // YYYY-MM-DD HH:mm
  ts: number;
  totalKw: number;
  stations: Record<string, number>;
  inverters?: Record<string, number>;
  partial?: boolean;
}

export interface DailyEnergyRecord {
  totalKwh: number;
  stations: Record<string, number>;
}

export interface ManualMonthlyEnergyRecord {
  totalKwh: number;
  stations?: Record<string, number>;
}

export interface TelemetryHistoryStore {
  samples: PowerSamplePoint[];
  dailyEnergy: Record<string, DailyEnergyRecord>; // key: YYYY-MM-DD
  manualMonthlyEnergy: Record<string, ManualMonthlyEnergyRecord>; // key: YYYY-MM
}

export interface StationRow {
  id: string;
  short: string;
  full: string;
  projectCompany: string;
  owner: string;
  capMwp: number;
  prov: string;
  city: string;
  district: string;
  address: string;
  grid: string;
  volt: string;
  mode: string;
  roof: string;
  modules: string;
  invertersText: string;
  transformer: string;
  cable: string;
  ops: string;
  phone: string;
  note: string;
  monitorText: string;
  docs: Record<string, "ok" | "no" | "na">;
  equipment: EquipmentItem[];
  contracts: ContractItem[];
  platforms: StationPlatformRef[];
  status: StationStatus;
  powerKw: number;
  todayKwh: number;
  alarmCount: number;
  platCapKwp: number;
  inverters: InverterDevice[];
  offlineDevices: number;
  totalDevices: number;
  alarms: AlarmItem[];
  unmapped?: boolean;
  sampledAt?: string;
  deviceNotice?: string;
  powerMissing?: boolean;
  energyMissing?: boolean;
}

export interface PlatformSummary {
  id: string;
  short: string;
  name: string;
  color: string;
  url: string;
  mode: "live" | "cache" | "unconfigured";
  updated: string;
  stations: number;
  devices: number;
  capKwp: number;
  powerKw: number;
  todayKwh: number;
  powerMissingCount?: number;
  energyMissingCount?: number;
  alarms: number;
  needsCaptcha: boolean;
}

export interface WeMeterPoint {
  name: string;
  sub: string;
  up: Array<number | string>;
  down: Array<number | string>;
}

export interface WeMeteringStation {
  name: string;
  points: WeMeterPoint[];
  missingCount: number;
}

export interface WeMeteringHistoryEntry {
  id: string;
  capturedAt: string;
  localDate: string; // YYYY-MM-DD
  localTime: string; // HH:mm:ss
  localDateTime: string; // YYYY-MM-DD HH:mm:ss
  ts: number;
  stations: Record<string, WeMeteringStation>;
}

export type PaymentCycleType = "monthly" | "quarterly" | "semiannual" | "annual" | "once";

export interface PaymentItem {
  key: string;
  year: number;
  stationId: string;
  project: string;
  category: string;
  item: string;
  due: string;
  amount: number;
  note: string;
  checked: boolean;
  // v1.0.5 完整周期付款建模（向后兼容旧记录）
  cycle?: PaymentCycleType;
  totalPeriods?: number;
  periodAmount?: number;
  totalCycleAmount?: number;
  paidPeriods?: number[];
  startDate?: string;
}

export interface LedgerBundle {
  generatedAt: string;
  docsMeta: DocMeta[];
  stations: StationRow[];
  payments: PaymentItem[];
}

export interface WorkbenchSnapshot {
  meta: {
    date: string;
    lastRefreshAt: string | null;
    sourceLabel: string;
    refreshMessage?: string;
    failures?: Array<{ id: string; error: string }>;
  };
  platforms: PlatformSummary[];
  docsMeta: DocMeta[];
  stations: StationRow[];
  historyAlarms: AlarmItem[];
  alarmHistory?: HistoricalAlarmRecord[];
  telemetryHistory?: TelemetryHistoryStore;
  weMetering: Record<string, WeMeteringStation>;
  weMeteringHistory?: WeMeteringHistoryEntry[];
  payments: PaymentItem[];
}

export interface PlatformCredential {
  username: string;
  password: string;
  note?: string;
}

export interface AppSettings {
  mode: DataSourceMode;
  // GitHub 托管与同步（方案 B）
  githubOwner: string;
  githubRepo: string;
  githubBranch: string;
  githubProxyPrefix: string;
  githubToken: string; // 仅存设备本地，供 Windows 一键推送加密台账/快照
  encryptPassphrase: string; // 仅存设备本地，用于加解密公开仓库的 JSON
  // Windows 本地直连桥接（方案 B 本地强刷）
  localBridgeUrl: string;
  // 未来购买服务器后的统一 API（预留通道）
  serverApiUrl: string;
  serverApiToken: string;
  // Windows 专属本地资料库路径（兼容单目录 + 支持多目录与手动归属映射）
  localDocsRoot: string;
  localDocsRoots?: string[];
  docFolderBindings?: Record<string, string>;
  // Windows 自动后台定时直采间隔（分钟，0 为关闭）
  autoRefreshMinutes?: number;
}

export interface EncryptedEnvelope {
  v: number;
  alg: string;
  iter: number;
  updatedAt: string;
  salt: string;
  iv: string;
  ct: string;
}
