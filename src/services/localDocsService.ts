import { LocalDocFile, StationRow } from "../types/solar";
import { supportsLocalDocsLibrary } from "../utils/platform";

export interface ScanDocsResponse {
  rootPath: string;
  scannedAt: string;
  totalFiles: number;
  matchedFiles: number;
  files: LocalDocFile[];
}

export async function pickLocalDocsFolder(): Promise<string | null> {
  if (!supportsLocalDocsLibrary()) {
    throw new Error("仅 Windows 桌面版支持选取本地资料库文件夹");
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: true,
    multiple: false,
    title: "选择电站资料库文件夹（可添加多个目录）",
  });
  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

export function applyManualFolderBindings(
  files: LocalDocFile[],
  bindings?: Record<string, string>
): LocalDocFile[] {
  if (!bindings || !Object.keys(bindings).length) return files;
  return files.map((f) => {
    const mapped = bindings[f.sid];
    if (mapped) {
      return { ...f, sid: mapped, matchType: "manual" };
    }
    return f;
  });
}

export async function scanLocalDocsFolders(
  rootPaths: string[],
  stations: StationRow[],
  bindings?: Record<string, string>
): Promise<ScanDocsResponse> {
  if (!supportsLocalDocsLibrary()) {
    throw new Error("仅 Windows 桌面版支持扫描本地资料库");
  }
  const cleanRoots = Array.from(new Set(rootPaths.map((p) => p.trim()).filter(Boolean)));
  if (!cleanRoots.length) {
    throw new Error("请先添加至少一个本地资料库文件夹");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const hints = stations.map((s) => ({
    id: s.id,
    short: s.short,
    full: s.full,
    project_company: s.projectCompany || "",
    owner: s.owner || "",
  }));
  const res = await invoke<ScanDocsResponse>("scan_docs_folders", {
    rootPaths: cleanRoots,
    stations: hints,
  });
  return {
    ...res,
    files: applyManualFolderBindings(res.files, bindings),
  };
}

export async function scanLocalDocsFolder(
  rootPath: string,
  stations: StationRow[],
  bindings?: Record<string, string>
): Promise<ScanDocsResponse> {
  return scanLocalDocsFolders([rootPath], stations, bindings);
}

export async function openLocalDocFile(absPath: string): Promise<void> {
  if (!supportsLocalDocsLibrary()) return;
  const { openPath } = await import("@tauri-apps/plugin-opener");
  await openPath(absPath);
}

export async function revealLocalDocInExplorer(absPath: string): Promise<void> {
  if (!supportsLocalDocsLibrary()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("reveal_in_explorer", { path: absPath });
}
