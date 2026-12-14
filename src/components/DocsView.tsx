import React, { useMemo, useState } from "react";
import { ExternalLink, FolderOpen, FolderSearch, Info, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { DocMeta, LocalDocFile, StationRow } from "../types/solar";
import { fmtFileSize } from "./StatusBadge";

interface Props {
  supportsLocalDocs: boolean;
  stations: StationRow[];
  docsMeta: DocMeta[];
  localDocsRoot: string;
  localDocFiles: LocalDocFile[];
  scannedAt: string;
  scanning: boolean;
  onPickFolder: () => void;
  onRescanFolder: () => void;
  onOpenFile: (absPath: string) => void;
  onRevealFile: (absPath: string) => void;
  onSelectStation: (station: StationRow) => void;
}

export const DocsView: React.FC<Props> = ({
  supportsLocalDocs,
  stations,
  docsMeta,
  localDocsRoot,
  localDocFiles,
  scannedAt,
  scanning,
  onPickFolder,
  onRescanFolder,
  onOpenFile,
  onRevealFile,
  onSelectStation,
}) => {
  const [search, setSearch] = useState("");
  const [selectedSid, setSelectedSid] = useState<string>("ALL");

  const docMetaMap = useMemo(() => new Map(docsMeta.map((d) => [d.code, d])), [docsMeta]);
  const stationMap = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return localDocFiles.filter((f) => {
      if (selectedSid !== "ALL" && f.sid !== selectedSid) return false;
      if (!q) return true;
      const st = stationMap.get(f.sid);
      const dm = docMetaMap.get(f.code);
      return [f.name, f.sid, f.code, f.sub, st?.short || "", dm?.name || ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [localDocFiles, selectedSid, search, stationMap, docMetaMap]);

  // 移动端（iOS 免签网页版 & Android）：只展示基础资料与齐备度概览
  if (!supportsLocalDocs) {
    return (
      <div className="space-y-4">
        <div className="bg-teal-50/80 border border-teal-200 rounded-2xl p-4 flex items-start gap-3">
          <Info className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div className="text-xs text-teal-900 leading-relaxed">
            <div className="font-semibold text-sm mb-0.5">移动端基础资料模式</div>
            具体实体文件资料库（选取本地文件夹自动匹配 PDF/图纸/合同原件）仅在 <strong>Windows 桌面端</strong> 提供。当前端为您展示各电站的基础信息与核心资料齐备状态。
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {stations.map((st) => {
            const coreDocs = docsMeta.filter((d) => d.core);
            const okCount = coreDocs.filter((d) => st.docs?.[d.code] === "ok").length;
            const pct = coreDocs.length ? Math.round((okCount / coreDocs.length) * 100) : 0;
            return (
              <button
                key={st.id}
                onClick={() => onSelectStation(st)}
                className="text-left bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs hover:border-teal-300 transition"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900">{st.id} · {st.short}</span>
                  <span className="text-xs font-semibold text-teal-700">{pct}% 核心齐备</span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
                  <div className="h-full bg-teal-600 rounded-full" style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span className="truncate">业主：{st.owner || "—"}</span>
                  <span>容量：{st.capMwp.toFixed(2)} MWp</span>
                  <span>电压：{st.volt || "—"}</span>
                  <span>并网：{st.grid || "—"}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Windows 桌面端：选取本地文件夹 + Rust 自动匹配引擎 + 系统打开
  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            <span className="text-sm font-semibold text-slate-900">Windows 本地电站资料库（自动匹配）</span>
          </div>
          <p className="text-xs text-slate-500 mt-1 truncate">
            {localDocsRoot
              ? `已绑定目录：${localDocsRoot}（已自动匹配 ${localDocFiles.length} 份文件 · 更新于 ${scannedAt || "刚刚"}）`
              : "尚未绑定本地资料库文件夹，请点击右侧按钮选择根目录（自动按 ZD-xxx / 电站简称 与 D01-D28 归类匹配）"}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onPickFolder}
            disabled={scanning}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
          >
            <FolderSearch className="w-4 h-4" />
            {localDocsRoot ? "更换资料库文件夹" : "选取资料库文件夹"}
          </button>
          {localDocsRoot && (
            <button
              onClick={onRescanFolder}
              disabled={scanning}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? "animate-spin" : ""}`} />
              重新扫描
            </button>
          )}
        </div>
      </div>

      {/* 筛选与文件检索 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索文件名、电站简称、D01-D28 资料类别…"
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            />
          </div>
          <select
            value={selectedSid}
            onChange={(e) => setSelectedSid(e.target.value)}
            className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl"
          >
            <option value="ALL">全部电站（{localDocFiles.length} 份）</option>
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} {s.short}
              </option>
            ))}
          </select>
        </div>

        <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
          {filteredFiles.slice(0, 200).map((f) => {
            const st = stationMap.get(f.sid);
            const dm = docMetaMap.get(f.code);
            return (
              <div key={f.id} className="py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 px-2 rounded-lg">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 font-mono text-[11px] font-semibold">
                      {f.code}
                    </span>
                    <span className="text-sm font-medium text-slate-900 truncate">{f.name}</span>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-3 flex-wrap">
                    <span>{f.sid} {st?.short || ""}</span>
                    <span>{dm?.name || "其他资料"}</span>
                    <span>{fmtFileSize(f.size)}</span>
                    <span>{f.updated}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => onOpenFile(f.absPath)}
                    className="px-2.5 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-medium inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    打开
                  </button>
                  <button
                    onClick={() => onRevealFile(f.absPath)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    定位
                  </button>
                </div>
              </div>
            );
          })}
          {!filteredFiles.length && (
            <div className="py-12 text-center text-xs text-slate-400">
              {localDocsRoot ? "没有匹配当前筛选条件的文件" : "请先点击上方「选取资料库文件夹」完成自动匹配"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
