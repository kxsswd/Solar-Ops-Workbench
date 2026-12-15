import React, { useMemo, useRef, useState } from "react";
import { Download, FileSpreadsheet, Search, Upload } from "lucide-react";
import { AppSettings, LedgerBundle, StationRow } from "../types/solar";
import { downloadLedgerTemplate, parseLedgerExcel } from "../utils/excelParser";
import { StatusBadge } from "./StatusBadge";

interface Props {
  stations: StationRow[];
  ledger: LedgerBundle | null;
  settings: AppSettings;
  isDesktop: boolean;
  onLedgerImported: (bundle: LedgerBundle) => void;
  onSelectStation: (station: StationRow) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const LedgerView: React.FC<Props> = ({
  stations,
  ledger,
  onLedgerImported,
  onSelectStation,
  onNotify,
}) => {
  const [query, setQuery] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return stations;
    return stations.filter((s) =>
      [s.id, s.short, s.full, s.owner, s.projectCompany, s.city, s.prov, s.monitorText]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [stations, query]);

  const handleExcelChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseLedgerExcel(file, ledger?.payments || []);
      onLedgerImported(parsed);
      onNotify(`已成功解析 Excel 台账：共 ${parsed.stations.length} 座电站，可在右上角一键同步到移动端。`);
    } catch (err: any) {
      onNotify(err?.message || "Excel 解析失败", true);
    } finally {
      e.target.value = "";
    }
  };

  const handleExportLocalJson = () => {
    if (!ledger) {
      onNotify("当前无已导入的台账数据", true);
      return;
    }
    const blob = new Blob([JSON.stringify(ledger, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `solar-ledger-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify("已导出本地台账 JSON，可直接发给手机端离线导入");
  };

  const handleImportLocalJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as LedgerBundle;
      if (!Array.isArray(parsed?.stations) || !parsed.stations.length) {
        throw new Error("台账 JSON 格式无效");
      }
      onLedgerImported(parsed);
      onNotify(`已成功导入 ${parsed.stations.length} 座电站台账`);
    } catch (err: any) {
      onNotify(err?.message || "导入台账 JSON 失败", true);
    }
  };

  return (
    <div className="space-y-4">
      {/* 合二为一的台账管理栏 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索电站编码、简称、业主、城市、监控平台…"
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            onChange={handleExcelChange}
            className="hidden"
          />
          <button
            onClick={() => fileRef.current?.click()}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
          >
            <Upload className="w-3.5 h-3.5" />
            导入台账 Excel
          </button>
          <button
            onClick={downloadLedgerTemplate}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            标准模板
          </button>
          <button
            onClick={handleExportLocalJson}
            className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition"
          >
            <Download className="w-3.5 h-3.5" />
            导出台账 JSON
          </button>
          <label className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            导入台账 JSON
            <input type="file" accept=".json" onChange={handleImportLocalJson} className="hidden" />
          </label>
        </div>
      </div>

      {/* 台账列表（桌面表格 + 手机卡片自适应） */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <th className="py-3 px-4 font-medium">编码</th>
                <th className="py-3 px-4 font-medium">电站简称 / 业主</th>
                <th className="py-3 px-4 font-medium">区域</th>
                <th className="py-3 px-4 font-medium text-right">装机(MWp)</th>
                <th className="py-3 px-4 font-medium">并网日期</th>
                <th className="py-3 px-4 font-medium">监控平台</th>
                <th className="py-3 px-4 font-medium">运行状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((st) => (
                <tr
                  key={st.id}
                  onClick={() => onSelectStation(st)}
                  className="hover:bg-teal-50/40 cursor-pointer transition"
                >
                  <td className="py-3 px-4 font-mono text-xs text-slate-500">{st.id}</td>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{st.short}</div>
                    <div className="text-xs text-slate-400 truncate max-w-[260px]">{st.owner || st.full}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {[st.prov, st.city, st.district].filter(Boolean).join(" ") || "—"}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-medium text-slate-800">{st.capMwp.toFixed(3)}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">{st.grid || "—"}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">{st.monitorText || "—"}</td>
                  <td className="py-3 px-4">
                    <StatusBadge status={st.status} small />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 移动端卡片列表 */}
        <div className="md:hidden divide-y divide-slate-100">
          {filtered.map((st) => (
            <button
              key={st.id}
              onClick={() => onSelectStation(st)}
              className="w-full text-left p-4 hover:bg-slate-50 transition"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[11px] text-slate-400">{st.id}</span>
                  <span className="font-semibold text-sm text-slate-900 truncate">{st.short}</span>
                </div>
                <StatusBadge status={st.status} small />
              </div>
              <div className="text-xs text-slate-500 mt-1 truncate">{st.owner || st.full}</div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                <span>{st.capMwp.toFixed(2)} MWp · {st.volt || "—"}</span>
                <span>并网 {st.grid || "—"}</span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
