import React, { useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, ChevronDown, ChevronRight, Circle, Plus, Trash2 } from "lucide-react";
import { PaymentCycleType, PaymentItem, StationRow } from "../types/solar";

interface Props {
  payments: PaymentItem[];
  stations: StationRow[];
  onTogglePaid: (key: string) => void;
  onUpdatePayment?: (item: PaymentItem) => void;
  onAddPayment: (item: PaymentItem) => void;
  onDeletePayment: (key: string) => void;
}

const CYCLE_META: Record<PaymentCycleType, { label: string; months: number; defaultPeriods: number }> = {
  monthly: { label: "按月付款", months: 1, defaultPeriods: 12 },
  quarterly: { label: "按季付款", months: 3, defaultPeriods: 4 },
  semiannual: { label: "按半年付款", months: 6, defaultPeriods: 2 },
  annual: { label: "按年付款", months: 12, defaultPeriods: 20 },
  once: { label: "一次性付款", months: 0, defaultPeriods: 1 },
};

function addMonths(dateStr: string, months: number): string {
  const base = new Date(dateStr);
  if (Number.isNaN(base.getTime())) return dateStr;
  const d = new Date(base.getFullYear(), base.getMonth() + months, base.getDate());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getEffectiveTotals(p: PaymentItem) {
  const totalPeriods = Math.max(1, Number(p.totalPeriods) || 1);
  const periodAmount = Number(p.periodAmount ?? p.amount) || 0;
  const totalCycleAmount = Number(p.totalCycleAmount ?? periodAmount * totalPeriods) || 0;
  const paidPeriods = Array.isArray(p.paidPeriods)
    ? p.paidPeriods
    : p.checked
    ? Array.from({ length: totalPeriods }, (_, i) => i + 1)
    : [];
  const paidAmount = Math.min(totalCycleAmount, paidPeriods.length * periodAmount);
  const remainingAmount = Math.max(0, totalCycleAmount - paidAmount);
  const cycle: PaymentCycleType = p.cycle || (totalPeriods > 1 ? "annual" : "once");
  return { cycle, totalPeriods, periodAmount, totalCycleAmount, paidPeriods, paidAmount, remainingAmount };
}

export const FinanceView: React.FC<Props> = ({
  payments,
  stations,
  onTogglePaid,
  onUpdatePayment,
  onAddPayment,
  onDeletePayment,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [filterStationId, setFilterStationId] = useState<string>("ALL");
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState({
    stationId: stations[0]?.id || "",
    project: stations[0]?.short || "",
    category: "屋顶租金",
    item: "",
    cycle: "annual" as PaymentCycleType,
    totalPeriods: "20",
    periodAmount: "",
    startDate: new Date().toISOString().slice(0, 10),
    note: "",
  });

  const stationMap = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);

  const filteredPayments = useMemo(() => {
    if (filterStationId === "ALL") return payments;
    return payments.filter((p) => p.stationId === filterStationId || p.project === stationMap.get(filterStationId)?.short);
  }, [payments, filterStationId, stationMap]);

  const summary = useMemo(() => {
    let totalCycle = 0;
    let totalPaid = 0;
    let totalRemaining = 0;
    for (const p of filteredPayments) {
      const t = getEffectiveTotals(p);
      totalCycle += t.totalCycleAmount;
      totalPaid += t.paidAmount;
      totalRemaining += t.remainingAmount;
    }
    return { totalCycle, totalPaid, totalRemaining };
  }, [filteredPayments]);

  // 按电站项目分组展示
  const groupedByStation = useMemo(() => {
    const map = new Map<string, { sid: string; title: string; items: PaymentItem[]; totalCycle: number; remaining: number }>();
    for (const p of filteredPayments) {
      const st = p.stationId ? stationMap.get(p.stationId) : stations.find((s) => s.short === p.project);
      const sid = st?.id || p.stationId || "UNBOUND";
      const title = st ? `${st.id} ${st.short}` : p.project || "未关联电站项目";
      let g = map.get(sid);
      if (!g) {
        g = { sid, title, items: [], totalCycle: 0, remaining: 0 };
        map.set(sid, g);
      }
      const t = getEffectiveTotals(p);
      g.items.push(p);
      g.totalCycle += t.totalCycleAmount;
      g.remaining += t.remainingAmount;
    }
    return Array.from(map.values()).sort((a, b) => a.sid.localeCompare(b.sid));
  }, [filteredPayments, stationMap, stations]);

  const previewPeriods = Math.max(1, Number(form.totalPeriods) || 1);
  const previewPerAmt = Number(form.periodAmount) || 0;
  const previewTotalCycle = previewPeriods * previewPerAmt;

  const handleStationChange = (sid: string) => {
    const st = stationMap.get(sid);
    setForm((prev) => ({
      ...prev,
      stationId: sid,
      project: st ? st.short : prev.project,
    }));
  };

  const handleCycleChange = (cycle: PaymentCycleType) => {
    setForm((prev) => ({
      ...prev,
      cycle,
      totalPeriods: String(CYCLE_META[cycle].defaultPeriods),
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const perAmt = Number(form.periodAmount);
    const periods = Math.max(1, Number(form.totalPeriods) || 1);
    const st = stationMap.get(form.stationId);
    const projectName = st?.short || form.project.trim();
    if (!projectName || !form.startDate || !(perAmt > 0)) return;
    onAddPayment({
      key: `pay-${Date.now()}`,
      year: Number(form.startDate.slice(0, 4)) || new Date().getFullYear(),
      stationId: form.stationId,
      project: projectName,
      category: form.category.trim() || "屋顶租金",
      item: form.item.trim() || form.category.trim() || "合同付款",
      due: form.startDate,
      startDate: form.startDate,
      amount: perAmt,
      cycle: form.cycle,
      totalPeriods: periods,
      periodAmount: perAmt,
      totalCycleAmount: Number((perAmt * periods).toFixed(2)),
      paidPeriods: [],
      note: form.note.trim(),
      checked: false,
    });
    setShowAdd(false);
    setForm((prev) => ({ ...prev, item: "", periodAmount: "", note: "" }));
  };

  const toggleSinglePeriod = (p: PaymentItem, periodNo: number) => {
    if (!onUpdatePayment) {
      onTogglePaid(p.key);
      return;
    }
    const t = getEffectiveTotals(p);
    const set = new Set(t.paidPeriods);
    if (set.has(periodNo)) set.delete(periodNo);
    else set.add(periodNo);
    const nextPaid = Array.from(set).sort((a, b) => a - b);
    const allDone = nextPaid.length >= t.totalPeriods;
    onUpdatePayment({
      ...p,
      cycle: t.cycle,
      totalPeriods: t.totalPeriods,
      periodAmount: t.periodAmount,
      totalCycleAmount: t.totalCycleAmount,
      paidPeriods: nextPaid,
      checked: allDone,
    });
  };

  return (
    <div className="space-y-4">
      {/* 顶部汇总与筛选 */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="grid grid-cols-3 gap-4 sm:gap-8">
          <div>
            <div className="text-xs text-slate-500">完整周期合同总额</div>
            <div className="text-base sm:text-lg font-bold text-slate-900">¥ {summary.totalCycle.toLocaleString("zh-CN")}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">已付金额</div>
            <div className="text-base sm:text-lg font-bold text-emerald-700">¥ {summary.totalPaid.toLocaleString("zh-CN")}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">剩余待付金额</div>
            <div className="text-base sm:text-lg font-bold text-amber-600">¥ {summary.totalRemaining.toLocaleString("zh-CN")}</div>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={filterStationId}
            onChange={(e) => setFilterStationId(e.target.value)}
            className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
          >
            <option value="ALL">全部电站项目（{payments.length} 份合同）</option>
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} {s.short}
              </option>
            ))}
          </select>
          <button
            onClick={() => setShowAdd((v) => !v)}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            新增周期付款合同
          </button>
        </div>
      </div>

      {/* 新增周期付款表单 */}
      {showAdd && (
        <form onSubmit={handleSubmit} className="bg-white border border-teal-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="text-xs font-semibold text-teal-800 flex items-center gap-1.5">
            <CalendarClock className="w-4 h-4" />
            新建电站合同付款周期计划
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">对应电站项目（必填）</label>
              <select
                value={form.stationId}
                onChange={(e) => handleStationChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value="">-- 手动填写项目名 --</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} {s.short}（{s.capMwp.toFixed(2)} MWp）
                  </option>
                ))}
              </select>
            </div>
            {!form.stationId && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">自定义项目名称</label>
                <input
                  type="text"
                  placeholder="输入项目名称"
                  value={form.project}
                  onChange={(e) => setForm({ ...form, project: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  required
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">费用类型</label>
              <input
                type="text"
                placeholder="屋顶租金 / 运维费 / 保险费"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">付款周期</label>
              <select
                value={form.cycle}
                onChange={(e) => handleCycleChange(e.target.value as PaymentCycleType)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                {Object.entries(CYCLE_META).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">总期数（完整周期）</label>
              <input
                type="number"
                min={1}
                max={300}
                value={form.totalPeriods}
                onChange={(e) => setForm({ ...form, totalPeriods: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">每期付款金额（元，必填）</label>
              <input
                type="number"
                step="0.01"
                placeholder="如 50000"
                value={form.periodAmount}
                onChange={(e) => setForm({ ...form, periodAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">首期付款日</label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">备注说明</label>
              <input
                type="text"
                placeholder="如提前5日付款、含税6%"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="text-xs text-slate-600">
              周期预览：<span className="font-semibold text-slate-900">{CYCLE_META[form.cycle].label}</span> · 共{" "}
              <span className="font-semibold text-slate-900">{previewPeriods} 期</span> · 每期{" "}
              <span className="font-mono font-semibold text-teal-700">¥ {previewPerAmt.toLocaleString("zh-CN")}</span> ·{" "}
              完整周期总金额{" "}
              <span className="font-mono font-bold text-slate-900">¥ {previewTotalCycle.toLocaleString("zh-CN")}</span>
            </div>
            <div className="flex items-center gap-2">
              <button type="submit" className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold">
                保存合同计划
              </button>
              <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-2 rounded-xl bg-slate-100 text-slate-600 text-xs">
                取消
              </button>
            </div>
          </div>
        </form>
      )}

      {/* 按电站项目分组的合同周期列表 */}
      <div className="space-y-3">
        {groupedByStation.map((group) => (
          <div key={group.sid} className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-800">{group.title}</span>
                <span className="text-[11px] text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded-md">
                  {group.items.length} 项合同
                </span>
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-4">
                <span>完整周期总额 <strong className="font-mono text-slate-800">¥ {group.totalCycle.toLocaleString("zh-CN")}</strong></span>
                <span>待付 <strong className="font-mono text-amber-600">¥ {group.remaining.toLocaleString("zh-CN")}</strong></span>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {group.items.map((p) => {
                const t = getEffectiveTotals(p);
                const isExpanded = Boolean(expandedKeys[p.key]);
                const pct = Math.round((t.paidPeriods.length / t.totalPeriods) * 100);
                const stepMonths = CYCLE_META[t.cycle].months;
                const baseDate = p.startDate || p.due;

                return (
                  <div key={p.key} className="p-4 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`text-sm font-semibold ${t.remainingAmount === 0 ? "line-through text-slate-400" : "text-slate-900"}`}>
                            {p.category || "合同款"} · {p.item}
                          </span>
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
                            {CYCLE_META[t.cycle].label} · 共 {t.totalPeriods} 期
                          </span>
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                            已付 {t.paidPeriods.length}/{t.totalPeriods} 期
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 flex items-center gap-4 flex-wrap">
                          <span>每期：<strong className="font-mono text-slate-800">¥ {t.periodAmount.toLocaleString("zh-CN")}</strong></span>
                          <span>完整周期总额：<strong className="font-mono text-teal-800">¥ {t.totalCycleAmount.toLocaleString("zh-CN")}</strong></span>
                          <span>首期日：{baseDate}</span>
                          {p.note && <span className="text-slate-400">备注：{p.note}</span>}
                        </div>
                        <div className="w-full max-w-sm h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => setExpandedKeys((prev) => ({ ...prev, [p.key]: !isExpanded }))}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1"
                        >
                          {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          各期明细
                        </button>
                        <button
                          onClick={() => onDeletePayment(p.key)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                          title="删除"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* 展开每期付款计划明细表 */}
                    {isExpanded && (
                      <div className="mt-2 bg-slate-50/80 border border-slate-200/70 rounded-xl p-3 max-h-[260px] overflow-y-auto">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {Array.from({ length: t.totalPeriods }, (_, idx) => {
                            const periodNo = idx + 1;
                            const isPaid = t.paidPeriods.includes(periodNo);
                            const dueDate = stepMonths > 0 ? addMonths(baseDate, idx * stepMonths) : baseDate;
                            return (
                              <button
                                key={periodNo}
                                onClick={() => toggleSinglePeriod(p, periodNo)}
                                className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left transition ${
                                  isPaid
                                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                                    : "bg-white border-slate-200 hover:border-teal-300 text-slate-800"
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {isPaid ? (
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                  ) : (
                                    <Circle className="w-4 h-4 text-slate-300 shrink-0" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold">第 {periodNo} 期</div>
                                    <div className="text-[10px] text-slate-400">{dueDate}</div>
                                  </div>
                                </div>
                                <span className="font-mono text-xs font-semibold shrink-0">
                                  ¥ {t.periodAmount.toLocaleString("zh-CN")}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {!groupedByStation.length && (
          <div className="bg-white border border-slate-200/80 rounded-2xl p-8 text-center text-xs text-slate-400">
            暂无合同付款计划，请点击右上角「新增周期付款合同」绑定电站并设置付款周期
          </div>
        )}
      </div>
    </div>
  );
};
