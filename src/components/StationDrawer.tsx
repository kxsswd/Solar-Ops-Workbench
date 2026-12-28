import { stationPoints } from "../utils/telemetry";
import React, { useMemo, useState } from "react";
import { AlertTriangle, Cpu, ExternalLink, FileText, FolderOpen, Info, Search, TrendingUp, X } from "lucide-react";
import { DocMeta, InverterDevice, LocalDocFile, StationRow, TelemetryHistoryStore } from "../types/solar";
import { diagnoseDeviceOrStation } from "../utils/faultDiagnosis";
import { filterAndSortDocsFuzzy } from "../utils/fuzzySearch";
import { fmtEnergy, fmtFileSize, fmtPower, StatusBadge } from "./StatusBadge";
import { ChartPoint, PowerCurveChart } from "./TelemetryCharts";

interface Props {
  station: StationRow | null;
  docsMeta: DocMeta[];
  supportsLocalDocs: boolean;
  localFiles: LocalDocFile[];
  telemetryHistory: TelemetryHistoryStore;
  onClose: () => void;
  onSelectInverter: (inv: InverterDevice) => void;
  onOpenFile: (absPath: string) => void;
  onRevealFile: (absPath: string) => void;
}

export const StationDrawer: React.FC<Props> = ({
  station,
  docsMeta,
  supportsLocalDocs,
  localFiles,
  telemetryHistory,
  onClose,
  onSelectInverter,
  onOpenFile,
  onRevealFile,
}) => {
  const [tab, setTab] = useState<"basic" | "inverters" | "alarms" | "files">("basic");
  const [invFilter, setInvFilter] = useState<"all" | "normal" | "standby" | "warning" | "offline">("all");
  const [fileQuery, setFileQuery] = useState("");

  const docMetaMap = useMemo(() => new Map(docsMeta.map((d) => [d.code, d])), [docsMeta]);
  const stationMap = useMemo(() => (station ? new Map([[station.id, station]]) : new Map()), [station]);

  const stationFiles = useMemo(() => {
    if (!station) return [];
    const base = localFiles.filter((f) => f.sid === station.id);
    return filterAndSortDocsFuzzy(base, fileQuery, stationMap, docMetaMap);
  }, [station, localFiles, fileQuery, stationMap, docMetaMap]);

  const stationPowerPoints = useMemo<ChartPoint[]>(() => {
    if (!station) return [];
    return stationPoints(station, telemetryHistory.samples || [], "all", "");
  }, [station, telemetryHistory.samples]);

  if (!station) return null;

  const infoRows: Array<[string, string]> = [
    ["电站编码", station.id],
    ["电站全称", station.full || "—"],
    ["项目公司", station.projectCompany || "—"],
    ["业主/用电方", station.owner || "—"],
    ["装机容量", `${station.capMwp.toFixed(3)} MWp`],
    ["所在地区", [station.prov, station.city, station.district].filter(Boolean).join(" ") || "—"],
    ["详细地址", station.address || "—"],
    ["并网日期", station.grid || "—"],
    ["并网电压", station.volt || "—"],
    ["消纳方式", station.mode || "—"],
    ["屋面类型", station.roof || "—"],
    ["组件配置", station.modules || "—"],
    ["逆变器配置", station.invertersText || "—"],
    ["变压器规格", station.transformer || "—"],
    ["电缆型号", station.cable || "—"],
    ["运维负责人", [station.ops, station.phone].filter(Boolean).join(" / ") || "—"],
    ["监控平台", station.monitorText || "—"],
    ["备注", station.note || "—"],
  ];

  const onlineInverters = station.inverters.filter((d) => d.status === "normal").length;
  const standbyInverters = station.inverters.filter((d) => d.status === "standby").length;
  const warningInverters = station.inverters.filter((d) => d.status === "warning").length;
  const offlineInverters = station.inverters.filter((d) => d.status === "offline").length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-start justify-between gap-3 safe-top">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs text-slate-400">{station.id}</span>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">{station.short}</h2>
              <StatusBadge status={station.status} small />
            </div>
            <p className="text-xs text-slate-500 mt-1 truncate">{station.full}</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 shrink-0"
            aria-label="关闭"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 sm:px-5 pt-2 border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
          <button
            onClick={() => setTab("basic")}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition whitespace-nowrap inline-flex items-center gap-1.5 ${
              tab === "basic" ? "border-teal-700 text-teal-700" : "border-transparent text-slate-500"
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            基础资料与曲线
          </button>
          <button
            onClick={() => setTab("inverters")}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition whitespace-nowrap inline-flex items-center gap-1.5 ${
              tab === "inverters" ? "border-teal-700 text-teal-700" : "border-transparent text-slate-500"
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            逆变器 ({station.inverters.length})
          </button>
          <button
            onClick={() => setTab("alarms")}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition whitespace-nowrap inline-flex items-center gap-1.5 ${
              tab === "alarms" ? "border-teal-700 text-teal-700" : "border-transparent text-slate-500"
            }`}
          >
            <AlertTriangle className={`w-3.5 h-3.5 ${station.alarms.length > 0 ? "text-rose-500" : ""}`} />
            告警诊断 ({station.alarms.length})
          </button>
          {supportsLocalDocs && (
            <button
              onClick={() => setTab("files")}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === "files" ? "border-teal-700 text-teal-700" : "border-transparent text-slate-500"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              本地资料文件 ({stationFiles.length})
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 safe-bottom">
          {tab === "basic" && (
            <>
              {/* 单电站功率曲线 */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <TrendingUp className="w-3.5 h-3.5 text-teal-700" />
                  <span>{station.short} 实时功率曲线</span>
                </div>
                <PowerCurveChart points={stationPowerPoints} height={175} accentColor="#0f766e" />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {infoRows.map(([k, v]) => (
                  <div key={k} className="bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    <div className="text-slate-400 text-[11px]">{k}</div>
                    <div className="text-slate-800 font-medium mt-0.5 break-words">{v}</div>
                  </div>
                ))}
              </div>

              {station.equipment.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 mb-2">主要设备台账</h3>
                  <div className="space-y-1.5">
                    {station.equipment.map((eq, i) => (
                      <div key={i} className="text-xs bg-slate-50 border border-slate-100 rounded-xl p-2.5 flex justify-between gap-2">
                        <span className="font-medium text-slate-800">{eq.cat} · {eq.brand} {eq.model}</span>
                        <span className="text-slate-500 shrink-0">{eq.qty} {eq.unit}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {station.contracts.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 mb-2">关联合同信息</h3>
                  <div className="space-y-1.5">
                    {station.contracts.map((c, i) => (
                      <div key={i} className="text-xs bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                        <div className="font-medium text-slate-800">{c.type} · {c.name}</div>
                        <div className="text-slate-500 mt-0.5">
                          {c.partyA} / {c.partyB} {c.sign ? `· 签订 ${c.sign}` : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === "inverters" && (
            <div className="space-y-3">
              {station.deviceNotice && <p className="text-xs text-slate-600">{station.deviceNotice}</p>}
              {station.inverters.length > 0 && (
                <div className="grid grid-cols-4 gap-2 text-center">
                  <button
                    type="button"
                    onClick={() => setInvFilter((f) => (f === "normal" ? "all" : "normal"))}
                    className={`bg-emerald-50 border rounded-xl py-2 transition ${
                      invFilter === "normal" ? "border-emerald-600 ring-2 ring-emerald-500/30" : "border-emerald-200"
                    }`}
                  >
                    <div className="text-base font-bold text-emerald-700">{onlineInverters}</div>
                    <div className="text-[11px] text-emerald-700 font-medium">正常运行</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvFilter((f) => (f === "standby" ? "all" : "standby"))}
                    className={`bg-sky-50 border rounded-xl py-2 transition ${
                      invFilter === "standby" ? "border-sky-600 ring-2 ring-sky-500/30" : "border-sky-200"
                    }`}
                  >
                    <div className="text-base font-bold text-sky-700">{standbyInverters}</div>
                    <div className="text-[11px] text-sky-700 font-medium">待机</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvFilter((f) => (f === "warning" ? "all" : "warning"))}
                    className={`bg-amber-50 border rounded-xl py-2 transition ${
                      invFilter === "warning" ? "border-amber-600 ring-2 ring-amber-500/30" : "border-amber-200"
                    }`}
                  >
                    <div className="text-base font-bold text-amber-700">{warningInverters}</div>
                    <div className="text-[11px] text-amber-700 font-medium">告警</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvFilter((f) => (f === "offline" ? "all" : "offline"))}
                    className={`bg-rose-50 border rounded-xl py-2 transition ${
                      invFilter === "offline" ? "border-rose-600 ring-2 ring-rose-500/30" : "border-rose-200"
                    }`}
                  >
                    <div className="text-base font-bold text-rose-700">{offlineInverters}</div>
                    <div className="text-[11px] text-rose-700 font-medium">离线</div>
                  </button>
                </div>
              )}

              {station.inverters
                .filter((inv) => invFilter === "all" || inv.status === invFilter)
                .map((inv) => {
                  const diag = diagnoseDeviceOrStation(inv.status, inv.runStatus, {
                    powerKw: inv.powerKw,
                    tempC: inv.tempC,
                    alarmCount: inv.alarmCount,
                  });
                  return (
                    <button
                      key={inv.id}
                      onClick={() => onSelectInverter(inv)}
                      className="w-full text-left bg-slate-50 hover:bg-teal-50/40 border border-slate-200/80 rounded-xl p-3 transition space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">{inv.name}</span>
                        <StatusBadge status={inv.status} small />
                      </div>
                      <div className="text-xs text-slate-500 flex items-center justify-between flex-wrap gap-2">
                        <span>序列号 {inv.sn || "未提供"} · {inv.model}</span>
                        <span>{inv.cached ? "缓存 · " : ""}功率 {inv.powerMissing ? "未读到" : fmtPower(inv.powerKw)} · 日发 {inv.energyMissing ? "未读到" : fmtEnergy(inv.todayKwh)}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 flex items-center justify-between gap-2">
                        <span className="truncate">{diag.title}：{diag.summary}</span>
                        <span className="text-teal-700 font-medium shrink-0">曲线与排查 →</span>
                      </div>
                    </button>
                  );
                })}
              {!station.inverters.length && (
                <div className="py-10 px-4 text-center text-xs text-slate-500 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1.5">
                  <div className="font-semibold text-slate-700">当前快照暂无逐台逆变器明细</div>
                  <p className="text-slate-400">
                    请点击主界面对应平台的「输入验证码采集」或「一键本地直采」重新拉取最新逆变器列表。
                  </p>
                </div>
              )}
            </div>
          )}

          {tab === "alarms" && (
            <div className="space-y-3">
              {station.alarms.map((a) => {
                const hitInv = a.inverterId ? station.inverters.find((d) => d.id === a.inverterId) : undefined;
                const diag = diagnoseDeviceOrStation(a.level === "offline" ? "offline" : "warning", a.msg);
                return (
                  <div key={a.id} className="bg-rose-50/50 border border-rose-200/80 rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-rose-800">{diag.title}</span>
                      <span className="text-[11px] text-slate-500 shrink-0">{a.time}</span>
                    </div>
                    <div className="text-xs text-slate-800">{a.msg}</div>
                    <div className="text-[11px] text-slate-600">{diag.summary}</div>
                    <div className="bg-white border border-rose-200 rounded-lg p-2.5 text-[11px] space-y-1.5">
                      <div>
                        <span className="font-semibold text-amber-800">可能原由：</span>
                        <ul className="list-disc pl-4 text-slate-700 mt-0.5 space-y-0.5">
                          {diag.causes.map((c, i) => <li key={i}>{c}</li>)}
                        </ul>
                      </div>
                      <div>
                        <span className="font-semibold text-teal-800">建议排查与解决方案：</span>
                        <ul className="list-disc pl-4 text-slate-700 mt-0.5 space-y-0.5">
                          {diag.solutions.map((s, i) => <li key={i}>{s}</li>)}
                        </ul>
                      </div>
                    </div>
                    <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
                      <span>设备：{a.device || "电站级告警"} · 状态：{a.state}</span>
                      {hitInv && (
                        <button
                          onClick={() => onSelectInverter(hitInv)}
                          className="text-teal-700 hover:underline font-medium shrink-0"
                        >
                          查看逆变器 →
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {!station.alarms.length && (station.status === "warning" || station.status === "offline") && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-800 space-y-1">
                  <div className="font-semibold">
                    {station.status === "offline" ? "电站处于离线/通讯中断状态" : "平台标记该电站处于告警状态"}
                  </div>
                  <div>
                    异常逆变器统计：告警 {warningInverters} 台 · 离线 {offlineInverters} 台（点击「逆变器」页签可查看逐台详细诊断）。
                  </div>
                </div>
              )}
              {!station.alarms.length && station.status !== "warning" && station.status !== "offline" && (
                <div className="py-10 text-center text-xs text-slate-400">该电站当前无活动告警</div>
              )}
            </div>
          )}

          {tab === "files" && supportsLocalDocs && (
            <div className="space-y-3">
              {/* 站内本地资料模糊搜索框 */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={fileQuery}
                  onChange={(e) => setFileQuery(e.target.value)}
                  placeholder="模糊搜索本电站文件（支持多关键词、乱序、简称，如：合同 pdf / 并网图）…"
                  className="w-full pl-9 pr-8 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                />
                {fileQuery && (
                  <button
                    type="button"
                    onClick={() => setFileQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {stationFiles.map((f) => (
                  <div key={f.id} className="bg-slate-50 border border-slate-200/70 rounded-xl p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-mono text-[10px] font-semibold">
                          {f.code}
                        </span>
                        <span className="text-xs font-medium text-slate-900 truncate">{f.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {docMetaMap.get(f.code)?.name || "其他"} · {fmtFileSize(f.size)} · {f.updated}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => onOpenFile(f.absPath)}
                        className="px-2 py-1 rounded-lg bg-teal-600 text-white text-[11px] inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        打开
                      </button>
                      <button
                        onClick={() => onRevealFile(f.absPath)}
                        className="px-2 py-1 rounded-lg bg-slate-200 text-slate-700 text-[11px] inline-flex items-center gap-1"
                      >
                        <FolderOpen className="w-3 h-3" />
                        定位
                      </button>
                    </div>
                  </div>
                ))}
                {!stationFiles.length && (
                  <div className="py-10 text-center text-xs text-slate-400">
                    {fileQuery
                      ? `未找到匹配「${fileQuery}」的本地资料文件`
                      : `未在当前绑定的本地资料库中匹配到 ${station.id}（${station.short}）的文件`}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
