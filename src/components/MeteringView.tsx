import React from "react";
import { Gauge, Globe, KeyRound, Info } from "lucide-react";
import { RuntimePlatform, WeMeteringStation } from "../types/solar";

interface Props {
  weMetering: Record<string, WeMeteringStation>;
  runtimePlatform?: RuntimePlatform;
  onOpenWeCaptcha?: () => void;
  onOpenWeAndroid?: () => void;
}

const LABELS = ["总", "尖", "峰", "平", "谷"];

function fmtMeterVal(v: number | string): string {
  if (v === "—" || v === "" || v == null) return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const MeteringView: React.FC<Props> = ({
  weMetering,
  runtimePlatform = "windows",
  onOpenWeCaptcha,
  onOpenWeAndroid,
}) => {
  const entries = Object.entries(weMetering);
  const allMissing = entries.length > 0 && entries.every(([, st]) => st.missingCount >= st.points.length * 10);

  return (
    <div className="space-y-4">
      {/* 顶部操作与验证码引导条 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">固德威 WE 平台计量底码</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            底码为电表累计示数（正向=用电，反向=上网）。WE 平台需图形验证码登录，若下方数值显示为「—」或「未提供」，请点击右侧按钮输入验证码拉取最新底码。
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {runtimePlatform === "windows" && onOpenWeCaptcha && (
            <button
              onClick={onOpenWeCaptcha}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition shadow-xs"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-300" />
              输入验证码采集 WE 底码
            </button>
          )}
          {runtimePlatform === "android" && onOpenWeAndroid && (
            <button
              onClick={onOpenWeAndroid}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition shadow-xs"
            >
              <Globe className="w-3.5 h-3.5" />
              内置浏览器直采 WE 底码
            </button>
          )}
        </div>
      </div>

      {allMissing && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            当前 WE 平台登录态已失效，导致各计量点暂无具体数值。请先确认左下角「账号与设置」中已填写<strong>固德威 WE 计量平台</strong>账号密码，再点击上方「输入验证码采集 WE 底码」即可获取完整示数。
          </div>
        </div>
      )}

      {!entries.length ? (
        <div className="bg-white border border-slate-200/80 rounded-2xl p-10 text-center text-sm text-slate-400">
          暂无 WE 计量底码快照，请配置固德威 WE 平台凭据并点击上方按钮采集。
        </div>
      ) : (
        entries.map(([key, station]) => (
          <div key={key} className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-teal-700" />
                <h3 className="text-sm font-semibold text-slate-900">{station.name}</h3>
              </div>
              {station.missingCount > 0 ? (
                <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                  {station.missingCount} 项未提供
                </span>
              ) : (
                <span className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  底码完整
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
                          <td
                            key={i}
                            className={`py-2 px-3 text-right font-mono ${
                              v === "—" || v == null ? "text-slate-300" : "text-slate-900 font-semibold"
                            }`}
                          >
                            {fmtMeterVal(v)}
                          </td>
                        ))}
                      </tr>
                      <tr className="bg-slate-50/40">
                        <td className="py-2 px-3 text-sky-700 font-medium">反向(下行)</td>
                        {pt.down.map((v, i) => (
                          <td
                            key={i}
                            className={`py-2 px-3 text-right font-mono ${
                              v === "—" || v == null ? "text-slate-300" : "text-slate-800 font-medium"
                            }`}
                          >
                            {fmtMeterVal(v)}
                          </td>
                        ))}
                      </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
