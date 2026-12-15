import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Cpu,
  RefreshCw,
  Sun,
  Zap,
  ChevronRight,
  ChevronDown,
  Server,
  KeyRound,
  Globe,
  AlertCircle,
  ChevronsUpDown,
} from "lucide-react";
import {
  InverterDevice,
  RuntimePlatform,
  StationRow,
  StationStatus,
  WorkbenchSnapshot,
} from "../types/solar";
import { fmtEnergy, fmtPower, StatusBadge } from "./StatusBadge";

interface Props {
  snapshot: WorkbenchSnapshot;
  runtimePlatform: RuntimePlatform;
  loading: boolean;
  collectProgress: string;
  onPullLatest: () => void;
  onTriggerDirectRefresh: () => void;
  onOpenCaptchaPlatform: (platformId: string, platformName: string) => void;
  onOpenAndroidWebCollector: (platformId: string) => void;
  onSelectStation: (station: StationRow) => void;
  onSelectInverter: (inv: InverterDevice) => void;
}

interface PlatformGroup {
  key: string;
  name: string;
  color: string;
  stations: StationRow[];
  offlineCount: number;
  warningCount: number;
  standbyCount: number;
  normalCount: number;
  powerKw: number;
  todayKwh: number;
}

const STATUS_WEIGHT: Record<StationStatus, number> = {
  offline: 0,
  warning: 1,
  standby: 2,
  normal: 3,
  unmonitored: 4,
};

export const OverviewView: React.FC<Props> = ({
  snapshot,
  runtimePlatform,
  loading,
  collectProgress,
  onPullLatest,
  onTriggerDirectRefresh,
  onOpenCaptchaPlatform,
  onOpenAndroidWebCollector,
  onSelectStation,
  onSelectInverter,
}) => {
  const [filter, setFilter] = useState<"all" | StationStatus>("all");
  const [showDiag, setShowDiag] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const stats = useMemo(() => {
    const capMwp = snapshot.stations.reduce((a, s) => a + (Number(s.capMwp) || 0), 0);
    const powerKw = snapshot.stations.reduce((a, s) => a + (Number(s.powerKw) || 0), 0);
    const todayKwh = snapshot.stations.reduce((a, s) => a + (Number(s.todayKwh) || 0), 0);
    const offlineCount = snapshot.stations.filter((s) => s.status === "offline").length;
    const warningCount = snapshot.stations.filter((s) => s.status === "warning").length;
    const standbyCount = snapshot.stations.filter((s) => s.status === "standby").length;
    const normalCount = snapshot.stations.filter((s) => s.status === "normal").length;
    const unmonitoredCount = snapshot.stations.filter((s) => s.status === "unmonitored").length;
    const totalAlarms = snapshot.historyAlarms.length;
    return {
      capMwp,
      powerKw,
      todayKwh,
      offlineCount,
      warningCount,
      standbyCount,
      normalCount,
      unmonitoredCount,
      totalAlarms,
    };
  }, [snapshot]);

  const filteredStations = useMemo(() => {
    return snapshot.stations.filter((s) => {
      if (filter === "all") return true;
      return s.status === filter;
    });
  }, [snapshot.stations, filter]);

  // 二级分类：一级按监控平台分组，二级为该平台下具体电站（按 离线 → 告警 → 待机 → 正常运行 排序）
  const platformGroups = useMemo<PlatformGroup[]>(() => {
    const map = new Map<string, PlatformGroup>();

    for (const st of filteredStations) {
      const primaryPlat = st.platforms?.[0];
      const key = primaryPlat ? primaryPlat.id : "unmonitored";
      const name = primaryPlat ? primaryPlat.short : "未接入监控平台";
      const color = primaryPlat ? primaryPlat.color : "#94a3b8";

      let group = map.get(key);
      if (!group) {
        group = {
          key,
          name,
          color,
          stations: [],
          offlineCount: 0,
          warningCount: 0,
          standbyCount: 0,
          normalCount: 0,
          powerKw: 0,
          todayKwh: 0,
        };
        map.set(key, group);
      }
      group.stations.push(st);
      if (st.status === "offline") group.offlineCount += 1;
      else if (st.status === "warning") group.warningCount += 1;
      else if (st.status === "standby") group.standbyCount += 1;
      else if (st.status === "normal") group.normalCount += 1;
      group.powerKw += Number(st.powerKw) || 0;
      group.todayKwh += Number(st.todayKwh) || 0;
    }

    const groups = Array.from(map.values());
    for (const g of groups) {
      g.stations.sort(
        (a, b) =>
          STATUS_WEIGHT[a.status] - STATUS_WEIGHT[b.status] ||
          b.alarmCount - a.alarmCount ||
          b.offlineDevices - a.offlineDevices ||
          a.id.localeCompare(b.id)
      );
    }

    groups.sort((a, b) => {
      if (a.key === "unmonitored" && b.key !== "unmonitored") return 1;
      if (b.key === "unmonitored" && a.key !== "unmonitored") return -1;
      const aIssue = a.offlineCount * 100 + a.warningCount * 10;
      const bIssue = b.offlineCount * 100 + b.warningCount * 10;
      if (bIssue !== aIssue) return bIssue - aIssue;
      return b.powerKw - a.powerKw || b.stations.length - a.stations.length;
    });

    return groups;
  }, [filteredStations]);

  const allCollapsed = platformGroups.length > 0 && platformGroups.every((g) => collapsedGroups[g.key]);

  const toggleAllGroups = () => {
    if (allCollapsed) {
      setCollapsedGroups({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of platformGroups) next[g.key] = true;
      setCollapsedGroups(next);
    }
  };

  const findInverterById = (invId?: string): InverterDevice | null => {
    if (!invId) return null;
    for (const s of snapshot.stations) {
      const hit = s.inverters.find((d) => d.id === invId);
      if (hit) return hit;
    }
    return null;
  };

  const failures = snapshot.meta.failures || [];

  return (
    <div className="space-y-5">
      {/* 顶部状态栏 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full">
              <Server className="w-3.5 h-3.5" />
              {snapshot.meta.sourceLabel}
            </span>
            {snapshot.meta.lastRefreshAt && (
              <span className="text-xs text-slate-500">
                快照时间：{snapshot.meta.lastRefreshAt.replace("T", " ").slice(0, 16)}
              </span>
            )}
            {failures.length > 0 && (
              <button
                onClick={() => setShowDiag((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full hover:bg-amber-100"
              >
                <AlertCircle className="w-3 h-3" />
                {failures.length} 个平台待处理（点击查看原因）
              </button>
            )}
          </div>
          {(collectProgress || snapshot.meta.refreshMessage) && (
            <p className="text-xs text-slate-500 mt-1.5 truncate">
              {collectProgress || snapshot.meta.refreshMessage}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {(runtimePlatform === "windows" || runtimePlatform === "android") && (
            <button
              onClick={onTriggerDirectRefresh}
              disabled={loading}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition disabled:opacity-50 shadow-xs"
            >
              <Zap className={`w-3.5 h-3.5 text-amber-300 ${loading ? "animate-pulse" : ""}`} />
              {loading
                ? "正在直采…"
                : runtimePlatform === "windows"
                ? "一键本地直采"
                : "手机一键直采"}
            </button>
          )}
          <button
            onClick={onPullLatest}
            disabled={loading}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {runtimePlatform === "windows" ? "重载本地快照" : "同步最新数据"}
          </button>
        </div>
      </div>

      {/* 采集诊断明细（当部分平台失败或待验证码时一键展开查看） */}
      {showDiag && failures.length > 0 && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-4 space-y-2">
          <div className="text-xs font-semibold text-amber-900">本轮采集诊断明细（逐平台原因）</div>
          <div className="space-y-1.5">
            {failures.map((f, idx) => (
              <div key={`${f.id}-${idx}`} className="text-xs text-amber-800 flex items-start gap-2">
                <span className="font-mono font-semibold uppercase bg-white/80 px-1.5 py-0.5 rounded border border-amber-200 shrink-0">
                  {f.id}
                </span>
                <span className="break-all">{f.error}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KPI 总览 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>总装机容量</span>
            <Sun className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5">{stats.capMwp.toFixed(2)} MWp</div>
          <div className="text-[11px] text-slate-400 mt-1">
            共 {snapshot.stations.length} 站 · 正常运行 {stats.normalCount} · 待机 {stats.standbyCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>当前实时功率</span>
            <Zap className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-teal-700 mt-1.5">{fmtPower(stats.powerKw)}</div>
          <div className="text-[11px] text-slate-400 mt-1">在线实时出力汇总</div>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>今日总发电量</span>
            <Cpu className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5">{fmtEnergy(stats.todayKwh)}</div>
          <div className="text-[11px] text-slate-400 mt-1">{snapshot.meta.date}</div>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>异常与离线</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-rose-600 mt-1.5">
            {stats.offlineCount + stats.warningCount} 站
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            离线 {stats.offlineCount} · 告警 {stats.warningCount} · 明细 {stats.totalAlarms} 条
          </div>
        </div>
      </div>

      {/* 多平台状态卡片 */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="text-sm font-semibold text-slate-800">监控平台接入总览</h2>
          {runtimePlatform === "android" && (
            <span className="text-[11px] text-teal-700">提示：点任意卡片「内置浏览器直采」可在手机独立抓取</span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
          {snapshot.platforms.map((p) => (
            <div key={p.id} className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                    <span className="text-xs font-semibold text-slate-800 truncate">{p.short}</span>
                  </div>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
                      p.mode === "live"
                        ? "bg-emerald-50 text-emerald-700"
                        : p.mode === "cache"
                        ? "bg-amber-50 text-amber-700"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {p.mode === "live" ? "实时" : p.mode === "cache" ? "缓存" : "待采集"}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-sm font-bold text-slate-900">{fmtPower(p.powerKw)}</span>
                  <span className="text-[11px] text-slate-500">{p.stations} 站 / {p.devices} 台</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                  <span>日发 {fmtEnergy(p.todayKwh)}</span>
                  <span className={p.alarms > 0 ? "text-rose-600 font-semibold" : ""}>
                    {p.alarms > 0 ? `${p.alarms} 告警` : p.updated}
                  </span>
                </div>
              </div>

              {runtimePlatform === "windows" && p.needsCaptcha && (
                <button
                  onClick={() => onOpenCaptchaPlatform(p.id, p.name)}
                  className="mt-2.5 w-full py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-medium inline-flex items-center justify-center gap-1 transition"
                >
                  <KeyRound className="w-3 h-3" />
                  输入验证码采集
                </button>
              )}

              {runtimePlatform === "android" && (
                <button
                  onClick={() => onOpenAndroidWebCollector(p.id)}
                  className="mt-2.5 w-full py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-medium inline-flex items-center justify-center gap-1 transition"
                >
                  <Globe className="w-3 h-3" />
                  内置浏览器直采
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 主体两栏：二级分类电站运行列表（一级平台 → 二级电站）+ 告警明细 */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-800">电站运行列表（按平台二级分类 · 离线/告警优先）</h2>
                <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-3 flex-wrap">
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-rose-500" />离线：整站断连</span>
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />告警：存在故障/部分离线</span>
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-sky-500" />待机：在线零出力</span>
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />正常运行：并网发电中</span>
                </div>
              </div>
              {platformGroups.length > 0 && (
                <button
                  onClick={toggleAllGroups}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium inline-flex items-center gap-1 transition"
                >
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                  {allCollapsed ? "全部展开" : "全部收起"}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { key: "all", label: `全部 (${snapshot.stations.length})` },
                { key: "offline", label: `离线 (${stats.offlineCount})` },
                { key: "warning", label: `告警 (${stats.warningCount})` },
                { key: "standby", label: `待机 (${stats.standbyCount})` },
                { key: "normal", label: `正常运行 (${stats.normalCount})` },
                { key: "unmonitored", label: `未接入 (${stats.unmonitoredCount})` },
              ].map((t) => (
                <button
                  key={t.key}
                  onClick={() => setFilter(t.key as typeof filter)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                    filter === t.key ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-200/80">
            {platformGroups.map((group) => {
              const collapsed = Boolean(collapsedGroups[group.key]);
              return (
                <div key={group.key}>
                  {/* 一级分类：监控平台标题栏 */}
                  <button
                    onClick={() => setCollapsedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                    className="w-full px-4 py-2.5 bg-slate-50/90 hover:bg-slate-100/80 transition flex items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      {collapsed ? (
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: group.color }} />
                      <span className="text-xs font-bold text-slate-800">{group.name}</span>
                      <span className="text-[11px] text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded-md">
                        {group.stations.length} 站
                      </span>
                      {group.offlineCount > 0 && (
                        <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded-md">
                          离线 {group.offlineCount}
                        </span>
                      )}
                      {group.warningCount > 0 && (
                        <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md">
                          告警 {group.warningCount}
                        </span>
                      )}
                      {group.standbyCount > 0 && (
                        <span className="text-[10px] font-medium text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded-md">
                          待机 {group.standbyCount}
                        </span>
                      )}
                      {group.normalCount > 0 && (
                        <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-md">
                          正常运行 {group.normalCount}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 shrink-0 hidden sm:flex items-center gap-3">
                      <span>功率 {fmtPower(group.powerKw)}</span>
                      <span>日发 {fmtEnergy(group.todayKwh)}</span>
                    </div>
                  </button>

                  {/* 二级分类：该平台下的具体电站 */}
                  {!collapsed && (
                    <div className="divide-y divide-slate-100">
                      {group.stations.map((st) => (
                        <button
                          key={st.id}
                          onClick={() => onSelectStation(st)}
                          className="w-full text-left pl-9 pr-4 py-3 hover:bg-slate-50/80 transition flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[11px] font-mono text-slate-400">{st.id}</span>
                              <span className="text-sm font-semibold text-slate-900 truncate">{st.short}</span>
                              <StatusBadge status={st.status} small />
                              {st.alarmCount > 0 && (
                                <span className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md font-medium">
                                  {st.alarmCount} 条告警
                                </span>
                              )}
                              {st.offlineDevices > 0 && (
                                <span className="text-[11px] text-rose-600 font-medium">{st.offlineDevices} 台离线</span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
                              <span>{st.capMwp.toFixed(2)} MWp</span>
                              <span>功率 {fmtPower(st.powerKw)}</span>
                              <span>日发 {fmtEnergy(st.todayKwh)}</span>
                              <span className={st.totalDevices > 0 ? "text-slate-600" : "text-slate-400"}>
                                逆变器 {st.totalDevices} 台
                              </span>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {!platformGroups.length && (
              <div className="p-8 text-center text-xs text-slate-400">当前筛选条件下无电站</div>
            )}
          </div>
        </div>

        {/* 告警明细 */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-800">当前与近期告警</h2>
            <span className="text-xs text-rose-600 font-semibold">{snapshot.historyAlarms.length} 条</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
            {snapshot.historyAlarms.map((a) => {
              const inv = findInverterById(a.inverterId);
              const station = snapshot.stations.find((s) => s.id === a.sid);
              return (
                <div key={a.id} className="p-3.5 hover:bg-slate-50/70 transition">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          a.level === "offline" ? "bg-rose-500" : a.level === "fault" ? "bg-rose-600" : "bg-amber-500"
                        }`}
                      />
                      <span className="text-xs font-semibold text-slate-900 truncate">{a.short || a.sid}</span>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">{a.time}</span>
                  </div>
                  <div className="text-xs text-rose-700 mt-1">{a.msg}</div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between gap-2">
                    <span className="truncate">设备：{a.device || "未知设备"}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {inv ? (
                        <button
                          onClick={() => onSelectInverter(inv)}
                          className="text-teal-700 hover:underline font-medium"
                        >
                          定位逆变器 →
                        </button>
                      ) : station ? (
                        <button
                          onClick={() => onSelectStation(station)}
                          className="text-teal-700 hover:underline font-medium"
                        >
                          查看电站 →
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
            {!snapshot.historyAlarms.length && (
              <div className="p-10 text-center text-xs text-slate-400">当前无告警，全部运行正常</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
