import { DocMeta, LocalDocFile, StationRow } from "../types/solar";

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true;
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) ni++;
  }
  return ni === needle.length;
}

function tokenScore(token: string, nameLower: string, fullText: string): number {
  if (!token) return 0;
  if (nameLower === token) return 120;
  if (nameLower.startsWith(token)) return 95;
  if (nameLower.includes(token)) return 75;
  if (fullText.includes(token)) return 55;
  if (token.length >= 2 && isSubsequence(token, nameLower)) return 38;
  if (token.length >= 2 && isSubsequence(token, fullText)) return 24;
  return 0;
}

/**
 * 多维度本地资料模糊匹配评分：
 * - 支持空格分隔多关键词（如「越仙 合同 pdf」）
 * - 支持乱序匹配、跨字段匹配（文件名 / 路径 / 电站简称 / 业主 / 资料类别 / 后缀）
 * - 支持字符子序列容错（如「并网图」命中「并网电气主接线竣工图.pdf」）
 */
export function scoreLocalDocFuzzy(
  file: LocalDocFile,
  query: string,
  station?: StationRow,
  docMeta?: DocMeta
): number {
  const clean = query.trim().toLowerCase();
  if (!clean) return 1;

  const tokens = clean.split(/[\s,，、/\\]+/).filter(Boolean);
  if (!tokens.length) return 1;

  const nameLower = `${file.name || ""}`.toLowerCase();
  const fullText = [
    file.name,
    file.sub,
    file.relPath,
    file.ext,
    file.sid,
    file.code,
    station?.id || "",
    station?.short || "",
    station?.full || "",
    station?.owner || "",
    station?.projectCompany || "",
    docMeta?.name || "",
  ]
    .join(" ")
    .toLowerCase();

  let total = 0;
  for (const tk of tokens) {
    const sc = tokenScore(tk, nameLower, fullText);
    if (sc <= 0) return 0;
    total += sc;
  }
  return total;
}

export function filterAndSortDocsFuzzy(
  files: LocalDocFile[],
  query: string,
  stationMap: Map<string, StationRow>,
  docMetaMap: Map<string, DocMeta>
): LocalDocFile[] {
  const clean = query.trim();
  if (!clean) return files;
  const scored: Array<{ file: LocalDocFile; score: number }> = [];
  for (const f of files) {
    const sc = scoreLocalDocFuzzy(f, clean, stationMap.get(f.sid), docMetaMap.get(f.code));
    if (sc > 0) scored.push({ file: f, score: sc });
  }
  scored.sort((a, b) => b.score - a.score || a.file.name.localeCompare(b.file.name));
  return scored.map((x) => x.file);
}
