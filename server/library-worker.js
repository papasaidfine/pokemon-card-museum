// One library job, run in its own process so that a long download or a full re-index
// never stalls the web app. Started and supervised by library.js, which sends one
// `{ kind, assetsDir, sets, deep }` message and reads progress back over the same channel.

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { cardDownloads, loadCatalog, selectSets } from '../tools/lib/catalog.js';
import { buildIndex } from '../tools/lib/db.js';
import { derivedFiles, fetchAssets, planAssets, verifyAssets } from '../tools/lib/fetch.js';
import { fileSize } from '../tools/lib/http.js';
import { syncMetadata } from '../tools/lib/metadata.js';
import { chineseSetNames } from './names.js';

const stop = new AbortController();
const send = (message) => process.send(message);
const log = (line) => send({ type: 'log', line: String(line).trim() });

const hasMetadata = (assetsDir) => fileSize(path.join(assetsDir, 'metadata/ptcg/sets.json'));

const select = (catalog, sets) => selectSets(catalog, sets === 'all' ? { all: true } : { set: sets.join(',') });

/**
 * Every known set with how much of it is on disk; null until the card list has been synced.
 * Counted from directory listings, one per folder, so that a full library on a NAS disk is
 * surveyed in a moment; the `verify` job is the thorough check (sizes, hashes).
 */
async function survey(assetsDir, catalog) {
  if (!catalog && !(await hasMetadata(assetsDir))) return null;
  const full = catalog ?? (await loadCatalog(assetsDir));

  const listings = new Map(); // folder -> names in it (none when the folder does not exist)
  const onDisk = async (file) => {
    const folder = path.dirname(file);
    if (!listings.has(folder)) {
      listings.set(folder, readdir(path.join(assetsDir, folder)).then((names) => new Set(names), () => new Set()));
    }
    return (await listings.get(folder)).has(path.basename(file));
  };

  const tallies = new Map(full.sets.map((set) => [set.id, { expected: 0, present: 0 }]));
  const count = async (setId, file) => {
    const tally = tallies.get(setId);
    tally.expected++;
    if (await onDisk(file.path)) tally.present++;
  };
  for (const set of full.sets) {
    for (const image of set.images) await count(set.id, image);
  }
  for (const card of full.cards) {
    for (const file of [...cardDownloads(card), ...derivedFiles(card)]) await count(card.setId, file);
  }

  return full.sets
    .map((set) => ({
      id: set.id,
      name: set.name,
      series: set.series,
      ...chineseSetNames(set.id, set.series),
      releaseDate: set.releaseDate ?? '',
      cards: set.cardCount,
      textured: set.textured,
      ...tallies.get(set.id),
    }))
    .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate) || a.id.localeCompare(b.id));
}

const JOBS = {
  async sync({ assetsDir }) {
    await syncMetadata(assetsDir, { log });
    return { result: {}, survey: await survey(assetsDir) };
  },

  async survey({ assetsDir }) {
    return { result: {}, survey: await survey(assetsDir) };
  },

  async plan({ assetsDir, sets }) {
    const selection = select(await loadCatalog(assetsDir), sets);
    return { result: await planAssets(assetsDir, selection) };
  },

  async fetch({ assetsDir, sets }) {
    const catalog = await loadCatalog(assetsDir);
    const selection = select(catalog, sets);
    log(`Fetching ${selection.sets.length} sets / ${selection.cards.length} cards`);
    let sent = 0;
    const totals = await fetchAssets(assetsDir, selection, {
      log,
      signal: stop.signal,
      progress: (state) => {
        if (Date.now() - sent < 250 && state.done < state.cards) return;
        sent = Date.now();
        send({ type: 'progress', progress: state });
      },
    });
    // Also after a stop: the cards that did arrive should show up in the museum.
    const indexed = await buildIndex(assetsDir, catalog);
    log(`Index rebuilt: ${indexed.cards} cards in ${indexed.sets} sets.`);
    return { result: { ...totals, indexed }, survey: await survey(assetsDir, catalog) };
  },

  async verify({ assetsDir, sets, deep }) {
    const selection = select(await loadCatalog(assetsDir), sets);
    const checked = await verifyAssets(assetsDir, selection, { deep: Boolean(deep) });
    // Sets that were never downloaded are not "missing files"; only gaps in started sets are.
    const gaps = checked.missing.filter((file) => checked.bySet[file.setId].present > 0);
    return {
      result: {
        deep: Boolean(deep),
        expected: checked.expected,
        present: checked.present,
        missing: gaps.length,
        missingSets: [...new Set(gaps.map((file) => file.setId))],
        corrupt: checked.corrupt.length,
        corruptFiles: checked.corrupt.slice(0, 50).map((file) => file.path),
      },
    };
  },

  async index({ assetsDir }) {
    const catalog = await loadCatalog(assetsDir);
    return { result: await buildIndex(assetsDir, catalog), survey: await survey(assetsDir, catalog) };
  },
};

process.on('message', async (message) => {
  if (message.type === 'stop') return stop.abort();
  let outcome;
  try {
    outcome = { type: 'done', ...(await JOBS[message.kind](message)) };
  } catch (error) {
    outcome = { type: 'failed', error: error.message };
  }
  // Leave only once the outcome has been handed over; open connections must not keep the job alive.
  process.send(outcome, () => process.exit(0));
});
