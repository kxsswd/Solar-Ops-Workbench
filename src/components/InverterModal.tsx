import React, { useMemo } from "react";
import { TrendingUp, Wrench, X } from "lucide-react";
import { InverterDevice, TelemetryHistoryStore } from "../types/solar";
import { diagnoseDeviceOrStation } from "../utils/faultDiagnosis";
import { fmtEnergy, fmtPower, StatusBadge } from "./StatusBadge";
import { ChartPoint, PowerCurveChart } from "./TelemetryCharts";

interface Props {
  inverter: InverterDevice | null;
  telemetryHistory: TelemetryHistoryStore;
  onClose: () => void;
}

export const InverterModal: React.FC<Props> = ({ inverter, telemetryHistory, onClose }) => {
  const powerPoints = useMemo<ChartPoint[]>(() => {
    if (!inverter) return [];
    return (telemetryHistory.samples || [])
      .filter((pt) => Number.isFinite(pt.inverters?.[inverter.id]))
      .map((pt) => ({
        label: pt.t.slice(11, 16),
        fullLabel: pt.t,
        value: Number(pt.inverters?.[inverter.id]),
      }));
  }, [inverter, telemetryHistory.samples]);

  if (!inverter) return null;

  const diag = diagnoseDeviceOrStation(inverter.status, inverter.runStatus, {
    powerKw: inverter.powerKw,
    tempC: inverter.tempC,
    alarmCount: inverter.alarmCount,
  });

  const isAbnormal = inverter.status === "warning" || inverter.status === "offline";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">{inverter.name}</h3>
              <StatusBadge status={inverter.status} small />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {inverter.stationShort} · {inverter.platformShort} · SN: {inverter.sn || "未提供"}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
              <div className="text-slate-400">当前功率</div>
              <div className="text-sm font-bold text-teal-700 mt-1">{inverter.powerMissing ? "未读到" : fmtPower(inverter.powerKw)}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
              <div className="text-slate-400">当日发电</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{inverter.energyMissing ? "未读到" : fmtEnergy(inverter.todayKwh)}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
              <div className="text-slate-400">累计发电</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{inverter.totalMissing ? "未读到" : inverter.totalMwh + " MWh"}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
              <div className="text-slate-400">设备型号</div>
              <div className="font-semibold text-slate-800 mt-1">{inverter.model}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
              <div className="text-slate-400">机内温度</div>
              <div className="font-semibold text-slate-800 mt-1">{inverter.tempC != null ? `${inverter.tempC} ℃` : "—"}</div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
              <div className="text-slate-400">最近通讯</div>
              <div className="font-semibold text-slate-800 mt-1">{inverter.lastSeen || "—"}</div>
            </div>
          </div>

          {/* 详细运行状态与三段式故障诊断 */}
          <div
            className={`rounded-xl p-3.5 text-xs space-y-2 border ${
              isAbnormal
                ? "bg-amber-50 border-amber-200"
                : "bg-slate-50 border-slate-200/80"
            }`}
          >
            <div className="flex items-center gap-1.5 font-bold text-slate-900">
              <Wrench className={`w-4 h-4 ${isAbnormal ? "text-amber-700" : "text-teal-700"}`} />
              <span>运行状态诊断：{diag.title}</span>
            </div>
            <div className="text-slate-700 leading-relaxed">{diag.summary}</div>
            {inverter.runStatus && (
              <div className="text-[11px] text-slate-500">平台原始上报：{inverter.runStatus}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                <div className="font-semibold text-amber-800 mb-1">可能原由</div>
                <ul className="list-disc pl-4 text-[11px] text-slate-700 space-y-0.5">
                  {diag.causes.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              </div>
              <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                <div className="font-semibold text-teal-800 mb-1">建议排查与解决方案</div>
                <ul className="list-disc pl-4 text-[11px] text-slate-700 space-y-0.5">
                  {diag.solutions.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* 单台逆变器功率曲线 */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <TrendingUp className="w-3.5 h-3.5 text-teal-700" />
              <span>逆变器功率曲线</span>
            </div>
            <PowerCurveChart
              points={powerPoints}
              height={170}
              accentColor="#d97706"
              emptyHint="该逆变器将在后续采集后自动绘制逐点出力曲线。"
            />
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
