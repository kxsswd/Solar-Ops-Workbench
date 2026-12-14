import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorker } from 'tesseract.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LANG_PATH = path.join(ROOT, 'ocr-data');
const CACHE_PATH = path.join(ROOT, 'data', 'ocr-cache');

let workerPromise = null;

async function getWorker() {
  if (!workerPromise) {
    workerPromise = createWorker('eng', 1, {
      langPath: LANG_PATH,
      cachePath: CACHE_PATH,
      gzip: false,
      logger: () => {},
      errorHandler: () => {},
    });
  }
  return workerPromise;
}

function cleanText(value) {
  return String(value || '')
    .replace(/[^0-9A-Za-z]/g, '')
    .trim();
}

/**
 * Recognize a captcha data URL locally with Tesseract.
 * Returns { text, confidence, ok } and never throws.
 */
export async function recognizeCaptchaDataUrl(dataUrl, platform = '') {
  try {
    const comma = String(dataUrl).indexOf(',');
    if (comma < 0) return { ok: false, text: '', confidence: 0, error: 'invalid image' };
    const buffer = Buffer.from(String(dataUrl).slice(comma + 1), 'base64');
    const worker = await getWorker();
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
      tessedit_pageseg_mode: '7',
      user_defined_dpi: '300',
    });
    const { data } = await worker.recognize(buffer);
    const text = cleanText(data.text);
    const confidence = Number(data.confidence) || 0;
    const expected = platform === 'greenpower' ? 4 : 5;
    const ok = text.length >= 4 && text.length <= 6 && /^[0-9A-Za-z]+$/.test(text);
    return { ok, text, confidence, raw: data.text || '', expected };
  } catch (error) {
    return { ok: false, text: '', confidence: 0, error: error.message || String(error) };
  }
}

export async function closeOcr() {
  if (!workerPromise) return;
  try {
    const worker = await workerPromise;
    await worker.terminate();
  } catch {}
  workerPromise = null;
}
