import React, { useState } from "react";
import { CheckCircle2, Circle, Plus, Trash2 } from "lucide-react";
import { PaymentItem, StationRow } from "../types/solar";

interface Props {
  payments: PaymentItem[];
  stations: StationRow[];
  onTogglePaid: (key: string) => void;
  onAddPayment: (item: PaymentItem) => void;
  onDeletePayment: (key: string) => void;
}

export const FinanceView: React.FC<Props> = ({
  payments,
  stations,
  onTogglePaid,
  onAddPayment,
  onDeletePayment,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({
    stationId: stations[0]?.id || "",
    project: stations[0]?.short || "",
    category: "屋顶租金",
    item: "",
    due: new Date().toISOString().slice(0, 10),
    amount: "",
    note: "",
  });

  const totalAmount = payments.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  const unpaidAmount = payments.filter((p) => !p.checked).reduce((a, p) => a + (Number(p.amount) || 0), 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(form.amount);
    if (!form.project.trim() || !form.due || !(amt > 0)) return;
    onAddPayment({
      key: `pay-${Date.now()}`,
      year: Number(form.due.slice(0, 4)) || new Date().getFullYear(),
      stationId: form.stationId,
      project: form.project.trim(),
      category: form.category.trim() || "租金",
      item: form.item.trim() || form.category,
      due: form.due,
      amount: amt,
      note: form.note.trim(),
      checked: false,
    });
    setShowAdd(false);
    setForm({ ...form, item: "", amount: "", note: "" });
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-6">
          <div>
            <div className="text-xs text-slate-500">计划总金额</div>
            <div className="text-lg font-bold text-slate-900">¥ {totalAmount.toLocaleString("zh-CN")}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">待付金额</div>
            <div className="text-lg font-bold text-amber-600">¥ {unpaidAmount.toLocaleString("zh-CN")}</div>
          </div>
        </div>
        <button
          onClick={() => setShowAdd((v) => !v)}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          新增付款计划
        </button>
      </div>

      {showAdd && (
        <form onSubmit={handleSubmit} className="bg-white border border-teal-200 rounded-2xl p-4 shadow-xs grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="项目名称（必填）"
            value={form.project}
            onChange={(e) => setForm({ ...form, project: e.target.value })}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl"
            required
          />
          <input
            type="text"
            placeholder="费用类型（如屋顶租金）"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl"
          />
          <input
            type="date"
            value={form.due}
            onChange={(e) => setForm({ ...form, due: e.target.value })}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl"
            required
          />
          <input
            type="number"
            placeholder="金额（元，必填）"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl"
            required
          />
          <input
            type="text"
            placeholder="备注（如到期前3日）"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl"
          />
          <div className="flex items-center gap-2">
            <button type="submit" className="flex-1 py-2 rounded-xl bg-teal-700 text-white text-xs font-medium">
              保存计划
            </button>
            <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-2 rounded-xl bg-slate-100 text-slate-600 text-xs">
              取消
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs divide-y divide-slate-100">
        {payments.map((p) => (
          <div key={p.key} className="p-4 flex items-center justify-between gap-3">
            <button onClick={() => onTogglePaid(p.key)} className="flex items-start gap-3 text-left flex-1 min-w-0">
              {p.checked ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-5 h-5 text-slate-300 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className={`text-sm font-semibold ${p.checked ? "line-through text-slate-400" : "text-slate-900"}`}>
                  {p.project} · {p.item}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  到期日：{p.due} {p.note ? `· ${p.note}` : ""}
                </div>
              </div>
            </button>
            <div className="flex items-center gap-3 shrink-0">
              <span className="font-mono text-sm font-bold text-slate-800">¥ {Number(p.amount).toLocaleString("zh-CN")}</span>
              <button
                onClick={() => onDeletePayment(p.key)}
                className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                title="删除"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
        {!payments.length && <div className="p-8 text-center text-xs text-slate-400">暂无合同付款计划</div>}
      </div>
    </div>
  );
};
