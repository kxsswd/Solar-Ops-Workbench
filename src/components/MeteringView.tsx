import React, { useMemo, useState } from "react";
import { Calendar, Clock, Gauge, Globe, History, Info, KeyRound, RotateCcw } from "lucide-react";
import { RuntimePlatform, WeMeteringHistoryEntry, WeMeteringStation } from "../types/solar";

interface Props {
  weMetering: Record<string, WeMeteringStation>;
  weMeteringHistory?: WeMeteringHistoryEntry[];
  lastRefreshAt?: string | null;
  runtimePlatform?: RuntimePlatform;
  onOpenWeCaptcha?: () => void;
  onOpenWeAndroid?: () => void;
}

const LABELS = ["总", "尖", "峰", "平", "谷"];

function fmtMeterVal(v: number | string): string {
  if (v === "—" || v === "" || v == null) return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function secondsFromMidnight(localTime: string): number {
  const parts = String(localTime || "").split(":").map((x) => Number(x) || 0);
  return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
}

function formatIsoLocal(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const MeteringView: React.FC<Props> = ({
  weMetering,
  weMeteringHistory = [],
  lastRefreshAt,
  runtimePlatform = "windows",
  onOpenWeCaptcha,
  onOpenWeAndroid,
}) => {
  // 按时间倒序排列的全部历史快照
  const historyList = useMemo(
    () => [...weMeteringHistory].sort((a, b) => (b.ts || 0) - (a.ts || 0)),
    [weMeteringHistory]
  );

  // 所有已留存快照的日期列表（倒序）
  const availableDates = useMemo(
    () => Array.from(new Set(historyList.map((h) => h.localDate).filter(Boolean))).sort().reverse(),
    [historyList]
  );

  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedEntryId, setSelectedEntryId] = useState<string>("LATEST");
  const [midnightNotice, setMidnightNotice] = useState<{ type: "exact" | "nearest" | "empty"; text: string } | null>(
    null
  );

  const effectiveDate = selectedDate || availableDates[0] || "";

  // 当选定日期后，筛选该日的所有采集时间点（按时间升序，便于从 00:00 往后翻看）
  const dayEntries = useMemo(() => {
    if (!effectiveDate) return [];
    return historyList
      .filter((h) => h.localDate === effectiveDate)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0));
  }, [historyList, effectiveDate]);

  // 决定当前页面展示哪一份底码数据
  const activeEntry: WeMeteringHistoryEntry | null = useMemo(() => {
    if (selectedEntryId === "LATEST") return historyList[0] || null;
    return historyList.find((h) => h.id === selectedEntryId) || dayEntries[0] || historyList[0] || null;
  }, [selectedEntryId, historyList, dayEntries]);

  const activeStations: Record<string, WeMeteringStation> = activeEntry ? activeEntry.stations : weMetering;
  const activeTimestampLabel = activeEntry ? activeEntry.localDateTime : formatIsoLocal(lastRefreshAt);
  const isViewingHistory = Boolean(activeEntry && historyList[0] && activeEntry.id !== historyList[0].id);

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate);
    setMidnightNotice(null);
    if (!nextDate) {
      setSelectedEntryId("LATEST");
      return;
    }
    const list = historyList.filter((h) => h.localDate === nextDate).sort((a, b) => (a.ts || 0) - (b.ts || 0));
    if (list.length > 0) {
      // 选定某日时优先展示该日最早一条（最接近 0 点）
      setSelectedEntryId(list[0].id);
    } else {
      setSelectedEntryId("NONE_FOR_DATE");
    }
  };

  const handleJumpMidnight = () => {
    const targetDate = effectiveDate;
    if (!targetDate) {
      setMidnightNotice({ type: "empty", text: "暂无任何历史采集记录，请先完成至少一次 WE 底码采集。" });
      return;
    }
    const list = historyList.filter((h) => h.localDate === targetDate).sort((a, b) => (a.ts || 0) - (b.ts || 0));
    if (!list.length) {
      setSelectedEntryId("NONE_FOR_DATE");
      setMidnightNotice({
        type: "empty",
        text: `${targetDate} 当日暂无采集记录（请确保电脑或云端采集引擎在该日运行，或切换其他已存档日期）。`,
      });
      return;
    }
    // 查找最接近 00:00:00 的记录
    let best = list[0];
    let bestDiff = secondsFromMidnight(best.localTime);
    for (const item of list) {
      const diff = secondsFromMidnight(item.localTime);
      if (diff < bestDiff) {
        best = item;
        bestDiff = diff;
      }
    }
    setSelectedDate(targetDate);
    setSelectedEntryId(best.id);
    if (bestDiff <= 359) {
      setMidnightNotice({
        type: "exact",
        text: `已命中 ${targetDate} 当日 0 点实采记录（采集时刻：${best.localTime}）。`,
      });
    } else {
      setMidnightNotice({
        type: "nearest",
        text: `${targetDate} 无 00:00 实采记录，已自动定位到当日最接近 0 点的真实采集时刻：${best.localTime}。`,
      });
    }
  };

  const handleResetLatest = () => {
    setSelectedDate("");
    setSelectedEntryId("LATEST");
    setMidnightNotice(null);
  };

  const isEmptyDateSelection = selectedEntryId === "NONE_FOR_DATE";
  const entries = isEmptyDateSelection ? [] : Object.entries(activeStations);
  const allMissing = entries.length > 0 && entries.every(([, st]) => st.missingCount >= st.points.length * 10);

  return (
    <div className="space-y-4">
      {/* 顶部操作与验证码引导条 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Gauge className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">固德威 WE 平台计量底码</h2>
            <span className="text-[11px] font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-teal-700" />
              采集时间：{activeTimestampLabel}
            </span>
            {isViewingHistory && (
              <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                历史回溯模式
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            底码为电表累计示数（正向=用电，反向=上网）。系统自动永久留存每次采集快照，支持按日期与具体时间点回翻历史底码及当日 0 点读数。
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {runtimePlatform === "windows" && onOpenWeCaptcha && (
            <button
              onClick={onOpenWeCaptcha}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition shadow-xs"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-300" />
              输入验证码采集 WE 底码
            </button>
          )}
          {runtimePlatform === "android" && onOpenWeAndroid && (
            <button
              onClick={onOpenWeAndroid}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition shadow-xs"
            >
              <Globe className="w-3.5 h-3.5" />
              内置浏览器直采 WE 底码
            </button>
          )}
        </div>
      </div>

      {/* 历史底码日期 / 时间点选择器 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-3.5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <History className="w-3.5 h-3.5 text-teal-700" />
              历史底码查询
              <span className="text-[11px] font-normal text-slate-400">（已留存 {historyList.length} 次采集）</span>
            </span>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <input
                type="date"
                value={effectiveDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="bg-transparent text-xs font-medium text-slate-800 outline-none"
              />
            </label>

            <button
              type="button"
              onClick={handleJumpMidnight}
              className="px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-semibold inline-flex items-center gap-1 transition"
            >
              <Clock className="w-3.5 h-3.5" />
              定位当日 0 点
            </button>

            {dayEntries.length > 0 && (
              <select
                value={selectedEntryId === "LATEST" ? activeEntry?.id || "" : selectedEntryId}
                onChange={(e) => {
                  setSelectedEntryId(e.target.value);
                  setMidnightNotice(null);
                }}
                className="px-2.5 py-1.5 text-xs rounded-xl border border-slate-300 bg-white text-slate-800 font-mono"
              >
                {dayEntries.map((item) => {
                  const isMidnight = secondsFromMidnight(item.localTime) <= 359;
                  return (
                    <option key={item.id} value={item.id}>
                      {item.localTime}
                      {isMidnight ? "（0点实采）" : ""}
                    </option>
                  );
                })}
              </select>
            )}
          </div>

          {(isViewingHistory || selectedDate) && (
            <button
              type="button"
              onClick={handleResetLatest}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              返回最新底码
            </button>
          )}
        </div>

        {/* 快速日期标签（展示最近 7 个有数据的日期） */}
        {availableDates.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-slate-400">已存档日期：</span>
            {availableDates.slice(0, 7).map((d) => {
              const count = historyList.filter((h) => h.localDate === d).length;
              const isSelected = effectiveDate === d && selectedEntryId !== "LATEST";
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleDateChange(d)}
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-mono transition border ${
                    isSelected
                      ? "bg-teal-700 text-white border-teal-700"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {d} ({count})
                </button>
              );
            })}
          </div>
        )}

        {midnightNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs flex items-center gap-2 border ${
              midnightNotice.type === "exact"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : midnightNotice.type === "nearest"
                ? "bg-amber-50 border-amber-200 text-amber-900"
                : "bg-slate-50 border-slate-200 text-slate-600"
            }`}
          >
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>{midnightNotice.text}</span>
          </div>
        )}
      </div>

      {allMissing && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            当前 WE 平台登录态已失效，导致各计量点暂无具体数值。请先确认左下角「账号与设置」中已填写<strong>固德威 WE 计量平台</strong>账号密码，再点击上方「输入验证码采集 WE 底码」即可获取完整示数。
          </div>
        </div>
      )}

      {!entries.length ? (
        <div className="bg-white border border-slate-200/80 rounded-2xl p-10 text-center text-sm text-slate-400">
          {isEmptyDateSelection
            ? `${effectiveDate} 当日暂无 WE 计量底码采集记录，请选择其他已存档日期或点击「返回最新底码」。`
            : "暂无 WE 计量底码快照，请配置固德威 WE 平台凭据并点击上方按钮采集。"}
        </div>
      ) : (
        entries.map(([key, station]) => (
          <div key={key} className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-teal-700" />
                <h3 className="text-sm font-semibold text-slate-900">{station.name}</h3>
              </div>
              {station.missingCount > 0 ? (
                <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                  {station.missingCount} 项未提供
                </span>
              ) : (
                <span className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  底码完整
                </span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-4 font-medium">计量点</th>
                    <th className="py-2.5 px-3 font-medium">方向</th>
                    {LABELS.map((l) => (
                      <th key={l} className="py-2.5 px-3 font-medium text-right">{l} (kWh)</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {station.points.map((pt, idx) => (
                    <React.Fragment key={`${pt.name}-${idx}`}>
                      <tr>
                        <td rowSpan={2} className="py-2.5 px-4 align-top">
                          <div className="font-semibold text-slate-900">{pt.name}</div>
                          <div className="text-[11px] text-slate-400">{pt.sub}</div>
                        </td>
                        <td className="py-2 px-3 text-teal-700 font-medium">正向(上行)</td>
                        {pt.up.map((v, i) => (
                          <td
                            key={i}
                            className={`py-2 px-3 text-right font-mono ${
                              v === "—" || v == null ? "text-slate-300" : "text-slate-900 font-semibold"
                            }`}
                          >
                            {fmtMeterVal(v)}
                          </td>
                        ))}
                      </tr>
                      <tr className="bg-slate-50/40">
                        <td className="py-2 px-3 text-sky-700 font-medium">反向(下行)</td>
                        {pt.down.map((v, i) => (
                          <td
                            key={i}
                            className={`py-2 px-3 text-right font-mono ${
                              v === "—" || v == null ? "text-slate-300" : "text-slate-800 font-medium"
                            }`}
                          >
                            {fmtMeterVal(v)}
                          </td>
                        ))}
                      </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
