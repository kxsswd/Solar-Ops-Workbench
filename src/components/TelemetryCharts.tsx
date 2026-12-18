import React, { useMemo, useState } from "react";
import { BarChart3, Plus, TrendingUp, X } from "lucide-react";
import {
  InverterDevice,
  StationRow,
  TelemetryHistoryStore,
} from "../types/solar";
import { fmtEnergy, fmtPower } from "./StatusBadge";

export interface ChartPoint {
  label: string;
  fullLabel: string;
  value: number;
}

/**
 * 轻量级纯 sRGB SVG 功率曲线图（不依赖第三方图表库，完美兼容旧版 Windows WebView2）
 */
export const PowerCurveChart: React.FC<{
  points: ChartPoint[];
  height?: number;
  accentColor?: string;
  emptyHint?: string;
}> = ({ points, height = 200, accentColor = "#0f766e", emptyHint }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!points.length) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
        {emptyHint || "暂无功率采样点，点击「一键本地直采」或开启定时采集后将自动绘制功率曲线。"}
      </div>
    );
  }

  const W = 640;
  const H = height;
  const padL = 56;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = Math.max(1, ...points.map((p) => p.value)) * 1.15;
  const xOf = (i: number) =>
    points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
  const yOf = (v: number) => padT + plotH - (Math.max(0, v) / maxVal) * plotH;

  const linePath = points
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(pt.value).toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 1
      ? `${linePath} L ${xOf(points.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xOf(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => ({
    y: padT + plotH - r * plotH,
    v: maxVal * r,
  }));

  const labelStep = Math.max(1, Math.ceil(points.length / 6));
  const active = hoverIdx != null && points[hoverIdx] ? points[hoverIdx] : points[points.length - 1];
  const peak = points.reduce((a, b) => (b.value > a.value ? b : a), points[0]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
        <div className="flex items-center gap-3">
          <span className="text-slate-500">
            {hoverIdx != null ? "悬停点" : "最新采样"}：
            <strong className="text-slate-900">{active.fullLabel}</strong>
          </span>
          <span className="font-bold text-teal-700">{fmtPower(active.value)}</span>
        </div>
        <div className="text-slate-500">
          峰值：<strong className="text-slate-800">{fmtPower(peak.value)}</strong>（{peak.label}）· 共 {points.length} 个采样点
        </div>
      </div>

      <div className="w-full overflow-x-auto bg-slate-50 border border-slate-200 rounded-xl p-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto min-w-[320px] select-none">
          <defs>
            <linearGradient id="powerAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accentColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={accentColor} stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {yTicks.map((tk, idx) => (
            <g key={idx}>
              <line
                x1={padL}
                y1={tk.y}
                x2={W - padR}
                y2={tk.y}
                stroke="#cbd5e1"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x={padL - 8}
                y={tk.y + 4}
                textAnchor="end"
                fontSize="10"
                fill="#475569"
              >
                {tk.v >= 1000 ? `${(tk.v / 1000).toFixed(1)}MW` : `${tk.v.toFixed(0)}kW`}
              </text>
            </g>
          ))}

          {areaPath && <path d={areaPath} fill="url(#powerAreaGrad)" />}
          {points.length > 1 && (
            <path d={linePath} fill="none" stroke={accentColor} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          )}

          {points.map((pt, i) => {
            const cx = xOf(i);
            const cy = yOf(pt.value);
            const isHover = hoverIdx === i;
            return (
              <g
                key={`${pt.fullLabel}-${i}`}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                style={{ cursor: "pointer" }}
              >
                <circle cx={cx} cy={cy} r={isHover ? 5.5 : points.length <= 24 ? 3.5 : 2.2} fill={accentColor} stroke="#ffffff" strokeWidth="1.5" />
                <rect x={cx - 10} y={padT} width={20} height={plotH} fill="transparent" />
                {(i % labelStep === 0 || i === points.length - 1) && (
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize="10" fill="#475569">
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

/**
 * 轻量级纯 sRGB SVG 发电量柱状图（支持每日 / 每月 / 每年）
 */
export const EnergyBarChart: React.FC<{
  bars: ChartPoint[];
  height?: number;
  barColor?: string;
  emptyHint?: string;
}> = ({ bars, height = 220, barColor = "#0284c7", emptyHint }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!bars.length) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
        {emptyHint || "暂无发电量统计数据。"}
      </div>
    );
  }

  const W = 640;
  const H = height;
  const padL = 62;
  const padR = 16;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = Math.max(1, ...bars.map((b) => b.value)) * 1.18;
  const slotW = plotW / bars.length;
  const barW = Math.min(44, Math.max(12, slotW * 0.58));

  const totalKwh = bars.reduce((s, b) => s + b.value, 0);
  const active = hoverIdx != null && bars[hoverIdx] ? bars[hoverIdx] : bars[bars.length - 1];

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => ({
    y: padT + plotH - r * plotH,
    v: maxVal * r,
  }));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
        <div className="flex items-center gap-3">
          <span className="text-slate-500">
            当前项：<strong className="text-slate-900">{active.fullLabel}</strong>
          </span>
          <span className="font-bold text-sky-700">{fmtEnergy(active.value)}</span>
        </div>
        <div className="text-slate-500">
          区间合计：<strong className="text-slate-900">{fmtEnergy(totalKwh)}</strong>（{bars.length} 项）
        </div>
      </div>

      <div className="w-full overflow-x-auto bg-slate-50 border border-slate-200 rounded-xl p-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto min-w-[340px] select-none">
          {yTicks.map((tk, idx) => (
            <g key={idx}>
              <line
                x1={padL}
                y1={tk.y}
                x2={W - padR}
                y2={tk.y}
                stroke="#cbd5e1"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text x={padL - 8} y={tk.y + 4} textAnchor="end" fontSize="10" fill="#475569">
                {tk.v >= 1000 ? `${(tk.v / 1000).toFixed(1)}MWh` : `${tk.v.toFixed(0)}kWh`}
              </text>
            </g>
          ))}

          {bars.map((b, i) => {
            const h = Math.max(2, (Math.max(0, b.value) / maxVal) * plotH);
            const x = padL + i * slotW + (slotW - barW) / 2;
            const y = padT + plotH - h;
            const isHover = hoverIdx === i;
            return (
              <g
                key={`${b.fullLabel}-${i}`}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                style={{ cursor: "pointer" }}
              >
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx="4"
                  fill={isHover ? "#0f766e" : barColor}
                  opacity={isHover ? 1 : 0.88}
                />
                {bars.length <= 14 && (
                  <text x={x + barW / 2} y={y - 5} textAnchor="middle" fontSize="9.5" fill="#1e293b" fontWeight="600">
                    {b.value >= 1000 ? `${(b.value / 1000).toFixed(1)}M` : `${b.value.toFixed(0)}`}
                  </text>
                )}
                <text x={x + barW / 2} y={H - 10} textAnchor="middle" fontSize="10" fill="#475569">
                  {b.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

// ============================================================================
// 弹窗 1：功率曲线分析（点击「当前实时功率」KPI 卡片触发）
// 支持：总功率曲线 / 单电站功率曲线 / 单逆变器功率曲线
// ============================================================================
export const PowerAnalysisModal: React.FC<{
  open: boolean;
  onClose: () => void;
  stations: StationRow[];
  telemetry: TelemetryHistoryStore;
  todayDate: string;
}> = ({ open, onClose, stations, telemetry, todayDate }) => {
  const monitored = useMemo(() => stations.filter((s) => s.status !== "unmonitored"), [stations]);
  const [scope, setScope] = useState<"total" | "station" | "inverter">("total");
  const [range, setRange] = useState<"today" | "7d" | "all">("today");
  const [stationId, setStationId] = useState<string>(monitored[0]?.id || "");
  const [inverterId, setInverterId] = useState<string>("");

  const activeStation = useMemo(
    () => monitored.find((s) => s.id === stationId) || monitored[0] || null,
    [monitored, stationId]
  );

  const activeInverter: InverterDevice | null = useMemo(() => {
    if (!activeStation) return null;
    return activeStation.inverters.find((d) => d.id === inverterId) || activeStation.inverters[0] || null;
  }, [activeStation, inverterId]);

  const points = useMemo<ChartPoint[]>(() => {
    const cutoff7d = Date.now() - 7 * 86400 * 1000;
    const filtered = (telemetry.samples || []).filter((pt) => {
      if (range === "today") return pt.t.startsWith(todayDate);
      if (range === "7d") return pt.ts >= cutoff7d;
      return true;
    });
    // 如果今日暂无点但总样本有数据，自动回退展示全部采样点
    const source = filtered.length ? filtered : telemetry.samples || [];

    if (!source.length && monitored.length > 0) {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const full = `${todayDate} ${hm}`;
      let liveVal = monitored.reduce((acc, s) => acc + (Number(s.powerKw) || 0), 0);
      if (scope === "station" && activeStation) liveVal = Number(activeStation.powerKw) || 0;
      else if (scope === "inverter" && activeInverter) liveVal = Number(activeInverter.powerKw) || 0;
      return [{ label: hm, fullLabel: `${full}（当前实采）`, value: Number(liveVal.toFixed(2)) }];
    }

    return source.map((pt) => {
      let val = pt.totalKw;
      if (scope === "station" && activeStation) {
        const platName = activeStation.platforms?.[0]?.platName || "";
        val =
          pt.stations?.[activeStation.id] ??
          pt.stations?.[activeStation.short] ??
          pt.stations?.[activeStation.full] ??
          (platName ? pt.stations?.[platName] : undefined) ??
          0;
      } else if (scope === "inverter" && activeInverter) {
        val = pt.inverters?.[activeInverter.id] ?? Number(activeInverter.powerKw) ?? 0;
      }
      return {
        label: range === "today" ? pt.t.slice(11, 16) : pt.t.slice(5, 16),
        fullLabel: pt.t,
        value: Number(val) || 0,
      };
    });
  }, [telemetry.samples, range, todayDate, scope, activeStation, activeInverter, monitored]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" onClick={onClose}>
      <div
        className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-teal-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">实时功率曲线分析</h3>
              <p className="text-xs text-slate-500">支持全站汇总功率、单个电站功率及逐台逆变器功率曲线联动查看</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {[
                { k: "total", label: "总功率曲线" },
                { k: "station", label: "单电站曲线" },
                { k: "inverter", label: "单逆变器曲线" },
              ].map((t) => (
                <button
                  key={t.k}
                  onClick={() => setScope(t.k as typeof scope)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    scope === t.k ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {[
                { k: "today", label: "今日" },
                { k: "7d", label: "近 7 天" },
                { k: "all", label: "全部记录" },
              ].map((r) => (
                <button
                  key={r.k}
                  onClick={() => setRange(r.k as typeof range)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                    range === r.k ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {(scope === "station" || scope === "inverter") && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={activeStation?.id || ""}
                onChange={(e) => {
                  setStationId(e.target.value);
                  setInverterId("");
                }}
                className="px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
              >
                {monitored.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.short}（当前 {fmtPower(s.powerKw)}）
                  </option>
                ))}
              </select>

              {scope === "inverter" && (
                <select
                  value={activeInverter?.id || ""}
                  onChange={(e) => setInverterId(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                >
                  {(activeStation?.inverters || []).map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.name}（当前 {fmtPower(inv.powerKw)} · {inv.status}）
                    </option>
                  ))}
                  {(!activeStation || activeStation.inverters.length === 0) && (
                    <option value="">该电站暂无逆变器明细</option>
                  )}
                </select>
              )}
            </div>
          )}

          <PowerCurveChart
            points={points}
            height={230}
            accentColor={scope === "total" ? "#0f766e" : scope === "station" ? "#0284c7" : "#d97706"}
          />

          <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-3">
            提示：每次点击「一键本地直采」或启用设置中的「后台自动定时巡检（如每 15 分钟）」后，系统都会自动沉淀真实功率采样点，连续采集后即可呈现完整的日内出力曲线。
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 弹窗 2：年 / 月 / 日发电量柱状图（点击「今日总发电量」KPI 卡片触发）
// ============================================================================
export const EnergyAnalysisModal: React.FC<{
  open: boolean;
  onClose: () => void;
  stations: StationRow[];
  telemetry: TelemetryHistoryStore;
  onSaveManualMonthly: (monthKey: string, kwh: number, stationId?: string) => void;
}> = ({ open, onClose, stations, telemetry, onSaveManualMonthly }) => {
  const monitored = useMemo(() => stations.filter((s) => s.status !== "unmonitored"), [stations]);
  const [granularity, setGranularity] = useState<"daily" | "monthly" | "yearly">("daily");
  const [stationFilter, setStationFilter] = useState<string>("ALL");
  const [showBackfill, setShowBackfill] = useState(false);
  const [manualMonth, setManualMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const [manualKwh, setManualKwh] = useState("");

  const bars = useMemo<ChartPoint[]>(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const localToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    // 合并历史日发电量与当前实时快照当日发电量（确保首次采集或单日数据也能立刻渲染真实柱状图）
    const daily: Record<string, { totalKwh: number; stations: Record<string, number> }> = {
      ...(telemetry.dailyEnergy || {}),
    };
    if (monitored.length > 0) {
      const prevToday = daily[localToday] || { totalKwh: 0, stations: {} };
      const mergedStations = { ...(prevToday.stations || {}) };
      let liveSum = 0;
      for (const s of monitored) {
        const val = Number(s.todayKwh) || 0;
        liveSum += val;
        mergedStations[s.id] = Math.max(Number(mergedStations[s.id]) || 0, val);
      }
      daily[localToday] = {
        totalKwh: Math.max(Number(prevToday.totalKwh) || 0, Number(liveSum.toFixed(2))),
        stations: mergedStations,
      };
    }

    const manual = telemetry.manualMonthlyEnergy || {};

    const getDayVal = (dayKey: string) => {
      const rec = daily[dayKey];
      if (!rec) return 0;
      if (stationFilter === "ALL") return Number(rec.totalKwh) || 0;
      const st = monitored.find((s) => s.id === stationFilter);
      const platName = st?.platforms?.[0]?.platName || "";
      return (
        Number(
          rec.stations?.[stationFilter] ??
            (st ? rec.stations?.[st.short] : undefined) ??
            (st ? rec.stations?.[st.full] : undefined) ??
            (platName ? rec.stations?.[platName] : undefined) ??
            0
        ) || 0
      );
    };

    if (granularity === "daily") {
      const keys = Object.keys(daily).sort().slice(-30);
      return keys.map((k) => ({
        label: k.slice(5),
        fullLabel: k,
        value: Number(getDayVal(k).toFixed(1)),
      }));
    }

    // 聚合月度数据（每日累加 + 手动补录月度值取较大者）
    const monthMap = new Map<string, number>();
    for (const dayKey of Object.keys(daily)) {
      const mKey = dayKey.slice(0, 7);
      monthMap.set(mKey, (monthMap.get(mKey) || 0) + getDayVal(dayKey));
    }
    for (const [mKey, rec] of Object.entries(manual)) {
      const mVal =
        stationFilter === "ALL"
          ? Number(rec.totalKwh) || 0
          : Number(rec.stations?.[stationFilter] || 0);
      if (mVal > 0) {
        monthMap.set(mKey, Math.max(monthMap.get(mKey) || 0, mVal));
      }
    }

    if (granularity === "monthly") {
      return Array.from(monthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-12)
        .map(([m, v]) => ({
          label: m.slice(2),
          fullLabel: `${m} 月`,
          value: Number(v.toFixed(1)),
        }));
    }

    // 年度汇总
    const yearMap = new Map<string, number>();
    for (const [m, v] of monthMap.entries()) {
      const y = m.slice(0, 4);
      yearMap.set(y, (yearMap.get(y) || 0) + v);
    }
    return Array.from(yearMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([y, v]) => ({
        label: `${y}年`,
        fullLabel: `${y} 年度总发电量`,
        value: Number(v.toFixed(1)),
      }));
  }, [telemetry, granularity, stationFilter, monitored]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" onClick={onClose}>
      <div
        className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-sky-600" />
            <div>
              <h3 className="text-base font-bold text-slate-900">发电量统计柱状图（日 / 月 / 年）</h3>
              <p className="text-xs text-slate-500">自动汇总每日实采发电量，并支持按月补录历史电表/结算电量</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {[
                { k: "daily", label: "每日发电量" },
                { k: "monthly", label: "每月发电量" },
                { k: "yearly", label: "每年发电量" },
              ].map((g) => (
                <button
                  key={g.k}
                  onClick={() => setGranularity(g.k as typeof granularity)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    granularity === g.k ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={stationFilter}
                onChange={(e) => setStationFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-xl border border-slate-300 bg-white"
              >
                <option value="ALL">全部已接入电站汇总</option>
                {monitored.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.short}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowBackfill((v) => !v)}
                className="px-2.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-medium inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                补录历史月份
              </button>
            </div>
          </div>

          {showBackfill && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-700">补录月份电量：</span>
              <input
                type="month"
                value={manualMonth}
                onChange={(e) => setManualMonth(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              />
              <input
                type="number"
                min="0"
                step="0.1"
                value={manualKwh}
                onChange={(e) => setManualKwh(e.target.value)}
                placeholder="输入该月电量 (kWh)"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white w-44"
              />
              <button
                type="button"
                onClick={() => {
                  const n = Number(manualKwh);
                  if (!manualMonth || !Number.isFinite(n) || n <= 0) return;
                  onSaveManualMonthly(manualMonth, n, stationFilter);
                  setManualKwh("");
                  setShowBackfill(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold"
              >
                保存至月/年统计
              </button>
            </div>
          )}

          <EnergyBarChart
            bars={bars}
            height={240}
            barColor={granularity === "daily" ? "#0284c7" : granularity === "monthly" ? "#0f766e" : "#d97706"}
          />
        </div>
      </div>
    </div>
  );
};
