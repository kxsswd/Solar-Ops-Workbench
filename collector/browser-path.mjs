import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = process.env.SOLAR_DATA_DIR || __dirname;
const TMP_DIR = path.join(WORK_DIR, "tmp");
try {
  mkdirSync(TMP_DIR, { recursive: true });
} catch {}

if (process.platform === "win32") {
  process.env.TEMP = TMP_DIR;
  process.env.TMP = TMP_DIR;
}

const localAppData = process.env.LOCALAPPDATA || "";
const programFiles = process.env.ProgramFiles || "C:/Program Files";
const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)";

const candidates =
  process.platform === "win32"
    ? [
        process.env.SOLAR_BROWSER,
        process.env.CHROME_PATH,
        localAppData && path.join(localAppData, "Google/Chrome/Application/chrome.exe"),
        localAppData && path.join(localAppData, "Microsoft/Edge/Application/msedge.exe"),
        path.join(programFiles, "Google/Chrome/Application/chrome.exe"),
        path.join(programFilesX86, "Google/Chrome/Application/chrome.exe"),
        path.join(programFilesX86, "Microsoft/Edge/Application/msedge.exe"),
        path.join(programFiles, "Microsoft/Edge/Application/msedge.exe"),
      ]
    : [
        process.env.SOLAR_BROWSER,
        process.env.CHROME_PATH,
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
      ];

export const BROWSER_PATH = candidates.find((c) => c && existsSync(c)) || undefined;
