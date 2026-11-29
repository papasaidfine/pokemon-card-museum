// Mirrors upstream card metadata into <assets>/metadata so everything else in
// the tool works offline from local JSON.
//
//   metadata/ptcg/          pokemon-tcg-data (the canonical card list, English)
//   metadata/malie-tcgl/    Malie TCG Live exports (Scarlet & Violet onward; foils + etches)
//   metadata/malie-ptcgo/   Malie PTCGO exports (HeartGold SoulSilver .. Sword & Shield; foils)
//   metadata/supplement/    sets pokemon-tcg-data does not carry, from tools/supplement in this
//                           project (same format; no network involved)

import { cp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchBuffer, fetchJson, fetchWithRetry, fileSize, runPool, writeAtomic } from './http.js';

const PTCG_RAW = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master';
const PTCG_TREE = 'https://api.github.com/repos/PokemonTCG/pokemon-tcg-data/git/trees/master?recursive=1';
const TCGL_BASE = 'https://cdn.malie.io/file/malie-io/tcgl/export/';
const PTCGO_BASE = 'https://malie.io/static/cheatsheets/en_US/json/';

// TCG Live language codes by the short language code used in asset paths.
export const TCGL_LANGS = { en: 'en-US' };

export async function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (fallback !== undefined && error.code === 'ENOENT') return fallback;
    throw error;
  }
}

/** pokemon-tcg-data: only re-download files whose git blob hash changed. */
async function syncPtcg(dir, log) {
  let tree;
  try {
    tree = (await fetchJson(PTCG_TREE)).tree;
  } catch (error) {
    // The unauthenticated GitHub API is rate limited; fall back to a full refresh.
    log(`  GitHub tree listing unavailable (${error.message}); refreshing every file`);
  }

  const known = await readJson(path.join(dir, 'tree.json'), {});
  const wanted = new Map(); // repo path -> blob sha (or null when unknown)
  if (tree) {
    for (const entry of tree) {
      if (entry.path === 'sets/en.json' || /^cards\/en\/[^/]+\.json$/.test(entry.path)) {
        wanted.set(entry.path, entry.sha);
      }
    }
  } else {
    const sets = await fetchJson(`${PTCG_RAW}/sets/en.json`);
    wanted.set('sets/en.json', null);
    for (const set of sets) wanted.set(`cards/en/${set.id}.json`, null);
  }

  const localPath = (repoPath) =>
    path.join(dir, repoPath === 'sets/en.json' ? 'sets.json' : `cards/${path.basename(repoPath)}`);
  const stale = [];
  for (const [repoPath, sha] of wanted) {
    const upToDate = sha && known[repoPath] === sha && (await fileSize(localPath(repoPath)));
    if (!upToDate) stale.push(repoPath);
  }

  await runPool(stale, 6, async (repoPath) => {
    await writeAtomic(localPath(repoPath), await fetchBuffer(`${PTCG_RAW}/${repoPath}`));
    if (wanted.get(repoPath)) known[repoPath] = wanted.get(repoPath);
  });
  await writeAtomic(path.join(dir, 'tree.json'), JSON.stringify(known, null, 1));
  log(`  pokemon-tcg-data: ${wanted.size} files, ${stale.length} updated`);
}

/** Malie TCG Live: the index carries a content hash per set. */
async function syncTcgl(dir, lang, log) {
  const index = await fetchJson(`${TCGL_BASE}index.json`);
  const sets = index[TCGL_LANGS[lang]] ?? {};
  const known = (await readJson(path.join(dir, 'index.json'), {}))[TCGL_LANGS[lang]] ?? {};

  const stale = [];
  for (const [key, entry] of Object.entries(sets)) {
    const file = path.join(dir, lang, `${key}.json`);
    if (known[key]?.hash !== entry.hash || !(await fileSize(file))) stale.push([key, entry, file]);
  }
  await runPool(stale, 4, async ([, entry, file]) => {
    await writeAtomic(file, await fetchBuffer(TCGL_BASE + entry.path));
  });
  await writeAtomic(path.join(dir, 'index.json'), JSON.stringify(index, null, 1));
  log(`  Malie TCG Live (${lang}): ${Object.keys(sets).length} sets, ${stale.length} updated`);
}

/** Malie PTCGO: a frozen archive (PTCGO shut down in 2023), so fetch each file once. */
async function syncPtcgo(dir, log, refresh) {
  const listing = await (await fetchWithRetry(PTCGO_BASE)).text();
  const names = [...listing.matchAll(/href="([^"/]+\.json)"/g)]
    .map((match) => decodeURIComponent(match[1]))
    // "-ptcgl" / sv* files duplicate the TCG Live export; "+flavor" files duplicate their base set.
    .filter((name) => !/ptcgl|\+flavor|^sv|^SV|^Promo_SV/.test(name));

  const missing = [];
  for (const name of names) {
    const file = path.join(dir, 'en_US', name);
    if (refresh || !(await fileSize(file))) missing.push([name, file]);
  }
  await runPool(missing, 3, async ([name, file]) => {
    await writeAtomic(file, await fetchBuffer(PTCGO_BASE + encodeURIComponent(name)));
  });
  await writeAtomic(path.join(dir, 'list.json'), JSON.stringify(names, null, 1));
  log(`  Malie PTCGO archive: ${names.length} files, ${missing.length} downloaded`);
}

// The McDonald's Collection sets of 2023, 2024 and 2026 are missing upstream. Their card
// lists are kept in tools/supplement: 2023 and 2024 taken from TCGdex and corrected against
// the cards, 2026 read off the cards; images are on images.scrydex.com under the ids
// upstream would give them.
const SUPPLEMENT = fileURLToPath(new URL('../supplement', import.meta.url));

/** The project's own card lists, copied next to the upstream mirrors. */
export async function syncSupplement(dir, log) {
  await cp(SUPPLEMENT, dir, { recursive: true });
  const sets = await readJson(path.join(dir, 'sets.json'));
  log(`  supplement: ${sets.length} sets missing upstream`);
}

/**
 * @param {string} assetsDir
 * @param {{lang?: string, refresh?: boolean, log?: (line: string) => void}} [options]
 */
export async function syncMetadata(assetsDir, { lang = 'en', refresh = false, log = console.log } = {}) {
  const dir = path.join(assetsDir, 'metadata');
  log('Syncing metadata...');
  await syncPtcg(path.join(dir, 'ptcg'), log);
  await syncTcgl(path.join(dir, 'malie-tcgl'), lang, log);
  await syncPtcgo(path.join(dir, 'malie-ptcgo'), log, refresh);
  await syncSupplement(path.join(dir, 'supplement'), log);
}
