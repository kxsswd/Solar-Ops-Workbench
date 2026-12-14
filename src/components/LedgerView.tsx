import React, { useMemo, useRef, useState } from "react";
import { CloudUpload, Download, FileSpreadsheet, Search, Upload } from "lucide-react";
import { AppSettings, LedgerBundle, StationRow } from "../types/solar";
import { downloadLedgerTemplate, parseLedgerExcel } from "../utils/excelParser";
import { encryptJson } from "../utils/crypto";
import { downloadEncryptedJsonFile, pushEncryptedToGitHub } from "../utils/githubSync";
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
  settings,
  isDesktop,
  onLedgerImported,
  onSelectStation,
  onNotify,
}) => {
  const [query, setQuery] = useState("");
  const [syncing, setSyncing] = useState(false);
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

  const handlePushToGitHub = async () => {
    if (!ledger) {
      onNotify("请先导入一次电站台账 Excel 后再同步", true);
      return;
    }
    setSyncing(true);
    try {
      await pushEncryptedToGitHub(
        settings,
        "stations.enc.json",
        ledger,
        `chore(ledger): sync encrypted station ledger (${ledger.stations.length} stations)`
      );
      onNotify("台账已 AES-256-GCM 加密推送到 GitHub data 分支，iOS 与 Android 刷新即可生效。");
    } catch (err: any) {
      onNotify(err?.message || "推送失败", true);
    } finally {
      setSyncing(false);
    }
  };

  const handleExportEncrypted = async () => {
    if (!ledger) {
      onNotify("当前无已导入的台账数据", true);
      return;
    }
    try {
      const env = await encryptJson(ledger, settings.encryptPassphrase);
      downloadEncryptedJsonFile(env, "stations.enc.json");
      onNotify("已导出加密文件 stations.enc.json，可直接上传到 GitHub 仓库 data 分支。");
    } catch (err: any) {
      onNotify(err?.message || "导出失败（请先在设置中配置加密口令）", true);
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
          {isDesktop && (
            <>
              <button
                onClick={handlePushToGitHub}
                disabled={syncing}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition disabled:opacity-50"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {syncing ? "加密同步中…" : "一键同步到手机端"}
              </button>
              <button
                onClick={handleExportEncrypted}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition"
              >
                <Download className="w-3.5 h-3.5" />
                导出加密 JSON
              </button>
            </>
          )}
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
