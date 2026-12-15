import * as XLSX from "xlsx";
import { PV_PLATFORMS } from "../data/platforms";
import { PlatformCredential } from "../types/solar";

const HEADERS = ["平台ID", "平台名称", "登录账号", "登录密码", "平台类型", "备注"];

/**
 * 下载标准 9 平台密码本 Excel 模板（.xlsx）
 */
export function downloadPasswordBookTemplate(): void {
  const rows = PV_PLATFORMS.map((p) => ({
    平台ID: p.id,
    平台名称: p.name,
    登录账号: "",
    登录密码: "",
    平台类型: p.needsCaptcha ? "验证码平台" : "直连平台",
    备注: p.desc,
  }));

  const ws = XLSX.utils.json_to_sheet(rows, { header: HEADERS });
  ws["!cols"] = [
    { wch: 15 },
    { wch: 22 },
    { wch: 24 },
    { wch: 22 },
    { wch: 14 },
    { wch: 24 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "光伏平台密码本");
  XLSX.writeFile(wb, "光伏平台密码本模板.xlsx");
}

/**
 * 导出当前本机已填账号密码为本地 Excel 备份
 */
export function exportPasswordBookExcel(creds: Record<string, PlatformCredential>): void {
  const rows = PV_PLATFORMS.map((p) => ({
    平台ID: p.id,
    平台名称: p.name,
    登录账号: creds[p.id]?.username || "",
    登录密码: creds[p.id]?.password || "",
    平台类型: p.needsCaptcha ? "验证码平台" : "直连平台",
    备注: creds[p.id]?.note || p.desc,
  }));

  const ws = XLSX.utils.json_to_sheet(rows, { header: HEADERS });
  ws["!cols"] = [
    { wch: 15 },
    { wch: 22 },
    { wch: 24 },
    { wch: 22 },
    { wch: 14 },
    { wch: 24 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "光伏平台密码本");
  const dateStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `光伏平台密码本-本机备份-${dateStr}.xlsx`);
}

function resolvePlatformId(rawId: string, rawName: string): string | null {
  const idClean = String(rawId || "").trim().toLowerCase();
  if (idClean && PV_PLATFORMS.some((p) => p.id === idClean)) return idClean;

  const nameClean = String(rawName || "").trim().toLowerCase();
  if (!nameClean) return null;

  for (const p of PV_PLATFORMS) {
    if (
      p.name.toLowerCase() === nameClean ||
      p.short.toLowerCase() === nameClean ||
      nameClean.includes(p.short.toLowerCase()) ||
      p.name.toLowerCase().includes(nameClean)
    ) {
      return p.id;
    }
  }
  if (nameClean.includes("we")) return "we-goodwe";
  if (nameClean.includes("华鹰") || nameClean.includes("green")) return "greenpower";
  if (nameClean.includes("智慧")) return "zhihui";
  return null;
}

/**
 * 导入密码本文件（支持 .xlsx / .xls / .json）
 */
export async function parsePasswordBookFile(
  file: File
): Promise<{ credentials: Record<string, PlatformCredential>; matchedCount: number }> {
  const lowerName = file.name.toLowerCase();

  // 1. JSON 密码本
  if (lowerName.endsWith(".json")) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const source = parsed?.platforms || parsed || {};
    const out: Record<string, PlatformCredential> = {};
    let matchedCount = 0;

    for (const [k, v] of Object.entries(source)) {
      const pid = resolvePlatformId(k, (v as any)?.name || "");
      if (!pid || !v || typeof v !== "object") continue;
      const username = String((v as any).username ?? (v as any).account ?? "").trim();
      const password = String((v as any).password ?? (v as any).pwd ?? "").trim();
      if (username || password) {
        out[pid] = { username, password };
        matchedCount += 1;
      }
    }
    if (matchedCount === 0) {
      throw new Error("未在 JSON 中识别到有效的平台账号密码");
    }
    return { credentials: out, matchedCount };
  }

  // 2. Excel (.xlsx / .xls) 密码本
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  if (!firstSheet) throw new Error("Excel 文件中没有可用的工作表");

  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(firstSheet, { defval: "" });
  const out: Record<string, PlatformCredential> = {};
  let matchedCount = 0;

  for (const row of rows) {
    const rawId = row["平台ID"] ?? row["平台id"] ?? row["id"] ?? row["platform"] ?? "";
    const rawName = row["平台名称"] ?? row["平台"] ?? row["名称"] ?? row["name"] ?? "";
    const pid = resolvePlatformId(String(rawId), String(rawName));
    if (!pid) continue;

    const username = String(
      row["登录账号"] ?? row["账号"] ?? row["用户名"] ?? row["username"] ?? row["account"] ?? ""
    ).trim();
    const password = String(
      row["登录密码"] ?? row["密码"] ?? row["password"] ?? row["pwd"] ?? ""
    ).trim();

    if (username || password) {
      out[pid] = { username, password };
      matchedCount += 1;
    }
  }

  if (matchedCount === 0) {
    throw new Error("未在 Excel 中识别到有效的平台账号密码，请使用「下载密码本模板」填写后再导入");
  }
  return { credentials: out, matchedCount };
}
