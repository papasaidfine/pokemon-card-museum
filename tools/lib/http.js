// Polite HTTP helpers: bounded concurrency, retries with backoff, atomic writes.

import { createHash } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const USER_AGENT = 'pokemon-card-museum/0.1 (personal offline archive)';

/** Errors that will not succeed on retry (e.g. 404). */
export class PermanentError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {string} url
 * @param {{retries?: number, timeoutMs?: number, method?: string}} [options]
 * @returns {Promise<Response>}
 */
export async function fetchWithRetry(url, { retries = 4, timeoutMs = 60_000, method = 'GET' } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(Math.min(30_000, 1000 * 2 ** (attempt - 1)));
    try {
      const response = await fetch(url, {
        method,
        headers: { 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return response;
      await response.body?.cancel();
      const error = new Error(`HTTP ${response.status} for ${url}`);
      // 4xx other than "slow down" means the resource is not there; do not hammer.
      if (response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status)) {
        throw new PermanentError(error.message);
      }
      lastError = error;
    } catch (error) {
      if (error instanceof PermanentError) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

export async function fetchJson(url, options) {
  return (await fetchWithRetry(url, options)).json();
}

export async function fetchBuffer(url, options) {
  return Buffer.from(await (await fetchWithRetry(url, options)).arrayBuffer());
}

/** Content-Length of a remote file, or null when the server does not say. */
export async function remoteSize(url) {
  const response = await fetchWithRetry(url, { method: 'HEAD', retries: 2 });
  const length = Number(response.headers.get('content-length'));
  return Number.isFinite(length) && length > 0 ? length : null;
}

export async function fileSize(file) {
  try {
    return (await stat(file)).size;
  } catch {
    return null;
  }
}

/** Write via a temp file + rename so an interrupted run never leaves a truncated file. */
export async function writeAtomic(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.part`;
  await writeFile(temp, data);
  await rename(temp, file);
}

/**
 * Download `url` to `file` unless a non-empty file is already there.
 * `standIns` holds the SHA-256 of pictures a host sends, with status 200, in place of a
 * file it does not have; receiving one counts as the file not being there.
 * @param {string} url
 * @param {string} file
 * @param {{retries?: number, timeoutMs?: number, standIns?: Set<string>}} [options]
 * @returns {Promise<{skipped: boolean, bytes: number, sha256?: string}>}
 */
export async function download(url, file, options) {
  const existing = await fileSize(file);
  if (existing) return { skipped: true, bytes: existing };
  await rm(`${file}.part`, { force: true });
  const data = await fetchBuffer(url, options);
  if (data.length === 0) throw new Error(`Empty response for ${url}`);
  const hash = sha256(data);
  if (options?.standIns?.has(hash)) throw new PermanentError(`Only a stand-in picture at ${url}`);
  await writeAtomic(file, data);
  return { skipped: false, bytes: data.length, sha256: hash };
}

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Run `worker` over `items` with at most `concurrency` in flight.
 * Worker errors are the worker's job to handle; a throw aborts the pool.
 */
export async function runPool(items, concurrency, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}
