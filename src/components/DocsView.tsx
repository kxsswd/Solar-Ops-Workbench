import React, { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  ExternalLink,
  FolderOpen,
  FolderSearch,
  Info,
  Layers,
  RefreshCw,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { DocMeta, LocalDocFile, StationRow } from "../types/solar";
import { fmtFileSize } from "./StatusBadge";

interface Props {
  supportsLocalDocs: boolean;
  stations: StationRow[];
  docsMeta: DocMeta[];
  localDocsRoots: string[];
  localDocFiles: LocalDocFile[];
  scannedAt: string;
  scanning: boolean;
  onAddFolder: () => void;
  onRemoveFolder: (path: string) => void;
  onRescanFolder: () => void;
  onBindFolderToStation: (folderKey: string, stationId: string) => void;
  onOpenFile: (absPath: string) => void;
  onRevealFile: (absPath: string) => void;
  onSelectStation: (station: StationRow) => void;
}

interface SubGroup {
  key: string;
  badge?: string;
  title: string;
  files: LocalDocFile[];
}

interface TopGroup {
  key: string;
  badge?: string;
  title: string;
  totalFiles: number;
  subGroups: SubGroup[];
}

export const DocsView: React.FC<Props> = ({
  supportsLocalDocs,
  stations,
  docsMeta,
  localDocsRoots,
  localDocFiles,
  scannedAt,
  scanning,
  onAddFolder,
  onRemoveFolder,
  onRescanFolder,
  onBindFolderToStation,
  onOpenFile,
  onRevealFile,
  onSelectStation,
}) => {
  const [search, setSearch] = useState("");
  const [selectedSid, setSelectedSid] = useState<string>("ALL");
  const [groupMode, setGroupMode] = useState<"station-cat" | "cat-station">("station-cat");
  const [expandedTop, setExpandedTop] = useState<Record<string, boolean>>({});
  const [expandedSub, setExpandedSub] = useState<Record<string, boolean>>({});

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

  // 二级分类树：支持「一级电站 → 二级资料类别」或「一级资料类别 → 二级电站」
  const treeGroups = useMemo<TopGroup[]>(() => {
    const topMap = new Map<string, { badge?: string; title: string; subMap: Map<string, SubGroup>; total: number }>();

    for (const f of filteredFiles) {
      const st = stationMap.get(f.sid);
      const dm = docMetaMap.get(f.code);
      const stationTitle = st ? `${st.short}` : f.sid || "未归属电站";
      const stationBadge = st?.id || f.sid || "UNMAPPED";
      const catBadge = f.code || "OTHER";
      const catTitle = dm?.name || f.sub || "其他资料";

      const topKey = groupMode === "station-cat" ? stationBadge : catBadge;
      const topBadge = groupMode === "station-cat" ? stationBadge : catBadge;
      const topTitle = groupMode === "station-cat" ? stationTitle : catTitle;

      const subKey = `${topKey}::${groupMode === "station-cat" ? catBadge : stationBadge}`;
      const subBadge = groupMode === "station-cat" ? catBadge : stationBadge;
      const subTitle = groupMode === "station-cat" ? catTitle : stationTitle;

      let topEntry = topMap.get(topKey);
      if (!topEntry) {
        topEntry = { badge: topBadge, title: topTitle, subMap: new Map(), total: 0 };
        topMap.set(topKey, topEntry);
      }
      topEntry.total += 1;

      let subEntry = topEntry.subMap.get(subKey);
      if (!subEntry) {
        subEntry = { key: subKey, badge: subBadge, title: subTitle, files: [] };
        topEntry.subMap.set(subKey, subEntry);
      }
      subEntry.files.push(f);
    }

    return Array.from(topMap.entries())
      .map(([key, v]) => ({
        key,
        badge: v.badge,
        title: v.title,
        totalFiles: v.total,
        subGroups: Array.from(v.subMap.values()).sort((a, b) => (a.badge || "").localeCompare(b.badge || "")),
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [filteredFiles, groupMode, stationMap, docMetaMap]);

  const isTopExpanded = (key: string) => {
    if (search.trim() || selectedSid !== "ALL") return true;
    return expandedTop[key] ?? false;
  };

  const isSubExpanded = (key: string) => {
    if (search.trim()) return true;
    return expandedSub[key] ?? true;
  };

  const anyTopExpanded = treeGroups.some((g) => isTopExpanded(g.key));

  const toggleAllTop = () => {
    const next: Record<string, boolean> = {};
    const target = !anyTopExpanded;
    for (const g of treeGroups) next[g.key] = target;
    setExpandedTop(next);
  };

  // 移动端（iOS 免签网页版 & Android）：按省份二级分组展示基础资料与齐备度概览
  if (!supportsLocalDocs) {
    const mobileGroups = new Map<string, StationRow[]>();
    for (const st of stations) {
      const region = st.prov || "其他地区";
      const arr = mobileGroups.get(region) || [];
      arr.push(st);
      mobileGroups.set(region, arr);
    }

    return (
      <div className="space-y-4">
        <div className="bg-teal-50/80 border border-teal-200 rounded-2xl p-4 flex items-start gap-3">
          <Info className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div className="text-xs text-teal-900 leading-relaxed">
            <div className="font-semibold text-sm mb-0.5">移动端基础资料模式</div>
            具体实体文件资料库（选取本地文件夹自动匹配 PDF/图纸/合同原件）仅在 <strong>Windows 桌面端</strong> 提供。当前端按地区二级分类展示各电站基础信息与核心资料齐备状态。
          </div>
        </div>

        {Array.from(mobileGroups.entries()).map(([region, list]) => (
          <div key={region} className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-slate-700">{region}</span>
              <span className="text-[11px] text-slate-400">{list.length} 座电站</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {list.map((st) => {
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
        ))}
      </div>
    );
  }

  // Windows 桌面端：选取本地文件夹 + 二级分类树状资料库
  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700" />
              <span className="text-sm font-semibold text-slate-900">Windows 本地电站资料库（支持多目录 + 智能模糊匹配）</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {localDocsRoots.length > 0
                ? `已绑定 ${localDocsRoots.length} 个目录 · 共识别 ${localDocFiles.length} 份文件 · 更新于 ${scannedAt || "刚刚"}`
                : "尚未绑定本地资料库文件夹，可添加一个或多个目录（支持按编号、简称、项目公司、业主名自动智能对应）"}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              onClick={onAddFolder}
              disabled={scanning}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
            >
              {localDocsRoots.length > 0 ? <Plus className="w-4 h-4" /> : <FolderSearch className="w-4 h-4" />}
              {localDocsRoots.length > 0 ? "添加资料库文件夹" : "选取资料库文件夹"}
            </button>
            {localDocsRoots.length > 0 && (
              <button
                onClick={onRescanFolder}
                disabled={scanning}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanning ? "animate-spin" : ""}`} />
                重新扫描全部
              </button>
            )}
          </div>
        </div>
        {localDocsRoots.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
            {localDocsRoots.map((rp) => (
              <span
                key={rp}
                className="inline-flex items-center gap-1.5 text-[11px] bg-slate-100 text-slate-700 border border-slate-200/80 px-2.5 py-1 rounded-lg max-w-full"
              >
                <FolderOpen className="w-3 h-3 text-teal-700 shrink-0" />
                <span className="truncate max-w-[360px]" title={rp}>{rp}</span>
                <button
                  type="button"
                  onClick={() => onRemoveFolder(rp)}
                  className="text-slate-400 hover:text-rose-600 transition"
                  title="移除该目录"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 筛选、二级视图切换与折叠控制 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5">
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
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setGroupMode(groupMode === "station-cat" ? "cat-station" : "station-cat")}
              className="px-3 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-medium inline-flex items-center gap-1.5 transition"
            >
              <Layers className="w-3.5 h-3.5" />
              {groupMode === "station-cat" ? "当前：电站 → 资料类别" : "当前：资料类别 → 电站"}
            </button>
            {treeGroups.length > 0 && (
              <button
                onClick={toggleAllTop}
                className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium inline-flex items-center gap-1 transition"
              >
                <ChevronsUpDown className="w-3.5 h-3.5" />
                {anyTopExpanded ? "收起" : "展开"}
              </button>
            )}
          </div>
        </div>

        {/* 二级分类折叠列表 */}
        <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-0.5">
          {treeGroups.map((top) => {
            const topOpen = isTopExpanded(top.key);
            return (
              <div key={top.key} className="border border-slate-200/80 rounded-xl overflow-hidden">
                {/* 一级分类 */}
                <div className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100/80 transition flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedTop((prev) => ({ ...prev, [top.key]: !topOpen }))}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    {topOpen ? (
                      <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    {top.badge && (
                      <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-mono text-[11px] font-semibold shrink-0">
                        {top.badge}
                      </span>
                    )}
                    <span className="text-sm font-semibold text-slate-900 truncate">{top.title}</span>
                    {groupMode === "station-cat" && !stationMap.has(top.key) && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                        未匹配台账
                      </span>
                    )}
                  </button>
                  <div className="text-xs text-slate-500 shrink-0 flex items-center gap-2">
                    {groupMode === "station-cat" && !stationMap.has(top.key) && stations.length > 0 && (
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) onBindFolderToStation(top.key, e.target.value);
                        }}
                        className="text-[11px] bg-white border border-amber-300 rounded-lg px-2 py-1 text-slate-700"
                      >
                        <option value="">手动归属到电站…</option>
                        {stations.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.id} · {s.short}
                          </option>
                        ))}
                      </select>
                    )}
                    <span>{top.subGroups.length} 个子类</span>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] font-medium text-slate-700">
                      {top.totalFiles} 份
                    </span>
                  </div>
                </div>

                {/* 二级分类 */}
                {topOpen && (
                  <div className="divide-y divide-slate-100 bg-white">
                    {top.subGroups.map((sub) => {
                      const subOpen = isSubExpanded(sub.key);
                      return (
                        <div key={sub.key}>
                          <button
                            onClick={() => setExpandedSub((prev) => ({ ...prev, [sub.key]: !subOpen }))}
                            className="w-full pl-8 pr-3.5 py-2 bg-white hover:bg-slate-50 transition flex items-center justify-between gap-2 text-left"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {subOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              {sub.badge && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-semibold shrink-0">
                                  {sub.badge}
                                </span>
                              )}
                              <span className="text-xs font-semibold text-slate-800 truncate">{sub.title}</span>
                            </div>
                            <span className="text-[11px] text-slate-400 shrink-0">{sub.files.length} 份</span>
                          </button>

                          {subOpen && (
                            <div className="divide-y divide-slate-100 bg-slate-50/40">
                              {sub.files.map((f) => (
                                <div
                                  key={f.id}
                                  className="pl-14 pr-3.5 py-2 flex items-center justify-between gap-3 hover:bg-teal-50/30 transition"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-medium text-slate-900 truncate">{f.name}</div>
                                    <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2.5 flex-wrap">
                                      <span>{fmtFileSize(f.size)}</span>
                                      <span>{f.updated}</span>
                                      {f.sub && <span className="truncate max-w-[260px]">{f.sub}</span>}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      onClick={() => onOpenFile(f.absPath)}
                                      className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-medium inline-flex items-center gap-1"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      打开
                                    </button>
                                    <button
                                      onClick={() => onRevealFile(f.absPath)}
                                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium inline-flex items-center gap-1"
                                    >
                                      <FolderOpen className="w-3 h-3" />
                                      定位
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {!treeGroups.length && (
            <div className="py-12 text-center text-xs text-slate-400">
              {localDocsRoot ? "没有匹配当前筛选条件的文件" : "请先点击上方「选取资料库文件夹」完成自动匹配"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
