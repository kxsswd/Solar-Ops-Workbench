import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, KeyRound, Loader2, RefreshCw, X } from "lucide-react";
import { bridgeHttpJson } from "../services/dataService";

interface Props {
  open: boolean;
  platformId: string;
  platformName: string;
  bridgeUrl: string;
  onClose: () => void;
  onSuccess: (summary?: string) => void;
}

interface CaptchaState {
  id?: string;
  status: string;
  message?: string;
  image?: string | null;
  attempt?: number;
}

export const CaptchaModal: React.FC<Props> = ({
  open,
  platformId,
  platformName,
  bridgeUrl,
  onClose,
  onSuccess,
}) => {
  const [state, setState] = useState<CaptchaState>({ status: "loading", message: "正在启动本机浏览器获取验证码…" });
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const base = (bridgeUrl || "http://127.0.0.1:18787").trim().replace(/\/+$/, "");

  const sessionId = useRef("");
  const startSession = async () => {
    sessionId.current = "";
    setCode("");
    setState({ status: "loading", message: "正在打开平台并截取图形验证码…" });
    try {
      const res = await bridgeHttpJson<any>("POST", `${base}/api/captcha/start`, { platform: platformId });
      const data = res.data;
      if (res.ok && data?.id) sessionId.current = data.id;
      if (!res.ok || !data?.ok) {
        setState({ status: "error", message: data?.error || `启动验证码会话失败 (HTTP ${res.status})` });
      }
    } catch (e: any) {
      setState({ status: "error", message: e?.message || "无法连接本机内置采集引擎（18787）" });
    }
  };

  useEffect(() => {
    if (!open || !platformId) return;
    startSession();
    let closed = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await bridgeHttpJson<CaptchaState>("GET", `${base}/api/captcha/state`);
        if (!res.ok || closed) return;
        const st = res.data;
        if (!sessionId.current || st.id !== sessionId.current) return;
        setState(st);
        if (st.status === "done") {
          window.clearInterval(timer);
          closed = true;
          onSuccess(st.message);
          window.setTimeout(() => onClose(), 700);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 900);

    return () => {
      closed = true;
      window.clearInterval(timer);
    };
  }, [open, platformId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed || !state.id) return;
    setSubmitting(true);
    try {
      const res = await bridgeHttpJson<any>("POST", `${base}/api/captcha/answer`, { id: state.id, code: trimmed });
      if (!res.ok || !res.data?.ok) {
        setState((prev) => ({
          ...prev,
          status: "wrong",
          message: res.data?.error || `提交验证码失败 (HTTP ${res.status})，请重试`,
        }));
        return;
      }
      setCode("");
      setState((prev) => ({
        ...prev,
        status: "verifying",
        message: `已提交验证码「${trimmed}」，正在登录并抓取数据…`,
      }));
    } catch (err: any) {
      setState((prev) => ({
        ...prev,
        status: "error",
        message: err?.message || "提交验证码失败，无法连接本机采集引擎",
      }));
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const isBusy = state.status === "loading" || state.status === "verifying" || state.status === "finishing";
  const isWrong = state.status === "wrong";
  const isError = state.status === "error";
  const isDone = state.status === "done";

  const bannerCls = isDone
    ? "text-emerald-800 bg-emerald-50 border-emerald-200"
    : isError
    ? "text-rose-800 bg-rose-50 border-rose-200"
    : isWrong
    ? "text-amber-800 bg-amber-50 border-amber-200"
    : "text-slate-700 bg-slate-50 border-slate-200/80";

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-bold text-slate-900">{platformName} · 图形验证码采集</h3>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className={`text-xs border rounded-xl p-3 flex items-start gap-2 ${bannerCls}`}>
            {isBusy && <Loader2 className="w-4 h-4 text-teal-600 animate-spin shrink-0 mt-0.5" />}
            {(isWrong || isError) && <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
            {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
            <span className="leading-relaxed">{state.message || "等待平台响应…"}</span>
          </div>

          {state.image && !isDone && (
            <div className="flex flex-col items-center gap-3">
              <img
                src={state.image}
                alt="图形验证码"
                className="max-h-24 rounded-lg border border-slate-200 bg-white p-1"
              />
              <form onSubmit={handleSubmit} className="w-full flex gap-2">
                <input
                  type="text"
                  autoFocus
                  disabled={submitting || isBusy}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="请输入图中的验证码字符"
                  className="flex-1 text-sm border border-slate-300 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={submitting || isBusy || !code.trim()}
                  className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                >
                  {isBusy ? "验证中…" : "提交"}
                </button>
              </form>
            </div>
          )}

          {(isError || isWrong) && (
            <button
              type="button"
              onClick={startSession}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              重新打开并获取新验证码
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
