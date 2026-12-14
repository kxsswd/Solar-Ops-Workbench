import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_CRED_FILE = path.join(__dirname, "data", "credentials.local.json");

/**
 * 凭据加载优先级：
 * 1. 环境变量 SOLAR_CREDENTIALS_JSON（GitHub Actions Secrets 或服务器环境变量）
 * 2. 本地 collector/data/credentials.local.json（已加入 .gitignore，由 Windows 端设置页写入，绝不入库）
 */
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
