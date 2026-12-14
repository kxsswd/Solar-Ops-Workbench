import React from "react";
import { Gauge } from "lucide-react";
import { WeMeteringStation } from "../types/solar";

interface Props {
  weMetering: Record<string, WeMeteringStation>;
}

const LABELS = ["总", "尖", "峰", "平", "谷"];

export const MeteringView: React.FC<Props> = ({ weMetering }) => {
  const entries = Object.entries(weMetering);

  if (!entries.length) {
    return (
      <div className="bg-white border border-slate-200/80 rounded-2xl p-10 text-center text-sm text-slate-400">
        暂无 WE 计量底码快照，请配置固德威 WE 平台凭据并刷新数据。
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {entries.map(([key, station]) => (
        <div key={key} className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-teal-700" />
              <h3 className="text-sm font-semibold text-slate-900">{station.name}</h3>
            </div>
            {station.missingCount > 0 && (
              <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                {station.missingCount} 项未提供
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
                        <td key={i} className="py-2 px-3 text-right font-mono text-slate-800">{v}</td>
                      ))}
                    </tr>
                    <tr className="bg-slate-50/40">
                      <td className="py-2 px-3 text-sky-700 font-medium">反向(下行)</td>
                      {pt.down.map((v, i) => (
                        <td key={i} className="py-2 px-3 text-right font-mono text-slate-700">{v}</td>
                      ))}
                    </tr>
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
};
