// Downloads card assets and derives thumbnails / foils / masks from them.
// Everything is idempotent: files already on disk are never fetched again, so
// an interrupted run resumes where it stopped and a re-run only adds new cards.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CARD_BACK, cardDownloads, STAND_IN_IMAGES } from './catalog.js';
import { download, fileSize, PermanentError, remoteSize, runPool, sha256, writeAtomic } from './http.js';
import { readJson } from './metadata.js';
import { makeThumbnail, processSvTexture, processSwshTexture } from './textures.js';

const manifestPath = (assetsDir, lang, setId) => path.join(assetsDir, 'manifests', lang, `${setId}.json`);

export async function readManifest(assetsDir, lang, setId) {
  return readJson(manifestPath(assetsDir, lang, setId), { setId, lang, files: {}, errors: {} });
}

/** Derived files (thumbnail, foil, mask) a card should have, given what was downloaded. */
export function derivedFiles(card) {
  const files = [{ kind: 'thumbnail', path: card.thumb, from: card.front.path }];
  for (const variant of card.variants) {
    if (!variant.foil) continue;
    files.push({ kind: 'foil', path: variant.foil, variant });
    files.push({ kind: 'mask', path: variant.mask, variant });
  }
  return files;
}

async function buildDerived(assetsDir, card) {
  const abs = (relative) => path.join(assetsDir, relative);

  if (!(await fileSize(abs(card.thumb))) && (await fileSize(abs(card.front.path)))) {
    await writeAtomic(abs(card.thumb), await makeThumbnail(await readFile(abs(card.front.path))));
  }

  for (const variant of card.variants) {
    if (!variant.foil) continue;
    if ((await fileSize(abs(variant.foil))) && (await fileSize(abs(variant.mask)))) continue;
    const rawFoil = variant.textures.foil && abs(variant.textures.foil.path);
    if (!rawFoil || !(await fileSize(rawFoil))) continue;

    if (variant.engine === 'swsh') {
      const { foil, mask } = await processSwshTexture(await readFile(rawFoil));
      await writeAtomic(abs(variant.foil), foil);
      await writeAtomic(abs(variant.mask), mask);
    } else {
      // The 151 engine masks with the foil texture and, for etched rarities,
      // shines through the higher-resolution etch texture.
      const rawEtch = variant.useEtch && abs(variant.textures.etch.path);
      const shine = rawEtch && (await fileSize(rawEtch)) ? rawEtch : rawFoil;
      const mask = await processSvTexture(await readFile(rawFoil));
      await writeAtomic(abs(variant.mask), mask);
      await writeAtomic(abs(variant.foil), shine === rawFoil ? mask : await processSvTexture(await readFile(shine)));
    }
  }
}

/**
 * @param {string} assetsDir
 * @param {{sets: object[], cards: object[]}} selection
 * @param {{concurrency?: number, retries?: number, standIns?: Set<string>, log?: (line: string) => void, progress?: (state: object) => void, signal?: AbortSignal}} [options]
 *   Aborting `signal` ends the run after the cards in flight; what was fetched stays, and the next run resumes.
 */
export async function fetchAssets(assetsDir, selection, { concurrency = 4, retries, standIns = STAND_IN_IMAGES, log = console.log, progress, signal } = {}) {
  const httpOptions = retries === undefined ? { standIns } : { retries, standIns };
  const totals = { downloaded: 0, skipped: 0, failed: 0, bytes: 0, cards: selection.cards.length, done: 0 };

  try {
    await download(CARD_BACK.url, path.join(assetsDir, CARD_BACK.path), httpOptions);
  } catch (error) {
    log(`  ! card back: ${error.message}`);
  }

  for (const set of selection.sets) {
    if (signal?.aborted) break;
    const manifest = await readManifest(assetsDir, set.lang, set.id);
    manifest.errors = {};

    const fetchOne = async (file) => {
      const target = path.join(assetsDir, file.path);
      let source = file.url;
      try {
        let result;
        try {
          result = await download(source, target, httpOptions);
        } catch (error) {
          // Only a definite "not there" switches hosts. A file is never fetched twice, so
          // falling back on a passing outage would keep the lesser copy for good.
          if (!file.fallbackUrl || !(error instanceof PermanentError)) throw error;
          source = file.fallbackUrl;
          result = await download(source, target, httpOptions);
        }
        if (result.skipped) {
          totals.skipped++;
        } else {
          totals.downloaded++;
          totals.bytes += result.bytes;
          manifest.files[file.path] = { bytes: result.bytes, sha256: result.sha256, source };
        }
      } catch (error) {
        totals.failed++;
        manifest.errors[file.path] = {
          url: source,
          error: error.message,
          permanent: error instanceof PermanentError,
          at: new Date().toISOString(),
        };
      }
    };

    for (const image of set.images) await fetchOne(image);

    const cards = selection.cards.filter((card) => card.setId === set.id);
    await runPool(cards, concurrency, async (card) => {
      if (signal?.aborted) return;
      for (const file of cardDownloads(card)) await fetchOne(file);
      try {
        await buildDerived(assetsDir, card);
      } catch (error) {
        totals.failed++;
        manifest.errors[card.thumb] = { error: `processing failed: ${error.message}`, at: new Date().toISOString() };
      }
      totals.done++;
      progress?.({ ...totals, set: set.id });
    });

    manifest.updatedAt = new Date().toISOString();
    await writeAtomic(manifestPath(assetsDir, set.lang, set.id), JSON.stringify(manifest, null, 1));
    const errorCount = Object.keys(manifest.errors).length;
    log(`  ${set.id.padEnd(12)} ${set.name} — ${cards.length} cards${errorCount ? `, ${errorCount} errors (see manifests/${set.lang}/${set.id}.json)` : ''}`);
  }
  return { ...totals, stopped: Boolean(signal?.aborted) };
}

/**
 * Compare what should exist with what is on disk.
 * @returns {Promise<{expected: number, present: number, missing: object[], corrupt: object[], bySet: object}>}
 */
export async function verifyAssets(assetsDir, selection, { deep = false } = {}) {
  const result = { expected: 0, present: 0, missing: [], corrupt: [], bySet: {} };
  const manifests = new Map();
  for (const set of selection.sets) {
    manifests.set(set.id, await readManifest(assetsDir, set.lang, set.id));
    result.bySet[set.id] = { expected: 0, present: 0 };
  }

  const check = async (setId, kind, relative) => {
    const tally = result.bySet[setId];
    result.expected++;
    tally.expected++;
    const absolute = path.join(assetsDir, relative);
    const size = await fileSize(absolute);
    if (!size) {
      result.missing.push({ setId, kind, path: relative });
      return;
    }
    const recorded = manifests.get(setId).files[relative];
    const sizeMismatch = recorded && recorded.bytes !== size;
    const hashMismatch = deep && recorded?.sha256 && sha256(await readFile(absolute)) !== recorded.sha256;
    if (sizeMismatch || hashMismatch) {
      result.corrupt.push({ setId, kind, path: relative });
      return;
    }
    result.present++;
    tally.present++;
  };

  for (const set of selection.sets) {
    for (const image of set.images) await check(set.id, `set-${image.kind}`, image.path);
  }
  for (const card of selection.cards) {
    for (const file of cardDownloads(card)) await check(card.setId, file.kind, file.path);
    for (const file of derivedFiles(card)) await check(card.setId, file.kind, file.path);
  }
  return result;
}

// Rough sizes for files we generate ourselves (measured on a sample of sets).
const DERIVED_BYTES = { thumbnail: 28_000, foil: 45_000, mask: 30_000 };

/**
 * Estimate what a fetch would download, without downloading it. Sizes come from
 * HEAD requests on a random sample of each kind of file.
 */
export async function planAssets(assetsDir, selection, { sample = 24 } = {}) {
  const pending = {}; // kind -> files not on disk yet
  let alreadyPresent = 0;
  for (const card of selection.cards) {
    for (const file of cardDownloads(card)) {
      if (await fileSize(path.join(assetsDir, file.path))) alreadyPresent++;
      else (pending[file.kind] ??= []).push(file);
    }
  }
  for (const set of selection.sets) {
    for (const image of set.images) {
      if (await fileSize(path.join(assetsDir, image.path))) alreadyPresent++;
      else (pending['set-image'] ??= []).push(image);
    }
  }

  const kinds = {};
  let downloadBytes = 0;
  for (const [kind, files] of Object.entries(pending)) {
    const picks = [...files].sort(() => Math.random() - 0.5).slice(0, sample);
    const sizes = [];
    await runPool(picks, 4, async (file) => {
      try {
        const size = await remoteSize(file.url);
        if (size) sizes.push(size);
      } catch {
        // an unreachable sample just narrows the estimate
      }
    });
    const average = sizes.length ? sizes.reduce((sum, size) => sum + size, 0) / sizes.length : 0;
    kinds[kind] = { files: files.length, averageBytes: Math.round(average), bytes: Math.round(average * files.length), sampled: sizes.length };
    downloadBytes += kinds[kind].bytes;
  }

  let derivedBytes = 0;
  for (const card of selection.cards) {
    for (const file of derivedFiles(card)) {
      if (!(await fileSize(path.join(assetsDir, file.path)))) derivedBytes += DERIVED_BYTES[file.kind];
    }
  }
  return { cards: selection.cards.length, sets: selection.sets.length, alreadyPresent, kinds, downloadBytes, derivedBytes };
}
