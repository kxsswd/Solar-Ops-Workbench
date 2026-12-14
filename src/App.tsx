import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Database,
  FolderArchive,
  Gauge,
  Receipt,
  Settings,
  Sun,
} from "lucide-react";
import { DocsView } from "./components/DocsView";
import { FinanceView } from "./components/FinanceView";
import { InverterModal } from "./components/InverterModal";
import { LedgerView } from "./components/LedgerView";
import { MeteringView } from "./components/MeteringView";
import { OverviewView } from "./components/OverviewView";
import { SettingsModal } from "./components/SettingsModal";
import { StationDrawer } from "./components/StationDrawer";
import {
  loadWorkbenchData,
  mergeRawSnapshotWithLedger,
  triggerBridgeOrServerRefresh,
} from "./services/dataService";
import {
  openLocalDocFile,
  pickLocalDocsFolder,
  revealLocalDocInExplorer,
  scanLocalDocsFolder,
} from "./services/localDocsService";
import {
  AppSettings,
  InverterDevice,
  LedgerBundle,
  LocalDocFile,
  PaymentItem,
  PlatformCredential,
  StationRow,
  WorkbenchSnapshot,
} from "./types/solar";
import {
  detectRuntimePlatform,
  getPlatformBadgeLabel,
  supportsLocalDocsLibrary,
} from "./utils/platform";
import {
  clearAllLocalCaches,
  loadCachedLedger,
  loadLocalCredentials,
  loadLocalDocsCache,
  loadSettings,
  saveCachedLedger,
  saveLocalCredentials,
  saveLocalDocsCache,
  saveSettings,
} from "./utils/storage";

type NavKey = "overview" | "ledger" | "docs" | "metering" | "finance";

const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: "overview", label: "运行巡检", icon: Activity },
  { key: "ledger", label: "电站台账", icon: Database },
  { key: "docs", label: "电站资料", icon: FolderArchive },
  { key: "metering", label: "计量底码", icon: Gauge },
  { key: "finance", label: "合同付款", icon: Receipt },
];

export default function App() {
  const runtimePlatform = detectRuntimePlatform();
  const supportsLocalDocs = supportsLocalDocsLibrary();
  const isDesktop = runtimePlatform === "windows";

  const [nav, setNav] = useState<NavKey>("overview");
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [credentials, setCredentials] = useState<Record<string, PlatformCredential>>(() => loadLocalCredentials());
  const [ledger, setLedger] = useState<LedgerBundle | null>(() => loadCachedLedger());
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  // Windows 专属本地资料库状态
  const [localDocFiles, setLocalDocFiles] = useState<LocalDocFile[]>(() => loadLocalDocsCache()?.files || []);
  const [localDocsScannedAt, setLocalDocsScannedAt] = useState<string>(() => loadLocalDocsCache()?.scannedAt || "");
  const [scanningDocs, setScanningDocs] = useState(false);

  const [selectedStation, setSelectedStation] = useState<StationRow | null>(null);
  const [selectedInverter, setSelectedInverter] = useState<InverterDevice | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const notify = useCallback((msg: string, isError = false) => {
    setToast({ msg, error: isError });
    window.setTimeout(() => {
      setToast((cur) => (cur?.msg === msg ? null : cur));
    }, 4500);
  }, []);

  const refreshViewData = useCallback(
    async (cfg: AppSettings, silent = false) => {
      setLoading(true);
      try {
        const data = await loadWorkbenchData(cfg);
        setSnapshot(data);
        if (!silent) notify(`数据已更新（${data.meta.sourceLabel}）`);
      } catch (e: any) {
        notify(e?.message || "拉取数据失败，已保留本地缓存", true);
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    refreshViewData(settings, true);
  }, []);

  const handleTriggerDirectRefresh = async () => {
    setLoading(true);
    try {
      const res = await triggerBridgeOrServerRefresh(settings, credentials);
      notify(res.message);
    } catch (e: any) {
      notify(e?.message || "无法连接本地采集桥接服务（请先在 Windows 启动 collector/local-bridge.mjs）", true);
    } finally {
      setLoading(false);
    }
  };

  const handleLedgerImported = (bundle: LedgerBundle) => {
    setLedger(bundle);
    saveCachedLedger(bundle);
    setSnapshot((prev) =>
      mergeRawSnapshotWithLedger(null, bundle, prev?.meta.sourceLabel || "本地导入台账")
    );
  };

  const runDocsScan = async (rootPath: string) => {
    if (!supportsLocalDocs || !rootPath) return;
    setScanningDocs(true);
    try {
      const stations = snapshot?.stations || ledger?.stations || [];
      const res = await scanLocalDocsFolder(rootPath, stations);
      setLocalDocFiles(res.files);
      setLocalDocsScannedAt(res.scannedAt);
      saveLocalDocsCache({
        rootPath: res.rootPath,
        scannedAt: res.scannedAt,
        totalFiles: res.totalFiles,
        files: res.files,
      });
      notify(`扫描完成：共扫描 ${res.totalFiles} 份文件，自动匹配 ${res.matchedFiles} 份电站资料。`);
    } catch (e: any) {
      notify(e?.message || "资料库扫描失败", true);
    } finally {
      setScanningDocs(false);
    }
  };

  const handlePickDocsFolder = async () => {
    try {
      const dir = await pickLocalDocsFolder();
      if (!dir) return;
      const next = { ...settings, localDocsRoot: dir };
      setSettings(next);
      saveSettings(next);
      await runDocsScan(dir);
    } catch (e: any) {
      notify(e?.message || "选择目录失败", true);
    }
  };

  const updatePayments = (updater: (list: PaymentItem[]) => PaymentItem[]) => {
    setSnapshot((prev) => {
      if (!prev) return prev;
      const nextPayments = updater(prev.payments);
      if (ledger) {
        const nextLedger = { ...ledger, payments: nextPayments };
        setLedger(nextLedger);
        saveCachedLedger(nextLedger);
      }
      return { ...prev, payments: nextPayments };
    });
  };

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 text-slate-900">
      {/* 桌面端左侧导航栏 */}
      <aside className="hidden md:flex md:w-60 lg:w-64 shrink-0 bg-white border-r border-slate-200/80 flex-col justify-between p-4 sticky top-0 h-screen">
        <div>
          <div className="flex items-center gap-2.5 px-2 pb-4 border-b border-slate-100">
            <div className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shadow-xs">
              <Sun className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-900 truncate">光伏运维工作台</div>
              <div className="text-[11px] text-teal-700 font-medium">{getPlatformBadgeLabel(runtimePlatform)}</div>
            </div>
          </div>

          <nav className="mt-4 space-y-1">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => setNav(key)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                  nav === key ? "bg-teal-700 text-white shadow-xs" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <button
          onClick={() => setSettingsOpen(true)}
          className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs font-semibold transition"
        >
          <span className="inline-flex items-center gap-2">
            <Settings className="w-4 h-4 text-teal-700" />
            账号与同步设置
          </span>
          <span className="text-[10px] text-slate-400">本地加密</span>
        </button>
      </aside>

      {/* 移动端顶部栏（适配 iOS 安全区） */}
      <header className="md:hidden sticky top-0 z-30 glass-bar border-b border-slate-200/80 px-4 py-2.5 safe-top flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-teal-700 text-white flex items-center justify-center">
            <Sun className="w-4 h-4 text-amber-300" />
          </div>
          <div>
            <div className="font-bold text-sm leading-tight text-slate-900">光伏运维工作台</div>
            <div className="text-[10px] text-teal-700">{getPlatformBadgeLabel(runtimePlatform)}</div>
          </div>
        </div>
        <button
          onClick={() => setSettingsOpen(true)}
          className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center"
          aria-label="设置"
        >
          <Settings className="w-4 h-4" />
        </button>
      </header>

      {/* 主内容区域 */}
      <main className="flex-1 p-4 sm:p-6 pb-24 md:pb-8 max-w-7xl w-full mx-auto">
        {!snapshot ? (
          <div className="py-20 text-center text-sm text-slate-400">正在加载电站数据…</div>
        ) : (
          <>
            {nav === "overview" && (
              <OverviewView
                snapshot={snapshot}
                loading={loading}
                canDirectRefresh={isDesktop || settings.mode === "custom-server"}
                onPullLatest={() => refreshViewData(settings)}
                onTriggerDirectRefresh={handleTriggerDirectRefresh}
                onSelectStation={setSelectedStation}
                onSelectInverter={setSelectedInverter}
              />
            )}
            {nav === "ledger" && (
              <LedgerView
                stations={snapshot.stations}
                ledger={ledger}
                settings={settings}
                isDesktop={isDesktop}
                onLedgerImported={handleLedgerImported}
                onSelectStation={setSelectedStation}
                onNotify={notify}
              />
            )}
            {nav === "docs" && (
              <DocsView
                supportsLocalDocs={supportsLocalDocs}
                stations={snapshot.stations}
                docsMeta={snapshot.docsMeta}
                localDocsRoot={settings.localDocsRoot}
                localDocFiles={localDocFiles}
                scannedAt={localDocsScannedAt}
                scanning={scanningDocs}
                onPickFolder={handlePickDocsFolder}
                onRescanFolder={() => runDocsScan(settings.localDocsRoot)}
                onOpenFile={(p) => openLocalDocFile(p).catch((e) => notify(String(e), true))}
                onRevealFile={(p) => revealLocalDocInExplorer(p).catch((e) => notify(String(e), true))}
                onSelectStation={setSelectedStation}
              />
            )}
            {nav === "metering" && <MeteringView weMetering={snapshot.weMetering} />}
            {nav === "finance" && (
              <FinanceView
                payments={snapshot.payments}
                stations={snapshot.stations}
                onTogglePaid={(key) =>
                  updatePayments((list) => list.map((p) => (p.key === key ? { ...p, checked: !p.checked } : p)))
                }
                onAddPayment={(item) => updatePayments((list) => [item, ...list])}
                onDeletePayment={(key) => updatePayments((list) => list.filter((p) => p.key !== key))}
              />
            )}
          </>
        )}
      </main>

      {/* 移动端底部 5 标签导航栏（44px+ 触控热区 + iOS 底部安全区） */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 glass-bar border-t border-slate-200/80 grid grid-cols-5 px-1 pt-1 safe-bottom">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
          const active = nav === key;
          return (
            <button
              key={key}
              onClick={() => setNav(key)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition ${
                active ? "text-teal-700 font-semibold" : "text-slate-500"
              }`}
            >
              <Icon className={`w-5 h-5 ${active ? "text-teal-700" : "text-slate-400"}`} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* 360° 电站详情抽屉 */}
      <StationDrawer
        station={selectedStation}
        docsMeta={snapshot?.docsMeta || []}
        supportsLocalDocs={supportsLocalDocs}
        localFiles={localDocFiles}
        onClose={() => setSelectedStation(null)}
        onSelectInverter={setSelectedInverter}
        onOpenFile={(p) => openLocalDocFile(p).catch((e) => notify(String(e), true))}
        onRevealFile={(p) => revealLocalDocInExplorer(p).catch((e) => notify(String(e), true))}
      />

      {/* 逆变器详情弹窗 */}
      <InverterModal inverter={selectedInverter} onClose={() => setSelectedInverter(null)} />

      {/* 账号与同步设置弹窗 */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        credentials={credentials}
        onClose={() => setSettingsOpen(false)}
        onSaveSettings={(next) => {
          setSettings(next);
          saveSettings(next);
          refreshViewData(next, true);
        }}
        onSaveCredentials={(next) => {
          setCredentials(next);
          saveLocalCredentials(next);
        }}
        onClearCache={() => {
          clearAllLocalCaches();
          setLedger(null);
          setLocalDocFiles([]);
          notify("本地数据缓存已清空");
          refreshViewData(settings, true);
        }}
        onNotify={notify}
      />

      {/* Toast 提示 */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-[60] max-w-sm px-4 py-3 rounded-xl shadow-lg text-xs font-medium border ${
            toast.error
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-slate-900 border-slate-800 text-white"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
