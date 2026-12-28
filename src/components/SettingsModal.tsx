import { importMobileConfig } from "../services/privatePlatforms";
import React, { useEffect, useState } from "react";
import {
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Save,
  Server,
  Trash2,
  Upload,
  Wifi,
  X,
} from "lucide-react";
import { PV_PLATFORMS } from "../data/platforms";
import { BridgeHealthInfo, fetchBridgeHealth } from "../services/dataService";
import {
  APP_VERSION,
  checkForAppUpdate,
  DEFAULT_UPDATE_REPO,
  DownloadProgress,
  formatBytes,
  formatSpeed,
  openAcceleratedBrowserDownload,
  runPlatformUpdate,
  UpdateCheckResult,
} from "../services/updaterService";
import { AppSettings, PlatformCredential, RuntimePlatform } from "../types/solar";
import {
  downloadPasswordBookTemplate,
  exportPasswordBookExcel,
  parsePasswordBookFile,
} from "../utils/passwordBook";
import { loadCachedRawLive, saveCachedRawLive } from "../utils/storage";

interface Props {
  open: boolean;
  runtimePlatform: RuntimePlatform;
  settings: AppSettings;
  credentials: Record<string, PlatformCredential>;
  onClose: () => void;
  onSaveSettings: (s: AppSettings) => void;
  onSaveCredentials: (c: Record<string, PlatformCredential>) => void;
  onClearCaches: () => void;
  onImportOfflineSnapshot: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const SettingsModal: React.FC<Props> = ({
  open,
  runtimePlatform,
  settings,
  credentials,
  onClose,
  onSaveSettings,
  onSaveCredentials,
  onClearCaches,
  onImportOfflineSnapshot,
  onNotify,
}) => {
  const [tab, setTab] = useState<"creds" | "sync">("creds");
  const [formSettings, setFormSettings] = useState<AppSettings>(settings);
  const [formCreds, setFormCreds] = useState<Record<string, PlatformCredential>>(credentials);
  const [showPwd, setShowPwd] = useState<Record<string, boolean>>({});
  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealthInfo | null>(null);

  // 软件版本更新状态（GitHub 仅用于编译发布与更新检查）
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormSettings(settings);
    setFormCreds(credentials);
    if (runtimePlatform === "windows") {
      fetchBridgeHealth(settings.localBridgeUrl || "http://127.0.0.1:18787")
        .then(setBridgeHealth)
        .catch(() => setBridgeHealth(null));
    }
  }, [open, settings, credentials, runtimePlatform]);

  useEffect(() => {
    if (!open || runtimePlatform !== "windows") return;
    const timer = window.setInterval(() => {
      fetchBridgeHealth(settings.localBridgeUrl).then(setBridgeHealth).catch(() => setBridgeHealth(null));
    }, 15000);
    return () => window.clearInterval(timer);
  }, [open, settings.localBridgeUrl, runtimePlatform]);

  if (!open) return null;

  const updateCred = (pid: string, field: "username" | "password", val: string) => {
    setFormCreds((prev) => ({
      ...prev,
      [pid]: {
        username: prev[pid]?.username || "",
        password: prev[pid]?.password || "",
        [field]: val,
      },
    }));
  };

  const handleSave = () => {
    onSaveSettings(formSettings);
    onSaveCredentials(formCreds);
    onNotify("账号与本地配置已保存（100% 仅存本机，不上传 GitHub）");
    onClose();
  };

  const handleImportPasswordBook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const { credentials: imported, matchedCount } = await parsePasswordBookFile(file);
      const merged = { ...formCreds, ...imported };
      setFormCreds(merged);
      onSaveCredentials(merged);
      onNotify(`密码本导入成功：已自动匹配并保存 ${matchedCount} 个平台账号密码至本机`);
    } catch (err: any) {
      onNotify(err?.message || "密码本导入失败，请确认使用标准模板填写", true);
    }
  };

  const handleExportSnapshot = () => {
    const raw = loadCachedRawLive();
    if (!raw) {
      onNotify("当前尚无本地快照可导出，请先执行一次采集", true);
      return;
    }
    const blob = new Blob([JSON.stringify(raw, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `solar-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify("已导出本地快照 JSON，可发给手机端离线导入查看");
  };

  const handleImportSnapshotFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        saveCachedRawLive(parsed);
        onImportOfflineSnapshot();
        onNotify("离线快照导入成功，已刷新页面数据");
      } catch {
        onNotify("快照文件格式无效，请选择导出的 JSON 文件", true);
      }
    };
    reader.readAsText(file);
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateInfo(null);
    try {
      const info = await checkForAppUpdate(runtimePlatform, DEFAULT_UPDATE_REPO);
      setUpdateInfo(info);
      if (!info.has_update) {
        onNotify(`当前已是最新版本 v${APP_VERSION}`);
      } else {
        onNotify(`发现新版本 v${info.latest_version}，可点击一键更新`);
      }
    } catch (e: any) {
      onNotify(e?.message || "检查更新失败，请检查网络连接", true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleStartUpdate = async () => {
    if (!updateInfo) return;
    setUpdating(true);
    setDownloadProgress(null);
    try {
      const msg = await runPlatformUpdate(
        runtimePlatform,
        updateInfo,
        (p) => {
          setDownloadProgress(p);
        },
        formSettings.githubProxyPrefix
      );
      onNotify(msg);
    } catch (e: any) {
      onNotify(e?.message || "更新失败，请稍后重试", true);
    } finally {
      setUpdating(false);
    }
  };

  const handleBrowserAcceleratedDownload = async () => {
    if (!updateInfo) return;
    try {
      const msg = await openAcceleratedBrowserDownload(
        runtimePlatform,
        updateInfo,
        formSettings.githubProxyPrefix
      );
      onNotify(msg);
    } catch (e: any) {
      onNotify(e?.message || "打开加速下载链接失败", true);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">工作台设置与本地账号中心</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              当前版本 v{APP_VERSION} · 所有账号密码与电站数据仅存本机，GitHub 不参与运行
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-100 flex gap-2">
          <button
            onClick={() => setTab("creds")}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition inline-flex items-center gap-1.5 ${
              tab === "creds" ? "border-teal-700 text-teal-800" : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            光伏平台账号密码（仅存本机）
          </button>
          <button
            onClick={() => setTab("sync")}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition inline-flex items-center gap-1.5 ${
              tab === "sync" ? "border-teal-700 text-teal-800" : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            本地采集、局域网共享与更新
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {tab === "creds" ? (
            <>
              <div className="bg-teal-50/70 border border-teal-200/80 rounded-xl p-3 text-xs text-teal-900">
                在这里填入各光伏平台账号密码并点击右下角「保存到本机」后，回到运行巡检页点击
                <strong>{runtimePlatform === "windows" ? "「一键本地直采」" : "「手机一键直采」或「内置浏览器直采」"}</strong>
                即可由软件直接拉取数据，无需配置任何 GitHub Secret。
              </div>

              {/* 密码本模板与批量导入/导出 */}
              {runtimePlatform === "windows" ? (
                <p className="text-xs text-slate-600 break-all">
                  智慧光伏入口与 WE 电表配置位于 %APPDATA%\com.solarops.workbench\collector-data\data\platforms.local.json。首次使用请将可信配置复制到此处，重启生效。
                </p>
              ) : runtimePlatform === "android" ? (
                <label className="block text-xs text-slate-600">
                  导入本机智慧光伏与 WE 配置，文件仅保存在本机
                  <input type="file" accept=".json,application/json" className="block mt-1"
                    onChange={async (e) => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = "";
                      if (!file) return;
                      try {
                        if (await importMobileConfig(file)) onNotify("本机平台配置已更新");
                      } catch {
                        onNotify("导入失败，请检查本机平台配置文件格式和可用空间", true);
                      }
                    }} />
                </label>
              ) : null}
              <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                <button
                  type="button"
                  onClick={() => {
                    downloadPasswordBookTemplate();
                    onNotify("已下载《光伏平台密码本模板.xlsx》，填好后点击「导入密码本」即可一键批量导入");
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-teal-50 border border-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition"
                >
                  <Download className="w-3.5 h-3.5 text-teal-700" />
                  下载密码本模板 (.xlsx)
                </button>
                <label className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition">
                  <Upload className="w-3.5 h-3.5" />
                  导入密码本 (.xlsx / .json)
                  <input
                    type="file"
                    accept=".xlsx,.xls,.json"
                    onChange={handleImportPasswordBook}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    exportPasswordBookExcel(formCreds);
                    onNotify("已导出当前本机密码本 Excel 备份（请妥善离线保管，切勿上传公开仓库）");
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-xs font-medium inline-flex items-center gap-1.5 transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出当前密码本
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {PV_PLATFORMS.map((p) => {
                  const cred = formCreds[p.id] || { username: "", password: "" };
                  const visible = Boolean(showPwd[p.id]);
                  return (
                    <div key={p.id} className="border border-slate-200 rounded-xl p-3 bg-slate-50/50 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
                          {p.name}
                        </span>
                        <span className="text-[10px] text-slate-400">{p.needsCaptcha ? "验证码平台" : "直连平台"}</span>
                      </div>
                      <input
                        type="text"
                        placeholder="账号 / 手机号"
                        value={cred.username}
                        onChange={(e) => updateCred(p.id, "username", e.target.value)}
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                      <div className="relative">
                        <input
                          type={visible ? "text" : "password"}
                          placeholder="密码（仅存本机）"
                          value={cred.password}
                          onChange={(e) => updateCred(p.id, "password", e.target.value)}
                          className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 pr-8 focus:outline-none focus:ring-2 focus:ring-teal-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPwd((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        >
                          {visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* 数据源切换 */}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">数据采集与同步模式</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setFormSettings((s) => ({ ...s, mode: "local-direct" }))}
                    className={`p-3 rounded-xl border text-left transition ${
                      formSettings.mode !== "custom-server"
                        ? "border-teal-600 bg-teal-50/60"
                        : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">软件本机独立直采（推荐）</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Windows 内嵌采集引擎开箱即采；Android 手机支持原生直连 + 内置浏览器直采。
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormSettings((s) => ({ ...s, mode: "custom-server" }))}
                    className={`p-3 rounded-xl border text-left transition ${
                      formSettings.mode === "custom-server"
                        ? "border-teal-600 bg-teal-50/60"
                        : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">连接局域网电脑 / 自建服务器</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      适合 iOS 免签网页版或手机外网同步，直接读取 Windows 局域网或自建国内服务器接口。
                    </div>
                  </button>
                </div>
              </div>

              {/* Windows 内置采集引擎与局域网共享信息 */}
              {runtimePlatform === "windows" && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                      <Wifi className="w-3.5 h-3.5 text-teal-700" />
                      Windows 内置采集引擎与局域网共享
                    </div>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                        bridgeHealth?.ok ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {bridgeHealth?.ok ? "引擎运行中" : "按需自动启动"}
                    </span>
                  </div>
                  {bridgeHealth?.browserDetected && (
                    <div className="text-[11px] text-slate-500">
                      已自动识别本机浏览器：{bridgeHealth.browserDetected}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs text-slate-600">后台自动定时巡检间隔</label>
                    <select
                      value={formSettings.autoRefreshMinutes || 0}
                      onChange={(e) =>
                        setFormSettings((s) => ({ ...s, autoRefreshMinutes: Number(e.target.value) || 0 }))
                      }
                      className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                    >
                      <option value={0}>关闭（仅手动点击采集）</option>
                      <option value={15}>每 15 分钟自动采集</option>
                      <option value={30}>每 30 分钟自动采集</option>
                      <option value={60}>每 60 分钟自动采集</option>
                    </select>
                  </div>
                  {bridgeHealth?.schedule && (
                    <div className="space-y-1 text-xs text-slate-600" aria-live="polite">
                      <div>上次自动触发 {bridgeHealth.schedule.lastAt ? new Date(bridgeHealth.schedule.lastAt).toLocaleString() : "尚未触发"}</div>
                      <div>下次自动采集 {bridgeHealth.schedule.nextAt ? new Date(bridgeHealth.schedule.nextAt).toLocaleString() : "已关闭"}</div>
                      {bridgeHealth.schedule.lastError && <div className="text-amber-700">{bridgeHealth.schedule.lastError}</div>}
                    </div>
                  )}
                  {bridgeHealth?.lanUrls && bridgeHealth.lanUrls.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-slate-500">
                        同 Wi-Fi 下，iOS 免签网页版或安卓手机可填写以下地址同步本机数据：
                      </div>
                      {bridgeHealth.lanUrls.map((u) => (
                        <div key={u} className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                          <span className="text-xs font-mono text-slate-800">{u}</span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(u);
                              onNotify(`已复制局域网地址：${u}`);
                            }}
                            className="text-[11px] text-teal-700 hover:underline inline-flex items-center gap-1"
                          >
                            <Copy className="w-3 h-3" /> 复制
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 局域网 / 自建服务器地址配置 */}
              {formSettings.mode === "custom-server" && (
                <div className="space-y-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">
                      Windows 局域网地址或自建服务器 API 地址
                    </label>
                    <input
                      value={formSettings.serverApiUrl}
                      onChange={(e) => setFormSettings((s) => ({ ...s, serverApiUrl: e.target.value }))}
                      placeholder="例如：http://192.168.1.100:18787 或 https://solar.yourdomain.com"
                      className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">访问令牌 Token（可选）</label>
                    <input
                      type="password"
                      value={formSettings.serverApiToken}
                      onChange={(e) => setFormSettings((s) => ({ ...s, serverApiToken: e.target.value }))}
                      placeholder="仅自建服务器启用鉴权时填写"
                      className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                  </div>
                </div>
              )}

              {/* 离线快照导出/导入 */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportSnapshot}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出本地快照 JSON
                </button>
                <label className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  导入离线快照 JSON
                  <input type="file" accept=".json" onChange={handleImportSnapshotFile} className="hidden" />
                </label>
              </div>

              {/* 软件版本与在线更新卡片（GitHub 仅用于发布软件更新） */}
              <div className="p-3.5 rounded-xl bg-teal-50/60 border border-teal-200/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900">软件版本与在线更新</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      当前版本：v{APP_VERSION}（{runtimePlatform === "windows" ? "Windows 桌面版" : runtimePlatform === "android" ? "Android 手机版" : "iOS 免签网页版"}）
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={checkingUpdate || updating}
                    onClick={handleCheckUpdate}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-teal-50 border border-teal-300 text-teal-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
                    {checkingUpdate ? "检查中…" : "检查更新"}
                  </button>
                </div>

                {(runtimePlatform === "windows" || runtimePlatform === "android") && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 pt-0.5">
                    <label className="text-[11px] text-slate-500 shrink-0">
                      下载加速镜像（可选）：
                    </label>
                    <input
                      value={formSettings.githubProxyPrefix || ""}
                      onChange={(e) =>
                        setFormSettings((s) => ({ ...s, githubProxyPrefix: e.target.value }))
                      }
                      placeholder="留空自动测速优选国内镜像 + 6线程分片加速"
                      className="flex-1 text-[11px] bg-white border border-teal-200/80 rounded-lg px-2.5 py-1.5 text-slate-700 placeholder:text-slate-400"
                    />
                  </div>
                )}

                {updateInfo && updateInfo.has_update && (
                  <div className="bg-white rounded-lg p-3 border border-teal-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-teal-800">发现新版本 v{updateInfo.latest_version}</span>
                      <div className="flex items-center gap-1.5">
                        {(runtimePlatform === "windows" || runtimePlatform === "android") &&
                          updateInfo.download_url && (
                            <button
                              type="button"
                              onClick={handleBrowserAcceleratedDownload}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1"
                              title="通过国内加速镜像交由系统浏览器或下载器下载"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              浏览器加速下载
                            </button>
                          )}
                        <button
                          type="button"
                          disabled={updating}
                          onClick={handleStartUpdate}
                          className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {updating
                            ? "加速下载中…"
                            : runtimePlatform === "ios-pwa" || runtimePlatform === "web"
                            ? "立即刷新最新版"
                            : "一键加速下载并安装"}
                        </button>
                      </div>
                    </div>
                    {downloadProgress && (
                      <div className="space-y-1">
                        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-teal-600 transition-all duration-150"
                            style={{ width: `${downloadProgress.percent}%` }}
                          />
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                          <span className="truncate">
                            {downloadProgress.channel || "正在下载安装包…"}
                            {formatSpeed(downloadProgress.speed_bps)
                              ? ` · ${formatSpeed(downloadProgress.speed_bps)}`
                              : ""}
                          </span>
                          <span className="font-mono shrink-0">
                            {downloadProgress.total > 0
                              ? `${formatBytes(downloadProgress.downloaded)} / ${formatBytes(downloadProgress.total)} · `
                              : ""}
                            {downloadProgress.percent}%
                          </span>
                        </div>
                      </div>
                    )}
                    {updateInfo.notes && (
                      <div className="text-[11px] text-slate-600 whitespace-pre-wrap max-h-24 overflow-y-auto pt-1 border-t border-slate-100">
                        {updateInfo.notes}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  onClearCaches();
                  onNotify("已清理本地快照与台账缓存（已保存账号保留）");
                }}
                className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                清理本机数据缓存
              </button>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            保存到本机
          </button>
        </div>
      </div>
    </div>
  );
};