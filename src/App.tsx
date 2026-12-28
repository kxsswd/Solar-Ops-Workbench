import { readMobileConfig } from "./services/privatePlatforms";
import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Database,
  FolderArchive,
  Gauge,
  Moon,
  Receipt,
  Settings,
  Sun,
} from "lucide-react";
import { CaptchaModal } from "./components/CaptchaModal";
import { DocsView } from "./components/DocsView";
import { FinanceView } from "./components/FinanceView";
import { InverterModal } from "./components/InverterModal";
import { LedgerView } from "./components/LedgerView";
import { MeteringView } from "./components/MeteringView";
import { OverviewView } from "./components/OverviewView";
import { SettingsModal } from "./components/SettingsModal";
import { StationDrawer } from "./components/StationDrawer";
import { PV_PLATFORMS } from "./data/platforms";
import { buildAndroidExtractorJs } from "./services/androidExtractors";
import {
  bridgeHttpJson,
  ensureWindowsEmbeddedCollector,
  fetchBridgeHealth,
  syncWindowsSchedule,
  loadWorkbenchData,
  mergeRawSnapshotWithLedger,
  mergeSinglePlatformPayload,
  runAndroidNativeDirectCollect,
  runWindowsEmbeddedCollection,
} from "./services/dataService";
import {
  openLocalDocFile,
  pickLocalDocsFolder,
  revealLocalDocInExplorer,
  applyManualFolderBindings,
  scanLocalDocsFolders,
} from "./services/localDocsService";
import {
  AppSettings,
  InverterDevice,
  LedgerBundle,
  LocalDocFile,
  PaymentItem,
  PlatformCredential,
  StationRow,
  TelemetryHistoryStore,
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
  loadCachedRawLive,
  loadLocalCredentials,
  loadLocalDocsCache,
  loadSettings,
  loadTelemetryHistory,
  saveCachedLedger,
  saveLocalCredentials,
  saveLocalDocsCache,
  saveManualMonthlyEnergy,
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

  const [nav, setNav] = useState<NavKey>("overview");
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("solar_ops_theme_v1") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("solar_ops_theme_v1", theme);
    } catch {}
  }, [theme]);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [credentials, setCredentials] = useState<Record<string, PlatformCredential>>(() => loadLocalCredentials());
  const [ledger, setLedger] = useState<LedgerBundle | null>(() => loadCachedLedger());
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot | null>(null);
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetryHistoryStore>(() => loadTelemetryHistory());
  const [loading, setLoading] = useState(false);
  const [collectProgress, setCollectProgress] = useState("");

  // Windows 专属本地资料库状态
  const [localDocFiles, setLocalDocFiles] = useState<LocalDocFile[]>(() => loadLocalDocsCache()?.files || []);
  const [localDocsScannedAt, setLocalDocsScannedAt] = useState<string>(() => loadLocalDocsCache()?.scannedAt || "");
  const [scanningDocs, setScanningDocs] = useState(false);

  const [selectedStation, setSelectedStation] = useState<StationRow | null>(null);
  const [selectedInverter, setSelectedInverter] = useState<InverterDevice | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [captchaTarget, setCaptchaTarget] = useState<{ id: string; name: string } | null>(null);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const notify = useCallback((msg: string, isError = false) => {
    setToast({ msg, error: isError });
    window.setTimeout(() => {
      setToast((cur) => (cur?.msg === msg ? null : cur));
    }, 5000);
  }, []);

  const refreshViewData = useCallback(
    async (cfg: AppSettings, silent = false) => {
      setLoading(true);
      try {
        const data = await loadWorkbenchData(cfg, runtimePlatform);
        setSnapshot(data);
        setTelemetryHistory(data.telemetryHistory || loadTelemetryHistory());
        if (!silent) notify(`数据已加载（${data.meta.sourceLabel}）`);
      } catch (e: any) {
        notify(e?.message || "拉取数据失败，已保留本地缓存", true);
      } finally {
        setLoading(false);
      }
    },
    [notify, runtimePlatform]
  );

  // 初始化加载 & Windows 自动拉起内置采集引擎
  useEffect(() => {
    refreshViewData(settings, true);
  }, []);

  // 注册 Android 原生内置浏览器直采回调
  useEffect(() => {
    (window as any).__onNativePlatformCollected = (platformId: string, payloadJson: string) => {
      try {
        const parsed = JSON.parse(payloadJson);
        const merged = mergeSinglePlatformPayload(platformId, parsed, "Android 手机本机直采");
        setSnapshot(merged);
        setTelemetryHistory(merged.telemetryHistory || loadTelemetryHistory());
        const pdef = PV_PLATFORMS.find((p) => p.id === platformId);
        notify(`${pdef?.name || platformId} 直采成功，页面已更新`);
      } catch (e: any) {
        notify(`解析 ${platformId} 数据失败：${e?.message || e}`, true);
      }
    };
    return () => {
      delete (window as any).__onNativePlatformCollected;
    };
  }, [notify]);

  // Windows 定时自动采集
  const handleTriggerDirectRefresh = useCallback(async () => {
    setLoading(true);
    setCollectProgress("");
    try {
      if (runtimePlatform === "windows") {
        const merged = await runWindowsEmbeddedCollection(settings, credentials, (msg) => {
          setCollectProgress(msg);
        });
        setSnapshot(merged);
        setTelemetryHistory(merged.telemetryHistory || loadTelemetryHistory());
        notify(merged.meta.refreshMessage || "本机采集已结束", !!merged.meta.failures?.length);
      } else if (runtimePlatform === "android") {
        setCollectProgress("正在通过手机本机网络直连采集…");
        const merged = await runAndroidNativeDirectCollect(credentials);
        setSnapshot(merged);
        setTelemetryHistory(merged.telemetryHistory || loadTelemetryHistory());
        notify("手机直采完成，其余加密平台可点卡片「内置浏览器直采」");
      } else {
        await refreshViewData(settings, false);
      }
    } catch (e: any) {
      notify(e?.message || "本地直采失败，请检查账号密码或网络", true);
    } finally {
      setLoading(false);
      setCollectProgress("");
    }
  }, [runtimePlatform, settings, credentials, notify, refreshViewData]);

  // Only the local Bridge starts scheduled jobs. Window focus only reads changes.
  useEffect(() => {
    if (runtimePlatform !== "windows") return;
    let cancelled = false, busy = false, base = "", revision = -1;
    const check = async () => {
      if (cancelled || busy) return;
      busy = true;
      try {
        if (!base) base = await syncWindowsSchedule(settings, credentials);
        if (cancelled || settings.mode === "custom-server" || settings.mode === "demo") return;
        const health = await fetchBridgeHealth(base);
        if (health.refreshing || !health.hasSnapshot || !health.snapshotRevision || revision === health.snapshotRevision) return;
        const data = await loadWorkbenchData(settings, runtimePlatform);
        if (cancelled || data.meta.sourceLabel !== "Windows 本机内置直采") return;
        revision = health.snapshotRevision;
        setSnapshot(data);
        setTelemetryHistory(data.telemetryHistory || loadTelemetryHistory());
      } catch (e: any) {
        base = "";
        if (!cancelled) notify(e?.message || "后台同步失败", true);
      } finally { busy = false; }
    };
    void check();
    const timer = window.setInterval(check, 60000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [runtimePlatform, settings, credentials, notify]);

  const handleOpenCaptchaPlatform = async (platformId: string, platformName: string) => {
    try {
      await ensureWindowsEmbeddedCollector();
      const base = (settings.localBridgeUrl || "http://127.0.0.1:18787").trim().replace(/\/+$/, "");
      const activeCreds: Record<string, { username: string; password: string }> = {};
      for (const [pid, c] of Object.entries(credentials)) {
        if (c.username || c.password) activeCreds[pid] = { username: c.username, password: c.password };
      }
      await bridgeHttpJson("POST", `${base}/api/credentials/sync`, { platforms: activeCreds });
      setCaptchaTarget({ id: platformId, name: platformName });
    } catch (e: any) {
      notify(e?.message || "内置采集引擎未能启动", true);
    }
  };

  const handleOpenAndroidWebCollector = (platformId: string) => {
    const pdef = PV_PLATFORMS.find((p) => p.id === platformId);
    if (!pdef) return;
    const cred = credentials[platformId] || { username: "", password: "" };
    const bridge = (window as any).NativeAndroidCollector;
    if (bridge && typeof bridge.openPlatformCollector === "function") {
      const config = readMobileConfig();
      if ((platformId === "zhihui" && !config.zhihuiUrl) || (platformId === "we-goodwe" && !config.weStations.length)) {
        notify("请先在账号与本地设置中导入对应的私有平台配置", true);
        return;
      }
      const extractJs = buildAndroidExtractorJs(platformId, config.weStations);
      bridge.openPlatformCollector(
        pdef.id,
        pdef.name,
        platformId === "zhihui" ? config.zhihuiUrl : pdef.url,
        cred.username || "",
        cred.password || "",
        extractJs
      );
    } else {
      notify("请在 Android 安装包内使用「内置浏览器直采」功能", true);
    }
  };

  const handleLedgerImported = (bundle: LedgerBundle) => {
    setLedger(bundle);
    saveCachedLedger(bundle);
    const rawLive = loadCachedRawLive();
    setSnapshot((prev) =>
      mergeRawSnapshotWithLedger(rawLive, bundle, prev?.meta.sourceLabel || "本地导入台账")
    );
    if (runtimePlatform === "windows") void refreshViewData(settings, true);
  };

  const activeDocsRoots = Array.from(
    new Set(
      [
        ...(Array.isArray(settings.localDocsRoots) ? settings.localDocsRoots : []),
        ...(settings.localDocsRoot ? [settings.localDocsRoot] : []),
      ]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  const runDocsScan = async (roots: string[], bindings = settings.docFolderBindings) => {
    if (!supportsLocalDocs || !roots.length) return;
    setScanningDocs(true);
    try {
      const stations = snapshot?.stations || ledger?.stations || [];
      const res = await scanLocalDocsFolders(roots, stations, bindings);
      setLocalDocFiles(res.files);
      setLocalDocsScannedAt(res.scannedAt);
      saveLocalDocsCache({
        rootPath: res.rootPath,
        scannedAt: res.scannedAt,
        totalFiles: res.totalFiles,
        files: res.files,
      });
      notify(`扫描完成：共扫描 ${roots.length} 个目录 / ${res.totalFiles} 份文件。`);
    } catch (e: any) {
      notify(e?.message || "资料库扫描失败", true);
    } finally {
      setScanningDocs(false);
    }
  };

  const handleAddDocsFolder = async () => {
    try {
      const dir = await pickLocalDocsFolder();
      if (!dir) return;
      const nextRoots = Array.from(new Set([...activeDocsRoots, dir]));
      const next = { ...settings, localDocsRoot: nextRoots[0] || "", localDocsRoots: nextRoots };
      setSettings(next);
      saveSettings(next);
      await runDocsScan(nextRoots, next.docFolderBindings);
    } catch (e: any) {
      notify(e?.message || "选择目录失败", true);
    }
  };

  const handleRemoveDocsFolder = async (target: string) => {
    const nextRoots = activeDocsRoots.filter((r) => r !== target);
    const next = { ...settings, localDocsRoot: nextRoots[0] || "", localDocsRoots: nextRoots };
    setSettings(next);
    saveSettings(next);
    if (nextRoots.length) {
      await runDocsScan(nextRoots, next.docFolderBindings);
    } else {
      setLocalDocFiles([]);
      setLocalDocsScannedAt("");
    }
  };

  const handleBindFolderToStation = (folderKey: string, stationId: string) => {
    const nextBindings = { ...(settings.docFolderBindings || {}), [folderKey]: stationId };
    const next = { ...settings, docFolderBindings: nextBindings };
    setSettings(next);
    saveSettings(next);
    const updatedFiles = applyManualFolderBindings(localDocFiles, nextBindings);
    setLocalDocFiles(updatedFiles);
    saveLocalDocsCache({
      rootPath: activeDocsRoots.join(" ; "),
      scannedAt: localDocsScannedAt || "刚刚",
      totalFiles: updatedFiles.length,
      files: updatedFiles,
    });
    const st = (snapshot?.stations || []).find((s) => s.id === stationId);
    notify(`已记住归属规则：「${folderKey}」→ ${st ? `${st.id} ${st.short}` : stationId}`);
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
    <>
      <div className="ambient-stage" aria-hidden="true">
        <div className="ambient-orb ambient-orb-1" />
        <div className="ambient-orb ambient-orb-2" />
        <div className="ambient-orb ambient-orb-3" />
      </div>
      <div className="app-shell min-h-screen flex flex-col md:flex-row text-slate-900">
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

        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/70">
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition ${
                theme === "light"
                  ? "bg-teal-700 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              晨光玻璃
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition ${
                theme === "dark"
                  ? "bg-teal-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              深海夜航
            </button>
          </div>

          <button
            onClick={() => setSettingsOpen(true)}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs font-semibold transition"
          >
            <span className="inline-flex items-center gap-2">
              <Settings className="w-4 h-4 text-teal-700" />
              账号与本地设置
            </span>
            <span className="text-[10px] text-slate-400">本地直采</span>
          </button>
        </div>
      </aside>

      {/* 移动端顶部栏 */}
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
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center"
            aria-label="切换主题"
            title={theme === "light" ? "切换至深海夜航" : "切换至晨光玻璃"}
          >
            {theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4 text-amber-400" />}
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center"
            aria-label="设置"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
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
                telemetryHistory={telemetryHistory}
                onSaveManualMonthly={(monthKey, kwh, sid) => {
                  const next = saveManualMonthlyEnergy(monthKey, kwh, sid);
                  setTelemetryHistory(prev => ({ ...prev, manualMonthlyEnergy: next.manualMonthlyEnergy }));
                  notify(`已保存 ${monthKey} 发电量补录记录`);
                }}
                runtimePlatform={runtimePlatform}
                loading={loading}
                collectProgress={collectProgress}
                onPullLatest={() => refreshViewData(settings, false)}
                onTriggerDirectRefresh={handleTriggerDirectRefresh}
                onOpenCaptchaPlatform={handleOpenCaptchaPlatform}
                onOpenAndroidWebCollector={handleOpenAndroidWebCollector}
                onSelectStation={setSelectedStation}
                onSelectInverter={setSelectedInverter}
              />
            )}

            {nav === "ledger" && (
              <LedgerView
                stations={snapshot.stations}
                ledger={ledger}
                settings={settings}
                isDesktop={runtimePlatform === "windows"}
                onLedgerImported={handleLedgerImported}
                onSelectStation={setSelectedStation}
                onNotify={notify}
              />
            )}

            {nav === "docs" && (
              <DocsView
                stations={snapshot.stations}
                docsMeta={snapshot.docsMeta}
                supportsLocalDocs={supportsLocalDocs}
                localDocsRoots={activeDocsRoots}
                localDocFiles={localDocFiles}
                scannedAt={localDocsScannedAt}
                scanning={scanningDocs}
                onAddFolder={handleAddDocsFolder}
                onRemoveFolder={handleRemoveDocsFolder}
                onRescanFolder={() => runDocsScan(activeDocsRoots)}
                onBindFolderToStation={handleBindFolderToStation}
                onSelectStation={setSelectedStation}
                onOpenFile={async (absPath: string) => {
                  try {
                    await openLocalDocFile(absPath);
                  } catch (e: any) {
                    notify(e?.message || "无法打开文件", true);
                  }
                }}
                onRevealFile={async (absPath: string) => {
                  try {
                    await revealLocalDocInExplorer(absPath);
                  } catch (e: any) {
                    notify(e?.message || "无法定位文件", true);
                  }
                }}
              />
            )}

            {nav === "metering" && (
              <MeteringView
                weMetering={snapshot.weMetering}
                weMeteringHistory={snapshot.weMeteringHistory || []}
                lastRefreshAt={snapshot.meta.lastRefreshAt}
                runtimePlatform={runtimePlatform}
                onOpenWeCaptcha={() => handleOpenCaptchaPlatform("we-goodwe", "固德威 WE 计量平台")}
                onOpenWeAndroid={() => handleOpenAndroidWebCollector("we-goodwe")}
              />
            )}

            {nav === "finance" && (
              <FinanceView
                payments={snapshot.payments}
                stations={snapshot.stations}
                onTogglePaid={(key: string) =>
                  updatePayments((list) => list.map((p) => (p.key === key ? { ...p, checked: !p.checked } : p)))
                }
                onUpdatePayment={(updated) =>
                  updatePayments((list) => list.map((p) => (p.key === updated.key ? updated : p)))
                }
                onAddPayment={(item) => updatePayments((list) => [item, ...list])}
                onDeletePayment={(key: string) => updatePayments((list) => list.filter((p) => p.key !== key))}
              />
            )}
          </>
        )}
      </main>

      {/* 移动端底部导航栏 */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 glass-bar border-t border-slate-200/80 safe-bottom grid grid-cols-5 px-1 py-1.5">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setNav(key)}
            className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-medium transition ${
              nav === key ? "text-teal-700 font-semibold" : "text-slate-500"
            }`}
          >
            <Icon className={`w-4 h-4 mb-0.5 ${nav === key ? "text-teal-700" : "text-slate-400"}`} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* 弹窗与抽屉 */}
      <StationDrawer
        station={selectedStation ? snapshot?.stations.find(s => s.id === selectedStation.id) || null : null}
        docsMeta={snapshot?.docsMeta || []}
        supportsLocalDocs={supportsLocalDocs}
        localFiles={localDocFiles}
        telemetryHistory={telemetryHistory}
        onClose={() => setSelectedStation(null)}
        onSelectInverter={(inv) => setSelectedInverter(inv)}
        onOpenFile={(absPath: string) => openLocalDocFile(absPath).catch((e) => notify(String(e), true))}
        onRevealFile={(absPath: string) => revealLocalDocInExplorer(absPath).catch((e) => notify(String(e), true))}
      />

      <InverterModal
        inverter={selectedInverter ? snapshot?.stations.find(s => s.id === selectedInverter.sid)?.inverters.find(d => d.id === selectedInverter.id) || null : null}
        telemetryHistory={telemetryHistory}
        onClose={() => setSelectedInverter(null)}
      />

      <CaptchaModal
        open={Boolean(captchaTarget)}
        platformId={captchaTarget?.id || ""}
        platformName={captchaTarget?.name || ""}
        bridgeUrl={settings.localBridgeUrl}
        onClose={() => setCaptchaTarget(null)}
        onSuccess={(summary) => {
          notify(summary || `${captchaTarget?.name || "平台"} 采集完成，正在刷新页面…`);
          refreshViewData(settings, true);
        }}
      />

      <SettingsModal
        open={settingsOpen}
        runtimePlatform={runtimePlatform}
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
        onClearCaches={() => {
          clearAllLocalCaches();
          setLedger(null);
          setLocalDocFiles([]);
          refreshViewData(settings, true);
        }}
        onImportOfflineSnapshot={() => refreshViewData(settings, true)}
        onNotify={notify}
      />

      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 max-w-sm px-4 py-3 rounded-xl shadow-lg text-xs font-medium text-white transition ${
            toast.error ? "bg-rose-600" : "bg-slate-900"
          }`}
        >
          {toast.msg}
        </div>
      )}
      </div>
    </>
  );
}
