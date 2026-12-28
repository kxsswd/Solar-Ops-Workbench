import React from "react";
import { StationStatus } from "../types/solar";

const STATUS_STYLE: Record<StationStatus, { label: string; cls: string; dot: string }> = {
  offline: { label: "离线", cls: "bg-rose-50 text-rose-700 border-rose-200", dot: "bg-rose-500" },
  warning: { label: "告警", cls: "bg-amber-50 text-amber-700 border-amber-200", dot: "bg-amber-500" },
  standby: { label: "待机", cls: "bg-sky-50 text-sky-700 border-sky-200", dot: "bg-sky-500" },
  normal: { label: "正常运行", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", dot: "bg-emerald-500" },
  unknown: { label: "数据缺失", cls: "bg-slate-100 text-slate-600 border-slate-200", dot: "bg-slate-400" },
  unmonitored: { label: "未接入", cls: "bg-slate-100 text-slate-500 border-slate-200", dot: "bg-slate-400" },
};

export const StatusBadge: React.FC<{ status: StationStatus; small?: boolean }> = ({ status, small }) => {
  const cfg = STATUS_STYLE[status] || STATUS_STYLE.unmonitored;
  return (
    <span
      className={`inline-flex items-center gap-1.5 border rounded-full font-medium whitespace-nowrap ${cfg.cls} ${
        small ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs"
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
};

export function fmtPower(kw: number): string {
  const n = Number(kw) || 0;
  return n >= 1000 ? `${(n / 1000).toFixed(2)} MW` : `${n.toFixed(1)} kW`;
}

export function fmtEnergy(kwh: number): string {
  const n = Number(kwh) || 0;
  return n >= 1000 ? `${(n / 1000).toFixed(2)} MWh` : `${n.toFixed(1)} kWh`;
}

export function fmtFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
