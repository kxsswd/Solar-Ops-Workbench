import React, { useMemo, useState } from "react";
import { AlertTriangle, Cpu, RefreshCw, Sun, Zap, ChevronRight, Server } from "lucide-react";
import { InverterDevice, StationRow, StationStatus, WorkbenchSnapshot } from "../types/solar";
import { fmtEnergy, fmtPower, StatusBadge } from "./StatusBadge";

interface Props {
  snapshot: WorkbenchSnapshot;
  loading: boolean;
  canDirectRefresh: boolean;
  onPullLatest: () => void;
  onTriggerDirectRefresh: () => void;
  onSelectStation: (station: StationRow) => void;
  onSelectInverter: (inv: InverterDevice) => void;
}

export const OverviewView: React.FC<Props> = ({
  snapshot,
  loading,
  canDirectRefresh,
  onPullLatest,
  onTriggerDirectRefresh,
  onSelectStation,
  onSelectInverter,
}) => {
  const [filter, setFilter] = useState<"all" | "issue" | StationStatus>("all");

  const stats = useMemo(() => {
    const capMwp = snapshot.stations.reduce((a, s) => a + (Number(s.capMwp) || 0), 0);
    const powerKw = snapshot.stations.reduce((a, s) => a + (Number(s.powerKw) || 0), 0);
    const todayKwh = snapshot.stations.reduce((a, s) => a + (Number(s.todayKwh) || 0), 0);
    const offlineCount = snapshot.stations.filter((s) => s.status === "offline").length;
    const warningCount = snapshot.stations.filter((s) => s.status === "warning").length;
    const totalAlarms = snapshot.historyAlarms.length;
    return { capMwp, powerKw, todayKwh, offlineCount, warningCount, totalAlarms };
  }, [snapshot]);

  const filteredStations = useMemo(() => {
    return snapshot.stations.filter((s) => {
      if (filter === "all") return true;
      if (filter === "issue") return s.status === "offline" || s.status === "warning";
      return s.status === filter;
    });
  }, [snapshot.stations, filter]);

  const findInverterById = (invId?: string): InverterDevice | null => {
    if (!invId) return null;
    for (const s of snapshot.stations) {
      const hit = s.inverters.find((d) => d.id === invId);
      if (hit) return hit;
    }
    return null;
  };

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
          </div>
          {snapshot.meta.refreshMessage && (
            <p className="text-xs text-slate-500 mt-1.5 truncate">{snapshot.meta.refreshMessage}</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onPullLatest}
            disabled={loading}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            拉取最新快照
          </button>
          {canDirectRefresh && (
            <button
              onClick={onTriggerDirectRefresh}
              disabled={loading}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              触发实时采集
            </button>
          )}
        </div>
      </div>

      {/* KPI 总览 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>总装机容量</span>
            <Sun className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5">{stats.capMwp.toFixed(2)} MWp</div>
          <div className="text-[11px] text-slate-400 mt-1">共 {snapshot.stations.length} 座电站</div>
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
        <h2 className="text-sm font-semibold text-slate-800 mb-2.5">监控平台接入总览</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
          {snapshot.platforms.map((p) => (
            <div key={p.id} className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-xs">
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
                  {p.mode === "live" ? "实时" : p.mode === "cache" ? "缓存" : "待配置"}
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
          ))}
        </div>
      </div>

      {/* 主体两栏：电站实时列表 + 告警明细 */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-800">电站运行列表（按离线/告警优先）</h2>
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { key: "all", label: "全部" },
                { key: "issue", label: "离线/告警" },
                { key: "standby", label: "待机" },
                { key: "normal", label: "正常" },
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
            {filteredStations.map((st) => (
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
                    {st.offlineDevices > 0 && (
                      <span className="text-[11px] text-rose-600 font-medium">{st.offlineDevices} 台离线</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
                    <span>{st.capMwp.toFixed(2)} MWp</span>
                    <span>功率 {fmtPower(st.powerKw)}</span>
                    <span>日发 {fmtEnergy(st.todayKwh)}</span>
                    {st.platforms.map((pf) => (
                      <span
                        key={`${st.id}-${pf.id}-${pf.platName}`}
                        className="px-1.5 py-0.5 rounded text-[10px] text-white"
                        style={{ backgroundColor: pf.color }}
                      >
                        {pf.short}
                      </span>
                    ))}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            ))}
            {!filteredStations.length && (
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
          <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto">
            {snapshot.historyAlarms.map((a) => {
              const inv = findInverterById(a.inverterId);
              return (
                <div key={a.id} className="p-3.5 hover:bg-slate-50/70 transition">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{a.short || a.sid}</span>
                    <span className="text-[11px] text-slate-400">{a.time}</span>
                  </div>
                  <p className="text-xs text-rose-700 mt-1">{a.msg}</p>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                    <span>设备：{a.device || "未标注"}</span>
                    {inv && (
                      <button
                        onClick={() => onSelectInverter(inv)}
                        className="text-teal-700 hover:underline font-medium"
                      >
                        定位逆变器 →
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {!snapshot.historyAlarms.length && (
              <div className="p-8 text-center text-xs text-slate-400">当前无活动告警</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
