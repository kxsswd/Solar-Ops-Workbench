import fs from "node:fs";

export function createSchedule(file, clock = Date.now) {
  let state = { minutes: 0, nextAt: null, lastAt: null, midnight: "", lastError: null };
  const allowed = [0, 15, 30, 60];
  if (fs.existsSync(file)) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!allowed.includes(saved.minutes)) throw new Error();
      state = { ...state, ...saved };
      if (state.minutes && !Number.isFinite(state.nextAt)) state.nextAt = clock() + state.minutes * 60000;
    } catch { state.lastError = "定时配置损坏，请重新保存设置"; }
  }
  function persist(patch) {
    const next = { ...state, ...patch };
    fs.writeFileSync(file + ".tmp", JSON.stringify(next), "utf8");
    fs.renameSync(file + ".tmp", file);
    state = next;
  }
  return {
    get: () => ({ ...state }),
    configure(minutes) {
      if (!allowed.includes(minutes)) throw new Error("采集间隔仅支持 0、15、30、60 分钟");
      if (minutes !== state.minutes) persist({ minutes, nextAt: minutes ? clock() + minutes * 60000 : null });
    },
    finish(error) { persist({ lastError: error || null }); },
    tick(busy, launch) {
      if (busy) return;
      const now = clock();
      const d = new Date(now);
      const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
      const midnight = d.getHours() === 0 && d.getMinutes() <= 5 && state.midnight !== day;
      const due = state.minutes > 0 && now >= state.nextAt;
      if (!due && !midnight) return;
      // A full run already includes WE. After sleep run once, never replay missed samples.
      const patch = midnight ? { midnight: day } : {};
      if (due) Object.assign(patch, { lastAt: now, nextAt: now + state.minutes * 60000 });
      persist(patch);
      launch(due ? null : ["we-goodwe"]);
    },
  };
}
