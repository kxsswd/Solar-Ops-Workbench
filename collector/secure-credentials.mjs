import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = process.env.SOLAR_DATA_DIR || __dirname;
const LOCAL_CRED_FILE = path.join(WORK_DIR, "data", "credentials.local.json");

export function loadCredentials() {
  if (process.env.SOLAR_CREDENTIALS_JSON) {
    try {
      const parsed = JSON.parse(process.env.SOLAR_CREDENTIALS_JSON);
      return { platforms: parsed.platforms || parsed };
    } catch (e) {
      throw new Error(`SOLAR_CREDENTIALS_JSON 解析失败: ${e.message}`);
    }
  }

  if (fs.existsSync(LOCAL_CRED_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_CRED_FILE, "utf8"));
    return { platforms: parsed.platforms || parsed };
  }

  return { platforms: {} };
}

export function saveLocalCredentials(platformsMap) {
  fs.mkdirSync(path.dirname(LOCAL_CRED_FILE), { recursive: true });
  fs.writeFileSync(
    LOCAL_CRED_FILE,
    JSON.stringify({ updatedAt: new Date().toISOString(), platforms: platformsMap }, null, 2),
    "utf8"
  );
  return LOCAL_CRED_FILE;
}
