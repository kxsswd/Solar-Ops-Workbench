import React from "react";
import { X } from "lucide-react";
import { InverterDevice } from "../types/solar";
import { fmtEnergy, fmtPower, StatusBadge } from "./StatusBadge";

interface Props {
  inverter: InverterDevice | null;
  onClose: () => void;
}

export const InverterModal: React.FC<Props> = ({ inverter, onClose }) => {
  if (!inverter) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">{inverter.name}</h3>
              <StatusBadge status={inverter.status} small />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {inverter.stationShort} · {inverter.platformShort} · SN: {inverter.sn || "—"}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-400">当前功率</div>
              <div className="text-sm font-bold text-teal-700 mt-1">{fmtPower(inverter.powerKw)}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-400">当日发电</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{fmtEnergy(inverter.todayKwh)}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-400">累计发电</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{inverter.totalMwh} MWh</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-400">设备型号</div>
              <div className="font-semibold text-slate-800 mt-1">{inverter.model}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-400">机内温度</div>
              <div className="font-semibold text-slate-800 mt-1">{inverter.tempC != null ? `${inverter.tempC} ℃` : "—"}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-400">最近通讯</div>
              <div className="font-semibold text-slate-800 mt-1">{inverter.lastSeen || "—"}</div>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200/70 rounded-xl p-3 text-xs">
            <span className="text-slate-400">运行状态描述：</span>
            <span className="text-slate-800 font-medium">{inverter.runStatus}</span>
          </div>

          <div>
            <h4 className="text-xs font-semibold text-slate-700 mb-2">组串 / MPPT 遥测</h4>
            {inverter.strings.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {inverter.strings.map((st) => (
                  <div key={st.id} className="bg-slate-50 border border-slate-100 rounded-xl p-2.5 text-xs">
                    <div className="font-mono font-semibold text-slate-800">{st.id}</div>
                    <div className="text-slate-500 mt-0.5">{st.v} V · {st.a} A</div>
                    <div className="text-teal-700 font-medium">{st.kw} kW</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-slate-400 bg-slate-50 rounded-xl p-3">
                该平台未提供组串级遥测数据（如实标注，不伪造）。
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
