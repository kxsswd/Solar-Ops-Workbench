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
    title: "选择电站资料库根目录（如：资料库）",
  });
  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

export async function scanLocalDocsFolder(
  rootPath: string,
  stations: StationRow[]
): Promise<ScanDocsResponse> {
  if (!supportsLocalDocsLibrary()) {
    throw new Error("仅 Windows 桌面版支持扫描本地资料库");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const hints = stations.map((s) => ({ id: s.id, short: s.short, full: s.full }));
  return invoke<ScanDocsResponse>("scan_docs_folder", { rootPath, stations: hints });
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
