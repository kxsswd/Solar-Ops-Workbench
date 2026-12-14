import { AppSettings, EncryptedEnvelope } from "../types/solar";
import { decryptJson, encryptJson, isEncryptedEnvelope } from "./crypto";

function buildRawUrl(settings: AppSettings, filePath: string): string {
  const cleanFile = filePath.replace(/^\/+/, "");
  if (settings.githubOwner && settings.githubRepo) {
    const raw = `https://raw.githubusercontent.com/${settings.githubOwner}/${settings.githubRepo}/${settings.githubBranch || "data"}/${cleanFile}`;
    const prefix = settings.githubProxyPrefix.trim().replace(/\/+$/, "");
    return prefix ? `${prefix}/${raw}` : raw;
  }
  return `./data/${cleanFile}`;
}

export async function fetchGitHubEncryptedJson<T>(settings: AppSettings, fileName: string): Promise<T | null> {
  const url = `${buildRawUrl(settings, fileName)}?t=${Date.now()}`;
  const res = await fetch(url, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`拉取 ${fileName} 失败 (HTTP ${res.status})`);
  const body = await res.json();
  if (isEncryptedEnvelope(body)) {
    return decryptJson<T>(body, settings.encryptPassphrase);
  }
  return body as T;
}

/**
 * Windows 端一键将加密后的台账或运行快照推送至 GitHub 仓库的 data 分支，
 * Android 与 iOS 网页版刷新即可获取最新数据。
 */
export async function pushEncryptedToGitHub(
  settings: AppSettings,
  fileName: string,
  payload: unknown,
  commitMessage: string
): Promise<{ htmlUrl: string }> {
  if (!settings.githubOwner || !settings.githubRepo) {
    throw new Error("请先在「设置」中填写 GitHub 用户名与仓库名");
  }
  if (!settings.githubToken) {
    throw new Error("请先在「设置」中填写本地 GitHub Personal Access Token (contents:write)");
  }
  if (!settings.encryptPassphrase || settings.encryptPassphrase.length < 4) {
    throw new Error("公开仓库推送前必须设置至少 4 位的「数据加密口令」");
  }

  const envelope: EncryptedEnvelope = await encryptJson(payload, settings.encryptPassphrase);
  const contentText = JSON.stringify(envelope, null, 2);
  const bytes = new TextEncoder().encode(contentText);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const contentBase64 = btoa(bin);

  const branch = settings.githubBranch || "data";
  const apiUrl = `https://api.github.com/repos/${settings.githubOwner}/${settings.githubRepo}/contents/${fileName}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${settings.githubToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
  };

  let existingSha: string | undefined;
  const checkRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
  if (checkRes.ok) {
    const existing = await checkRes.json();
    existingSha = existing.sha;
  }

  const putRes = await fetch(apiUrl, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      message: commitMessage,
      content: contentBase64,
      branch,
      sha: existingSha,
    }),
  });

  if (!putRes.ok) {
    const errBody = await putRes.json().catch(() => ({}));
    throw new Error(errBody.message || `GitHub 推送失败 (HTTP ${putRes.status})`);
  }
  const result = await putRes.json();
  return { htmlUrl: result?.content?.html_url || "" };
}

export function downloadEncryptedJsonFile(envelope: EncryptedEnvelope, filename: string): void {
  const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
