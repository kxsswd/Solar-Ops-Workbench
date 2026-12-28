import type { PowerSamplePoint, StationRow } from "../types/solar";

function canonical(s: string) {
  return s.toLowerCase().replace(/\d+(?:\.\d+)?\s*(?:mwp|kwp|mw|kw)/g, "")
    .replace(/[\s（）()[\]【】\-_.·]/g, "")
    .replace(/分布式光伏发电项目|分布式光伏电站|光伏发电项目|光伏电站|有限公司/g, "");
}

// Never assign a shared alias to the first station in a list.
export function stationResolver(stations: StationRow[]) {
  const ids = new Set(stations.map(s => s.id));
  const aliases = new Map<string, string | null>();
  const add = (key: string, id: string) => {
    if (key) aliases.set(key, aliases.has(key) && aliases.get(key) !== id ? null : id);
  };
  for (const st of stations) {
    for (const p of st.platforms || []) {
      for (const n of [p.platName, ...(p.aliases || [])]) if (n) {
        add(p.id + "::" + n, st.id);
        add(n, st.id);
        add(canonical(n), st.id);
      }
    }
    for (const name of [st.short, st.full, ...(st.platforms || []).map(p => p.platName)]) {
      if (name) { add(name, st.id); add(canonical(name), st.id); }
    }
  }
  return (key: string) => ids.has(key) ? key : aliases.has(key) ? aliases.get(key) :
    key.includes("::") ? null : aliases.get(canonical(key));
}

export function stationPoints(station: StationRow, samples: PowerSamplePoint[], range: "today" | "7d" | "all", today: string) {
  const cutoff = Date.now() - 7 * 86400000;
  const inRange = (t: string, ts: number) => range === "today" ? t.startsWith(today) : range === "all" || ts >= cutoff;
  const points = samples.flatMap(pt => {
    const value = pt.stations?.[station.id];
    if (!inRange(pt.t, pt.ts) || !Number.isFinite(value)) return [];
    return [{ label: pt.t.slice(range === "today" ? 11 : 5, 16), fullLabel: pt.t, value }];
  });
  if (points.length || !station.sampledAt || station.powerMissing || !Number.isFinite(station.powerKw)) return points;
  const d = new Date(station.sampledAt);
  if (!Number.isFinite(d.getTime())) return [];
  const pad = (n: number) => String(n).padStart(2, "0");
  const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
  const t = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-") + " " + hm;
  return inRange(t, d.getTime()) ? [{ label: hm, fullLabel: t + "（最近实采）", value: station.powerKw }] : [];
}
