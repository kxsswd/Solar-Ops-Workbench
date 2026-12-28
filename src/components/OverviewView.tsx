import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Cpu,
  RefreshCw,
  Sun,
  Zap,
  ChevronRight,
  Server,
  KeyRound,
  Globe,
  AlertCircle,
  TrendingUp,
  X,
  History,
  WifiOff,
} from "lucide-react";
import {
  HistoricalAlarmRecord,
  InverterDevice,
  RuntimePlatform,
  StationRow,
  StationStatus,
  TelemetryHistoryStore,
  WorkbenchSnapshot,
} from "../types/solar";
import { diagnoseDeviceOrStation } from "../utils/faultDiagnosis";
import { fmtEnergy, fmtPower, StatusBadge } from "./StatusBadge";
import { EnergyAnalysisModal, PowerAnalysisModal } from "./TelemetryCharts";

interface Props {
  snapshot: WorkbenchSnapshot;
  telemetryHistory: TelemetryHistoryStore;
  runtimePlatform: RuntimePlatform;
  loading: boolean;
  collectProgress: string;
  onPullLatest: () => void;
  onTriggerDirectRefresh: () => void;
  onOpenCaptchaPlatform: (platformId: string, platformName: string) => void;
  onOpenAndroidWebCollector: (platformId: string) => void;
  onSelectStation: (station: StationRow) => void;
  onSelectInverter: (inv: InverterDevice) => void;
  onSaveManualMonthly: (monthKey: string, kwh: number, stationId?: string) => void;
}

const STATUS_WEIGHT: Record<StationStatus, number> = {
  warning: 0,
  offline: 1,
  standby: 2,
  normal: 3,
  unknown: 4,
  unmonitored: 5,
};

function summaryReading(value: number, count: number, missing = 0, format: (n: number) => string) {
  if (!count) return "—";
  if (missing >= count) return "未读到";
  return format(value) + (missing ? "（部分）" : "");
}

export const OverviewView: React.FC<Props> = ({
  snapshot,
  telemetryHistory,
  runtimePlatform,
  loading,
  collectProgress,
  onPullLatest,
  onTriggerDirectRefresh,
  onOpenCaptchaPlatform,
  onOpenAndroidWebCollector,
  onSelectStation,
  onSelectInverter,
  onSaveManualMonthly,
}) => {
  const [filter, setFilter] = useState<"all" | Exclude<StationStatus, "unmonitored">>("all");
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(null);
  const [showDiag, setShowDiag] = useState(false);
  const [rightTab, setRightTab] = useState<"current" | "history" | "offlineStandby">("current");
  const [expandedAlarmId, setExpandedAlarmId] = useState<string | null>(null);

  // KPI 卡片联动弹窗状态
  const [powerModalOpen, setPowerModalOpen] = useState(false);
  const [energyModalOpen, setEnergyModalOpen] = useState(false);
  const [abnormalModalOpen, setAbnormalModalOpen] = useState(false);

  // 仅保留已接入监控平台的电站用于「运行巡检」列表
  const monitoredStations = useMemo(
    () => snapshot.stations.filter((s) => s.status !== "unmonitored"),
    [snapshot.stations]
  );

  // 除固德威外，逐平台核对台账登记站数 vs 实采接入站数
  const platformCoverage = useMemo(() => {
    return snapshot.platforms
      .filter((p) => p.id !== "goodwe")
      .map((p) => {
        const expected = snapshot.stations.filter((s) =>
          (s.platforms || []).some((pl) => pl.id === p.id)
        );
        const liveMatched = expected.filter((s) => s.status !== "unmonitored");
        const missing = expected.filter((s) => s.status === "unmonitored").map((s) => s.short);
        return {
          id: p.id,
          short: p.short,
          color: p.color,
          mode: p.mode,
          liveStations: p.stations,
          expectedCount: expected.length,
          matchedCount: liveMatched.length,
          missing,
        };
      });
  }, [snapshot.platforms, snapshot.stations]);

  const stats = useMemo(() => {
    const capMwp = snapshot.stations.reduce((a, s) => a + (Number(s.capMwp) || 0), 0);
    const powerKw = monitoredStations.reduce((a, s) => a + (Number(s.powerKw) || 0), 0);
    const todayKwh = monitoredStations.reduce((a, s) => a + (Number(s.todayKwh) || 0), 0);
    const offlineCount = monitoredStations.filter((s) => s.status === "offline").length;
    const warningCount = monitoredStations.filter((s) => s.status === "warning").length;
    const standbyCount = monitoredStations.filter((s) => s.status === "standby").length;
    const normalCount = monitoredStations.filter((s) => s.status === "normal").length;
    const totalAlarms = snapshot.historyAlarms.length;
    return {
      capMwp,
      powerKw,
      todayKwh,
      offlineCount,
      warningCount,
      standbyCount,
      normalCount,
      monitoredCount: monitoredStations.length,
      powerMissingCount: monitoredStations.filter(s => s.powerMissing).length,
      energyMissingCount: monitoredStations.filter(s => s.energyMissing).length,
      totalAlarms,
    };
  }, [snapshot, monitoredStations]);

  // 取消二级分类：扁平展示所有已接入电站，严格按 告警 → 离线 → 待机 → 正常运行 排序
  const filteredStations = useMemo(() => {
    return monitoredStations
      .filter((s) => {
        if (selectedPlatformId && !(s.platforms || []).some((pl) => pl.id === selectedPlatformId)) {
          return false;
        }
        if (filter === "all") return true;
        return s.status === filter;
      })
      .sort(
        (a, b) =>
          STATUS_WEIGHT[a.status] - STATUS_WEIGHT[b.status] ||
          b.alarmCount - a.alarmCount ||
          b.offlineDevices - a.offlineDevices ||
          a.id.localeCompare(b.id)
      );
  }, [monitoredStations, filter, selectedPlatformId]);

  const allowedSidsForPlatform = useMemo(() => {
    if (!selectedPlatformId) return null;
    return new Set(
      monitoredStations
        .filter((s) => (s.platforms || []).some((pl) => pl.id === selectedPlatformId))
        .map((s) => s.id)
    );
  }, [monitoredStations, selectedPlatformId]);

  const visibleCurrentAlarms = useMemo(() => {
    const baseList = Array.isArray(snapshot.historyAlarms) ? snapshot.historyAlarms : [];
    const filtered = !allowedSidsForPlatform
      ? baseList
      : baseList.filter(
          (a) =>
            (a.sid && allowedSidsForPlatform.has(a.sid)) ||
            (!a.sid && (!selectedPlatformId || a.platformId === selectedPlatformId))
        );
    // 兜底校验：确保所有处于告警/离线状态的已接入电站都有对应告警条目，杜绝“左侧有异常站但右侧显示 0 条”
    const coveredSids = new Set(filtered.map((a) => a.sid).filter(Boolean));
    const extras = monitoredStations
      .filter((s) => {
        if (s.status !== "warning" && s.status !== "offline") return false;
        if (allowedSidsForPlatform && !allowedSidsForPlatform.has(s.id)) return false;
        return !coveredSids.has(s.id);
      })
      .map((s) => {
        const badDev = s.inverters.find((d) => d.status === "warning" || d.status === "offline");
        const primaryPlat = s.platforms?.[0];
        return {
          id: `${s.id}-ui-fallback`,
          sid: s.id,
          short: s.short,
          inverterId: badDev?.id,
          platformId: primaryPlat?.id,
          platformShort: primaryPlat?.short,
          time: primaryPlat?.updated || snapshot.meta.lastRefreshAt?.replace("T", " ").slice(11, 16) || "当前",
          device: badDev?.name || primaryPlat?.short || "电站监测终端",
          msg:
            s.status === "offline"
              ? `整站通讯离线（离线逆变器 ${s.offlineDevices}/${s.totalDevices || 1} 台）`
              : badDev
              ? `逆变器 ${badDev.name} 状态异常（${badDev.runStatus}）`
              : `监控平台报告 ${s.alarmCount || 1} 项运行告警，请核查逆变器与并网状态`,
          level: (s.status === "offline" ? "offline" : "warning") as "offline" | "warning" | "fault",
          state: "待处理",
        };
      });
    return extras.length ? [...filtered, ...extras] : filtered;
  }, [snapshot.historyAlarms, snapshot.meta.lastRefreshAt, allowedSidsForPlatform, selectedPlatformId, monitoredStations]);

  const visibleHistoricalAlarms = useMemo<HistoricalAlarmRecord[]>(() => {
    const list = snapshot.alarmHistory || [];
    if (!allowedSidsForPlatform) return list;
    return list.filter((a) => (!!a.sid && allowedSidsForPlatform.has(a.sid)) || a.platformId === selectedPlatformId);
  }, [snapshot.alarmHistory, allowedSidsForPlatform, selectedPlatformId]);

  const offlineAndStandbyStations = useMemo(() => {
    return monitoredStations
      .filter((s) => {
        if (selectedPlatformId && !(s.platforms || []).some((pl) => pl.id === selectedPlatformId)) return false;
        return s.status === "offline" || s.status === "standby";
      })
      .sort((a, b) => STATUS_WEIGHT[a.status] - STATUS_WEIGHT[b.status] || a.id.localeCompare(b.id));
  }, [monitoredStations, selectedPlatformId]);

  // 异常电站与异常逆变器汇总（用于点击「异常与离线」KPI 卡片联动弹窗）
  const abnormalStations = useMemo(
    () =>
      monitoredStations
        .filter((s) => s.status === "warning" || s.status === "offline")
        .sort((a, b) => STATUS_WEIGHT[a.status] - STATUS_WEIGHT[b.status] || b.alarmCount - a.alarmCount),
    [monitoredStations]
  );

  const abnormalInverters = useMemo(
    () =>
      monitoredStations
        .flatMap((s) => s.inverters)
        .filter((d) => d.status === "warning" || d.status === "offline")
        .sort((a, b) => (a.status === "warning" ? 0 : 1) - (b.status === "warning" ? 0 : 1)),
    [monitoredStations]
  );

  const selectedPlatformName = useMemo(
    () => snapshot.platforms.find((p) => p.id === selectedPlatformId)?.short || null,
    [snapshot.platforms, selectedPlatformId]
  );

  const handleTogglePlatformCard = (pid: string) => {
    setSelectedPlatformId((prev) => (prev === pid ? null : pid));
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
            <button
              onClick={() => setShowDiag((v) => !v)}
              className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full border transition ${
                failures.length > 0
                  ? "text-amber-700 bg-amber-50 border-amber-200 hover:bg-amber-100"
                  : "text-slate-600 bg-slate-100 border-slate-200 hover:bg-slate-200"
              }`}
            >
              <AlertCircle className="w-3 h-3" />
              {failures.length > 0
                ? `${failures.length} 个平台待处理 · 接入核对`
                : "平台接入完整度核对"}
            </button>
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

      {/* 采集诊断明细 + 平台接入完整度核对 */}
      {showDiag && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-4 space-y-3">
          {failures.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-amber-900">本轮采集诊断明细（逐平台原因）</div>
              {failures.map((f, idx) => (
                <div key={`${f.id}-${idx}`} className="text-xs text-amber-800 flex items-start gap-2">
                  <span className="font-mono font-semibold uppercase bg-white/80 px-1.5 py-0.5 rounded border border-amber-200 shrink-0">
                    {f.id}
                  </span>
                  <span className="break-all">{f.error}</span>
                </div>
              ))}
            </div>
          )}
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-800">各平台电站接入核对（除固德威外）</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {platformCoverage.map((pc) => (
                <div key={pc.id} className="bg-white border border-slate-200/80 rounded-xl p-2.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: pc.color }} />
                      {pc.short}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                        pc.liveStations > 0 && pc.missing.length === 0
                          ? "bg-emerald-50 text-emerald-700"
                          : pc.liveStations > 0
                          ? "bg-amber-50 text-amber-700"
                          : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {pc.liveStations > 0 && pc.missing.length === 0
                        ? "已完整接入"
                        : pc.liveStations > 0
                        ? `待核对 ${pc.missing.length} 站`
                        : "待采集"}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    实采 {pc.liveStations} 站{pc.expectedCount > 0 ? ` · 台账匹配 ${pc.matchedCount}/${pc.expectedCount}` : ""}
                  </div>
                  {pc.missing.length > 0 && (
                    <div className="text-[11px] text-amber-700 truncate" title={pc.missing.join("、")}>
                      未采回：{pc.missing.join("、")}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* KPI 总览（实时功率 / 今日发电量 / 异常与离线 均可点击联动） */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>总装机容量</span>
            <Sun className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5">{stats.capMwp.toFixed(2)} MWp</div>
          <div className="text-[11px] text-slate-400 mt-1">
            已接入 {stats.monitoredCount} 站 · 运行 {stats.normalCount} · 待机 {stats.standbyCount}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPowerModalOpen(true)}
          className="text-left bg-white border border-slate-200/80 hover:border-teal-500 rounded-2xl p-4 shadow-xs transition group cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              当前实时功率
              <TrendingUp className="w-3.5 h-3.5 text-teal-600 opacity-80 group-hover:opacity-100" />
            </span>
            <Zap className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-teal-700 mt-1.5">{summaryReading(stats.powerKw, stats.monitoredCount, stats.powerMissingCount, fmtPower)}</div>
          <div className="text-[11px] text-teal-700 font-medium mt-1">点击查看总/电站/逆变器功率曲线 →</div>
        </button>

        <button
          type="button"
          onClick={() => setEnergyModalOpen(true)}
          className="text-left bg-white border border-slate-200/80 hover:border-sky-500 rounded-2xl p-4 shadow-xs transition group cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              今日总发电量
              <BarChart3 className="w-3.5 h-3.5 text-sky-600 opacity-80 group-hover:opacity-100" />
            </span>
            <Cpu className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5">{summaryReading(stats.todayKwh, stats.monitoredCount, stats.energyMissingCount, fmtEnergy)}</div>
          <div className="text-[11px] text-sky-700 font-medium mt-1">点击查看年/月/日发电量柱状图 →</div>
        </button>

        <button
          type="button"
          onClick={() => setAbnormalModalOpen(true)}
          className="text-left bg-white border border-slate-200/80 hover:border-rose-500 rounded-2xl p-4 shadow-xs transition group cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>异常与离线</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-rose-600 mt-1.5">
            {stats.warningCount + stats.offlineCount} 站
          </div>
          <div className="text-[11px] text-rose-700 font-medium mt-1">
            告警 {stats.warningCount} · 离线 {stats.offlineCount} · 点此定位设备 →
          </div>
        </button>
      </div>

      {/* 多平台状态卡片 */}
      <div>
        <div className="flex items-center justify-between mb-2.5 gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-800">监控平台接入总览</h2>
            <span className="text-[11px] text-slate-500">点击平台卡片可筛选下方电站，再次点击恢复全部</span>
          </div>
          {selectedPlatformName && (
            <button
              type="button"
              onClick={() => setSelectedPlatformId(null)}
              className="text-[11px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full hover:bg-teal-100 transition"
            >
              当前仅看：{selectedPlatformName} × 恢复全部
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
          {snapshot.platforms.map((p) => {
            const isSelected = selectedPlatformId === p.id;
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => handleTogglePlatformCard(p.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleTogglePlatformCard(p.id);
                  }
                }}
                className={`bg-white border rounded-xl p-3 shadow-xs flex flex-col justify-between cursor-pointer transition select-none ${
                  isSelected
                    ? "border-teal-600 ring-2 ring-teal-500/40"
                    : selectedPlatformId
                    ? "border-slate-200/80 opacity-65 hover:opacity-100"
                    : "border-slate-200/80 hover:border-teal-400"
                }`}
              >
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
                    <span className="text-sm font-bold text-slate-900">{summaryReading(p.powerKw, p.stations, p.powerMissingCount, fmtPower)}</span>
                    <span className="text-[11px] text-slate-500">{p.stations} 站 / {p.devices} 台</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>日发 {summaryReading(p.todayKwh, p.stations, p.energyMissingCount, fmtEnergy)}</span>
                    <span className={p.alarms > 0 ? "text-rose-600 font-semibold" : ""}>
                      {p.alarms > 0 ? `${p.alarms} 告警` : p.updated}
                    </span>
                  </div>
                </div>

                {runtimePlatform === "windows" && p.needsCaptcha && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenCaptchaPlatform(p.id, p.name);
                    }}
                    className="mt-2.5 w-full py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-medium inline-flex items-center justify-center gap-1 transition"
                  >
                    <KeyRound className="w-3 h-3" />
                    输入验证码采集
                  </button>
                )}

                {runtimePlatform === "android" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenAndroidWebCollector(p.id);
                    }}
                    className="mt-2.5 w-full py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-medium inline-flex items-center justify-center gap-1 transition"
                  >
                    <Globe className="w-3 h-3" />
                    内置浏览器直采
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 主体两栏：扁平电站运行列表（按 告警 → 离线 → 待机 → 正常运行 排序）+ 三标签告警与状态中心 */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-800">
                  电站运行列表（按 告警 → 离线 → 待机 → 正常运行 排序）
                </h2>
                <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-3 flex-wrap">
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />告警：存在故障或部分离线</span>
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-rose-500" />离线：整站断连</span>
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-sky-500" />待机：在线零出力</span>
                  <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />正常运行：并网发电中</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { key: "all", label: `全部已接入 (${stats.monitoredCount})` },
                { key: "warning", label: `告警 (${stats.warningCount})` },
                { key: "offline", label: `离线 (${stats.offlineCount})` },
                { key: "standby", label: `待机 (${stats.standbyCount})` },
                { key: "normal", label: `正常运行 (${stats.normalCount})` },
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

          <div className="divide-y divide-slate-100">
            {filteredStations.map((st) => {
              const primaryPlat = st.platforms?.[0];
              const runCnt = st.inverters.filter((d) => d.status === "normal").length;
              const sbCnt = st.inverters.filter((d) => d.status === "standby").length;
              const warnCnt = st.inverters.filter((d) => d.status === "warning").length;
              const offCnt = st.inverters.filter((d) => d.status === "offline").length;
              return (
                <button
                  key={st.id}
                  onClick={() => onSelectStation(st)}
                  className="w-full text-left px-4 py-3 hover:bg-slate-50/80 transition flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-mono text-slate-400">{st.id}</span>
                      <span className="text-sm font-semibold text-slate-900 truncate">{st.short}</span>
                      <StatusBadge status={st.status} small />
                      {primaryPlat && (
                        <span
                          className="text-[10px] font-semibold text-white px-1.5 py-0.5 rounded"
                          style={{ backgroundColor: primaryPlat.color }}
                        >
                          {primaryPlat.short}
                        </span>
                      )}
                      {st.alarmCount > 0 && (
                        <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md font-medium">
                          {st.alarmCount} 条告警
                        </span>
                      )}
                      {st.offlineDevices > 0 && (
                        <span className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded-md font-medium">
                          {st.offlineDevices} 台离线
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
                      <span>{st.capMwp.toFixed(2)} MWp</span>
                      <span>功率 {st.powerMissing ? "未读到" : fmtPower(st.powerKw)}</span>
                      <span>日发 {st.energyMissing ? "未读到" : fmtEnergy(st.todayKwh)}</span>
                      <span className={st.totalDevices > 0 ? "text-slate-600" : "text-slate-400"}>
                        {st.totalDevices > 0
                          ? `逆变器 ${st.totalDevices} 台（运行 ${runCnt} / 待机 ${sbCnt} / 告警 ${warnCnt} / 离线 ${offCnt}）`
                          : "逆变器 0 台"}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              );
            })}
            {!filteredStations.length && (
              <div className="p-8 text-center text-xs text-slate-400">当前筛选条件下无电站</div>
            )}
          </div>
        </div>

        {/* 右侧：当前告警 / 历史告警 / 离线与待机 三栏面板 */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="p-3.5 border-b border-slate-100 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-800">
                告警与运行异常中心{selectedPlatformName ? `（${selectedPlatformName}）` : ""}
              </h2>
              <span className="text-xs text-rose-600 font-semibold">
                {rightTab === "current"
                  ? `${visibleCurrentAlarms.length} 条`
                  : rightTab === "history"
                  ? `${visibleHistoricalAlarms.length} 条`
                  : `${offlineAndStandbyStations.length} 站`}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100">
              <button
                type="button"
                onClick={() => setRightTab("current")}
                className={`py-1.5 rounded-lg text-[11px] font-semibold transition ${
                  rightTab === "current" ? "bg-teal-700 text-white" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                当前告警 ({visibleCurrentAlarms.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab("history")}
                className={`py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition ${
                  rightTab === "history" ? "bg-teal-700 text-white" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <History className="w-3 h-3" />
                历史 ({visibleHistoricalAlarms.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab("offlineStandby")}
                className={`py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition ${
                  rightTab === "offlineStandby" ? "bg-teal-700 text-white" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <WifiOff className="w-3 h-3" />
                离线/待机 ({offlineAndStandbyStations.length})
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {rightTab === "current" && (
              <>
                {visibleCurrentAlarms.map((a) => {
                  const inv = findInverterById(a.inverterId);
                  const station = snapshot.stations.find((s) => s.id === a.sid);
                  const diag = diagnoseDeviceOrStation(
                    a.level === "offline" ? "offline" : "warning",
                    a.msg
                  );
                  const expanded = expandedAlarmId === a.id;
                  return (
                    <div key={a.id} className="p-3.5 hover:bg-slate-50/70 transition space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              a.level === "offline" ? "bg-rose-500" : a.level === "fault" ? "bg-rose-600" : "bg-amber-500"
                            }`}
                          />
                          <span className="text-xs font-semibold text-slate-900 truncate">{a.short || a.sid}</span>
                          {a.platformShort && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                              {a.platformShort}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400 shrink-0">{a.time}</span>
                      </div>
                      <div className="text-xs font-medium text-rose-700">{a.msg}</div>
                      <div className="text-[11px] text-slate-600 leading-relaxed">{diag.summary}</div>

                      {expanded && (
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-[11px] space-y-1.5">
                          <div>
                            <span className="font-semibold text-amber-900">可能原由：</span>
                            <ul className="list-disc pl-4 text-slate-700 mt-0.5 space-y-0.5">
                              {diag.causes.map((c, idx) => (
                                <li key={idx}>{c}</li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <span className="font-semibold text-teal-900">建议排查与解决方案：</span>
                            <ul className="list-disc pl-4 text-slate-700 mt-0.5 space-y-0.5">
                              {diag.solutions.map((s, idx) => (
                                <li key={idx}>{s}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      )}

                      <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2 pt-0.5">
                        <span className="truncate">设备：{a.device || "电站监测"}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setExpandedAlarmId(expanded ? null : a.id)}
                            className="text-amber-700 hover:underline font-medium"
                          >
                            {expanded ? "收起诊断" : "原由与方案"}
                          </button>
                          {inv ? (
                            <button
                              type="button"
                              onClick={() => onSelectInverter(inv)}
                              className="text-teal-700 hover:underline font-medium"
                            >
                              定位逆变器 →
                            </button>
                          ) : station ? (
                            <button
                              type="button"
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
                {!visibleCurrentAlarms.length && (
                  <div className="p-10 text-center text-xs text-slate-400">当前无活动告警，全部运行正常</div>
                )}
              </>
            )}

            {rightTab === "history" && (
              <>
                {visibleHistoricalAlarms.map((h) => {
                  const station = snapshot.stations.find((s) => s.id === h.sid);
                  return (
                    <div key={h.id} className="p-3.5 hover:bg-slate-50/70 transition space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              h.active
                                ? "bg-rose-50 text-rose-700 border border-rose-200"
                                : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            }`}
                          >
                            {h.active ? "告警中" : "已恢复"}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 truncate">{h.short || h.sid}</span>
                        </div>
                        <span className="text-[11px] text-slate-400 shrink-0">{h.lastSeenAt}</span>
                      </div>
                      <div className="text-xs text-slate-800">{h.msg}</div>
                      <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                        <span className="truncate">
                          首次：{h.firstSeenAt} {h.resolvedAt ? `· 恢复：${h.resolvedAt}` : ""}
                        </span>
                        {station && (
                          <button
                            type="button"
                            onClick={() => onSelectStation(station)}
                            className="text-teal-700 hover:underline font-medium shrink-0"
                          >
                            查看电站 →
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {!visibleHistoricalAlarms.length && (
                  <div className="p-10 text-center text-xs text-slate-400">暂无历史告警记录（每次一键直采后自动沉淀保留 90 天）</div>
                )}
              </>
            )}

            {rightTab === "offlineStandby" && (
              <>
                {offlineAndStandbyStations.map((st) => {
                  const diag = diagnoseDeviceOrStation(st.status, "", { offlineDevices: st.offlineDevices });
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onSelectStation(st)}
                      className="w-full text-left p-3.5 hover:bg-slate-50/80 transition space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-slate-900 truncate">{st.short}</span>
                          <StatusBadge status={st.status} small />
                        </div>
                        <span className="text-[11px] text-slate-500 shrink-0">{st.powerMissing ? "未读到" : fmtPower(st.powerKw)}</span>
                      </div>
                      <div className="text-[11px] text-slate-600">{diag.summary}</div>
                      <div className="text-[11px] text-slate-400">
                        逆变器 {st.totalDevices} 台（离线 {st.offlineDevices} / 待机 {st.inverters.filter((d) => d.status === "standby").length}）
                      </div>
                    </button>
                  );
                })}
                {!offlineAndStandbyStations.length && (
                  <div className="p-10 text-center text-xs text-slate-400">当前无整站离线或待机电站</div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* 联动弹窗 1：实时功率曲线 */}
      <PowerAnalysisModal
        open={powerModalOpen}
        onClose={() => setPowerModalOpen(false)}
        stations={snapshot.stations}
        telemetry={telemetryHistory}
        todayDate={snapshot.meta.date}
      />

      {/* 联动弹窗 2：年/月/日发电量柱状图 */}
      <EnergyAnalysisModal
        open={energyModalOpen}
        onClose={() => setEnergyModalOpen(false)}
        stations={snapshot.stations}
        telemetry={telemetryHistory}
        onSaveManualMonthly={onSaveManualMonthly}
      />

      {/* 联动弹窗 3：点击「异常与离线」查看对应异常电站与逆变器 */}
      {abnormalModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          onClick={() => setAbnormalModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">异常与离线明细定位</h3>
                  <p className="text-xs text-slate-500">
                    共 {abnormalStations.length} 座异常/离线电站 · {abnormalInverters.length} 台异常/离线逆变器
                  </p>
                </div>
              </div>
              <button
                onClick={() => setAbnormalModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-5">
              {/* 异常/离线电站 */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800">异常与离线电站（{abnormalStations.length} 座）</h4>
                {abnormalStations.map((st) => {
                  const diag = diagnoseDeviceOrStation(st.status, st.alarms[0]?.msg || "", {
                    alarmCount: st.alarmCount,
                    offlineDevices: st.offlineDevices,
                  });
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setAbnormalModalOpen(false);
                        onSelectStation(st);
                      }}
                      className="w-full text-left bg-slate-50 hover:bg-teal-50/40 border border-slate-200 rounded-xl p-3 transition space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{st.short}</span>
                          <StatusBadge status={st.status} small />
                        </div>
                        <span className="text-xs text-teal-700 font-medium">查看电站详情 →</span>
                      </div>
                      <div className="text-xs text-rose-700 font-medium">{diag.title}</div>
                      <div className="text-[11px] text-slate-600">{diag.summary}</div>
                      <div className="text-[11px] text-slate-500">
                        建议：{diag.solutions[0]}
                      </div>
                    </button>
                  );
                })}
                {!abnormalStations.length && (
                  <div className="text-xs text-slate-400 bg-slate-50 rounded-xl p-4 text-center">当前无异常或离线电站</div>
                )}
              </div>

              {/* 异常/离线逆变器 */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800">异常与离线逆变器（{abnormalInverters.length} 台）</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {abnormalInverters.map((inv) => {
                    const diag = diagnoseDeviceOrStation(inv.status, inv.runStatus, {
                      powerKw: inv.powerKw,
                      tempC: inv.tempC,
                      alarmCount: inv.alarmCount,
                    });
                    return (
                      <button
                        key={inv.id}
                        type="button"
                        onClick={() => {
                          setAbnormalModalOpen(false);
                          onSelectInverter(inv);
                        }}
                        className="text-left bg-slate-50 hover:bg-teal-50/40 border border-slate-200 rounded-xl p-3 transition space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">{inv.name}</span>
                          <StatusBadge status={inv.status} small />
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {inv.stationShort} · {inv.platformShort} · 功率 {inv.powerMissing ? "未读到" : fmtPower(inv.powerKw)}
                        </div>
                        <div className="text-[11px] text-rose-700 truncate">{diag.title}</div>
                      </button>
                    );
                  })}
                </div>
                {!abnormalInverters.length && (
                  <div className="text-xs text-slate-400 bg-slate-50 rounded-xl p-4 text-center">
                    当前暂无具体逆变器级别的告警或离线记录
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
