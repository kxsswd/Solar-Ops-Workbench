import React, { useState } from "react";
import { Copy, Download, Eye, EyeOff, KeyRound, Lock, RefreshCw, Save, Server, ShieldAlert, Trash2, X } from "lucide-react";
import { PV_PLATFORMS } from "../data/platforms";
import { APP_VERSION, checkForAppUpdate, installAppUpdate, UpdateCheckInfo } from "../services/updaterService";
import { AppSettings, PlatformCredential } from "../types/solar";

interface Props {
  open: boolean;
  settings: AppSettings;
  credentials: Record<string, PlatformCredential>;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onSaveCredentials: (next: Record<string, PlatformCredential>) => void;
  onClearCache: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const SettingsModal: React.FC<Props> = ({
  open,
  settings,
  credentials,
  onClose,
  onSaveSettings,
  onSaveCredentials,
  onClearCache,
  onNotify,
}) => {
  const [tab, setTab] = useState<"sync" | "accounts">("accounts");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [credDraft, setCredDraft] = useState<Record<string, PlatformCredential>>(credentials);
  const [showPwd, setShowPwd] = useState<Record<string, boolean>>({});
  const [checkingUpd, setCheckingUpd] = useState(false);
  const [installingUpd, setInstallingUpd] = useState(false);
  const [downloadPct, setDownloadPct] = useState<number>(0);
  const [updateInfo, setUpdateInfo] = useState<{ remoteVer: string; info: UpdateCheckInfo } | null>(null);

  if (!open) return null;

  const updateCred = (pid: string, field: "username" | "password", val: string) => {
    setCredDraft((prev) => ({
      ...prev,
      [pid]: {
        username: prev[pid]?.username || "",
        password: prev[pid]?.password || "",
        [field]: val,
      },
    }));
  };

  const handleSaveAll = () => {
    onSaveSettings(draft);
    onSaveCredentials(credDraft);
    onNotify("配置与平台账号已保存在当前设备本地（不会上传至公开代码库）。");
    onClose();
  };

  const handleCopySecretsJson = async () => {
    const clean: Record<string, { username: string; password: string }> = {};
    for (const p of PV_PLATFORMS) {
      const c = credDraft[p.id];
      if (c?.username || c?.password) {
        clean[p.id] = { username: c.username || "", password: c.password || "" };
      }
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(clean, null, 2));
      onNotify("已复制 JSON，可直接粘贴至 GitHub 仓库 Settings → Secrets → SOLAR_CREDENTIALS_JSON。");
    } catch {
      onNotify("复制失败，请手动授权剪贴板权限", true);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpd(true);
    try {
      const repo = draft.githubOwner && draft.githubRepo
        ? `${draft.githubOwner}/${draft.githubRepo}`
        : "kxsswd/Solar-Ops-Workbench";
      const res = await checkForAppUpdate(repo);
      if (res.hasNew) {
        setUpdateInfo({ remoteVer: res.remoteVer, info: res.info });
        onNotify(`发现新版本 v${res.remoteVer}，可直接点击「一键升级」。`);
      } else {
        setUpdateInfo(null);
        onNotify(`当前 v${APP_VERSION} 已是最新版本。`);
      }
    } catch (e: any) {
      onNotify(e?.message || "检查更新失败", true);
    } finally {
      setCheckingUpd(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo) return;
    setInstallingUpd(true);
    setDownloadPct(0);
    try {
      const msg = await installAppUpdate(updateInfo.info, (pct) => setDownloadPct(pct));
      onNotify(msg);
    } catch (e: any) {
      onNotify(e?.message || "升级失败", true);
    } finally {
      setInstallingUpd(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">工作台设置与本地账号中心</h2>
            <p className="text-xs text-slate-500">当前版本 v{APP_VERSION} · 所有账号密码与口令仅存当前设备本地</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 pt-2 border-b border-slate-200 flex gap-2">
          <button
            onClick={() => setTab("accounts")}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition inline-flex items-center gap-1.5 ${
              tab === "accounts" ? "border-teal-700 text-teal-700" : "border-transparent text-slate-500"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            光伏平台账号密码（本地保存）
          </button>
          <button
            onClick={() => setTab("sync")}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition inline-flex items-center gap-1.5 ${
              tab === "sync" ? "border-teal-700 text-teal-700" : "border-transparent text-slate-500"
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            数据源、同步与版本更新
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === "accounts" && (
            <>
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2.5 text-xs text-amber-900">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  本仓库为 <strong>Public 公开仓库</strong>，代码内不含任何预设账号密码。下方录入的 9 平台凭据仅存于当前设备本地；如需开启 GitHub Actions 云端定时采集，可点击下方按钮复制为 JSON 后填入 GitHub Secrets。
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {PV_PLATFORMS.map((p) => {
                  const val = credDraft[p.id] || { username: "", password: "" };
                  const visible = Boolean(showPwd[p.id]);
                  return (
                    <div key={p.id} className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/60">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                          <span className="text-xs font-bold text-slate-800">{p.name}</span>
                        </div>
                        <span className="text-[10px] text-slate-400">{p.needsCaptcha ? "验证码平台" : "直连"}</span>
                      </div>
                      <input
                        type="text"
                        placeholder="输入登录账号 / 手机号"
                        value={val.username}
                        onChange={(e) => updateCred(p.id, "username", e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                      />
                      <div className="relative">
                        <input
                          type={visible ? "text" : "password"}
                          placeholder="输入登录密码（仅本地保存）"
                          value={val.password}
                          onChange={(e) => updateCred(p.id, "password", e.target.value)}
                          className="w-full pl-2.5 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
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

              <button
                type="button"
                onClick={handleCopySecretsJson}
                className="w-full py-2.5 rounded-xl border border-teal-200 bg-teal-50/70 hover:bg-teal-100/70 text-teal-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                一键复制为 GitHub Secret（SOLAR_CREDENTIALS_JSON）
              </button>
            </>
          )}

          {tab === "sync" && (
            <div className="space-y-4 text-xs">
              {/* 三端应用内更新卡片 */}
              <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-teal-900">软件版本与一键更新（v{APP_VERSION}）</div>
                    <div className="text-[11px] text-teal-800/80 mt-0.5">
                      Windows/Android 支持应用内自动下载并拉起安装，iOS 网页版一键刷新缓存
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCheckUpdate}
                    disabled={checkingUpd || installingUpd}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingUpd ? "animate-spin" : ""}`} />
                    检查更新
                  </button>
                </div>

                {updateInfo && (
                  <div className="bg-white border border-teal-200 rounded-lg p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">发现新版本 v{updateInfo.remoteVer}</span>
                      <button
                        type="button"
                        onClick={handleInstallUpdate}
                        disabled={installingUpd}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {installingUpd ? `下载中 ${downloadPct}%` : "一键升级"}
                      </button>
                    </div>
                    {installingUpd && (
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div className="h-full bg-teal-600 transition-all" style={{ width: `${downloadPct}%` }} />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">运行模式</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, mode: "hybrid-b" })}
                    className={`p-3 rounded-xl border text-left transition ${
                      draft.mode === "hybrid-b" ? "border-teal-600 bg-teal-50/70" : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="font-bold text-slate-900">方案 B：混合双模（当前推荐）</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">GitHub 加密快照 + Windows 本地桥接强刷</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, mode: "custom-server" })}
                    className={`p-3 rounded-xl border text-left transition ${
                      draft.mode === "custom-server" ? "border-teal-600 bg-teal-50/70" : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="font-bold text-slate-900">自建服务器 API（后续扩展）</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">购买云服务器后直连统一 HTTPS 接口</div>
                  </button>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Lock className="w-3.5 h-3.5 text-teal-700" />
                  公开仓库数据加密/解密口令（AES-256-GCM）
                </div>
                <input
                  type="password"
                  placeholder="设置至少 4 位个人口令（需与 GitHub Secret SOLAR_ENCRYPT_PASSPHRASE 一致）"
                  value={draft.encryptPassphrase}
                  onChange={(e) => setDraft({ ...draft, encryptPassphrase: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg"
                />
              </div>

              {draft.mode === "hybrid-b" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-1">GitHub 用户名</label>
                    <input
                      type="text"
                      placeholder="例如：kxsswd"
                      value={draft.githubOwner}
                      onChange={(e) => setDraft({ ...draft, githubOwner: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">GitHub 仓库名</label>
                    <input
                      type="text"
                      placeholder="Solar-Ops-Workbench"
                      value={draft.githubRepo}
                      onChange={(e) => setDraft({ ...draft, githubRepo: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">数据分支名</label>
                    <input
                      type="text"
                      value={draft.githubBranch}
                      onChange={(e) => setDraft({ ...draft, githubBranch: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">国内加速代理前缀（可选）</label>
                    <input
                      type="text"
                      placeholder="例如：https://ghfast.top"
                      value={draft.githubProxyPrefix}
                      onChange={(e) => setDraft({ ...draft, githubProxyPrefix: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-500 mb-1">GitHub Token（仅 Windows 一键推送台账时需要，纯本地保存）</label>
                    <input
                      type="password"
                      placeholder="github_pat_...（仅需当前仓库 Contents: Read and write 权限）"
                      value={draft.githubToken}
                      onChange={(e) => setDraft({ ...draft, githubToken: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-500 mb-1">Windows 本地直连采集桥接地址</label>
                    <input
                      type="text"
                      value={draft.localBridgeUrl}
                      onChange={(e) => setDraft({ ...draft, localBridgeUrl: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-slate-500 mb-1">自建服务器 HTTPS API 地址</label>
                    <input
                      type="url"
                      placeholder="https://solar.yourdomain.com"
                      value={draft.serverApiUrl}
                      onChange={(e) => setDraft({ ...draft, serverApiUrl: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">自建服务器访问令牌（SOLAR_API_TOKEN）</label>
                    <input
                      type="password"
                      placeholder="服务器部署时设置的访问密钥"
                      value={draft.serverApiToken}
                      onChange={(e) => setDraft({ ...draft, serverApiToken: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 flex justify-end">
                <button
                  type="button"
                  onClick={onClearCache}
                  className="px-3 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  清除本地数据缓存
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="p-4 border-t border-slate-200 flex items-center justify-end gap-2 bg-slate-50/80">
          <button onClick={onClose} className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700">
            取消
          </button>
          <button
            onClick={handleSaveAll}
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