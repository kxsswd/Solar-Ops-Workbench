import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ITERATIONS = 100000;

export function encryptJsonPayload(dataObj, passphrase) {
  if (!passphrase || passphrase.length < 4) {
    throw new Error("加密口令至少需要 4 位字符");
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(passphrase, salt, ITERATIONS, 32, "sha256");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(dataObj), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Web Crypto API AES-GCM expects ciphertext + 16-byte authTag concatenated
  const combined = Buffer.concat([encrypted, authTag]);

  return {
    v: 1,
    alg: "PBKDF2-AES-256-GCM",
    iter: ITERATIONS,
    updatedAt: new Date().toISOString(),
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ct: combined.toString("base64"),
  };
}

// CLI usage: node encrypt-publish.mjs --input data/snapshot.json --output /tmp/live-snapshot.enc.json
if (process.argv[1] && process.argv[1].endsWith("encrypt-publish.mjs")) {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const inputPath = getArg("--input", path.join(process.cwd(), "data", "snapshot.json"));
  const outputPath = getArg("--output", path.join(process.cwd(), "data", "live-snapshot.enc.json"));
  const passphrase = process.env.SOLAR_ENCRYPT_PASSPHRASE || getArg("--passphrase", "");

  if (!fs.existsSync(inputPath)) {
    console.error(`[encrypt-publish] 输入文件不存在: ${inputPath}`);
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  const envelope = encryptJsonPayload(raw, passphrase);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(envelope, null, 2), "utf8");
  console.log(`[encrypt-publish] 已生成加密快照: ${outputPath} (${Buffer.byteLength(envelope.ct, "base64")} bytes)`);
}
