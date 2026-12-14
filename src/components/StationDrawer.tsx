import React, { useMemo, useState } from "react";
import { Cpu, ExternalLink, FileText, FolderOpen, Info, X } from "lucide-react";
import { DocMeta, InverterDevice, LocalDocFile, StationRow } from "../types/solar";
import { fmtEnergy, fmtFileSize, fmtPower, StatusBadge } from "./StatusBadge";

interface Props {
  station: StationRow | null;
  docsMeta: DocMeta[];
  supportsLocalDocs: boolean;
  localFiles: LocalDocFile[];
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
  onClose,
  onSelectInverter,
  onOpenFile,
  onRevealFile,
}) => {
  const [tab, setTab] = useState<"basic" | "inverters" | "files">("basic");

  const stationFiles = useMemo(() => {
    if (!station) return [];
    return localFiles.filter((f) => f.sid === station.id);
  }, [station, localFiles]);

  const docMetaMap = useMemo(() => new Map(docsMeta.map((d) => [d.code, d.name])), [docsMeta]);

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
            基础资料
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
            <div className="space-y-2.5">
              {station.inverters.map((inv) => (
                <button
                  key={inv.id}
                  onClick={() => onSelectInverter(inv)}
                  className="w-full text-left bg-slate-50 hover:bg-teal-50/40 border border-slate-200/80 rounded-xl p-3 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{inv.name}</span>
                    <StatusBadge status={inv.status} small />
                  </div>
                  <div className="text-xs text-slate-500 mt-1 flex items-center justify-between flex-wrap gap-2">
                    <span>SN: {inv.sn || "—"} · {inv.model}</span>
                    <span>功率 {fmtPower(inv.powerKw)} · 日发 {fmtEnergy(inv.todayKwh)}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">{inv.runStatus}</div>
                </button>
              ))}
              {!station.inverters.length && (
                <div className="py-10 text-center text-xs text-slate-400">当前快照暂无逐台逆变器数据</div>
              )}
            </div>
          )}

          {tab === "files" && supportsLocalDocs && (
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
                      {docMetaMap.get(f.code) || "其他"} · {fmtFileSize(f.size)} · {f.updated}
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
                  未在当前绑定的本地资料库中匹配到 {station.id}（{station.short}）的文件
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
