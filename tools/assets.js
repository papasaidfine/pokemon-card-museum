#!/usr/bin/env node
// Card asset manager: downloads, verifies and indexes the card library.
// Run inside the container with `docker compose run --rm museum assets <command>`.

import { parseArgs } from 'node:util';
import { loadCatalog, selectSets } from './lib/catalog.js';
import { buildIndex } from './lib/db.js';
import { fetchAssets, planAssets, verifyAssets } from './lib/fetch.js';
import { syncMetadata } from './lib/metadata.js';

const HELP = `Usage: assets <command> [options]

Commands
  sync      Refresh card metadata from upstream (always safe; downloads a few MB)
  sets      List every known set and how much of it is downloaded
  plan      Estimate what a fetch would download (file counts and size)
  fetch     Download card images and textures, then rebuild the index
  verify    Check downloaded files and report anything missing or damaged
  index     Rebuild the card database from what is on disk

Selecting sets (plan / fetch / verify)
  --set <id,id,...>     Specific sets, e.g. --set base1,swsh9,sv3pt5
  --series "<name>"     Every set in a series, e.g. --series "Sword & Shield"
  --all                 Every set

Options
  --assets <dir>        Asset directory (default: $ASSETS_DIR or /data/assets)
  --lang <code>         Card language (default: en; the only one with a full card list)
  --concurrency <n>     Parallel downloads for fetch (default: 4)
  --deep                verify: also re-hash every downloaded file
  --no-sync             fetch / plan: use the metadata already on disk
`;

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes > 50 * 1024 * 1024 ? 0 : 1)} MB`;
const gb = (bytes) => (bytes > 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : mb(bytes));

function parse() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      assets: { type: 'string' },
      lang: { type: 'string', default: 'en' },
      set: { type: 'string' },
      series: { type: 'string' },
      all: { type: 'boolean', default: false },
      concurrency: { type: 'string', default: '4' },
      deep: { type: 'boolean', default: false },
      'no-sync': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  return { command: positionals[0], options: values };
}

async function main() {
  const { command, options } = parse();
  if (!command || options.help) {
    console.log(HELP);
    return;
  }
  if (options.lang !== 'en') {
    throw new Error(`Language "${options.lang}" is not supported yet: the card list (pokemon-tcg-data) is English only.`);
  }
  const assetsDir = options.assets ?? process.env.ASSETS_DIR ?? '/data/assets';
  const lang = options.lang;
  const catalog = () => loadCatalog(assetsDir, { lang });

  switch (command) {
    case 'sync': {
      await syncMetadata(assetsDir, { lang });
      break;
    }

    case 'sets': {
      const full = await catalog();
      const status = await verifyAssets(assetsDir, full);
      console.log('ID            RELEASED    CARDS  TEXTURED  DOWNLOADED  SERIES / NAME');
      for (const set of full.sets) {
        const { expected, present } = status.bySet[set.id];
        const percent = expected ? Math.floor((present / expected) * 100) : 0;
        console.log(
          `${set.id.padEnd(13)} ${(set.releaseDate ?? '').padEnd(11)} ${String(set.cardCount).padStart(5)}  ${String(set.textured).padStart(8)}  ${`${percent}%`.padStart(10)}  ${set.series} / ${set.name}`,
        );
      }
      console.log(`\n${full.sets.length} sets, ${full.cards.length} cards. TEXTURED = cards with a real card-specific foil texture.`);
      break;
    }

    case 'plan': {
      if (!options['no-sync']) await syncMetadata(assetsDir, { lang });
      const selection = selectSets(await catalog(), options);
      const plan = await planAssets(assetsDir, selection);
      console.log(`\nPlan for ${plan.sets} sets / ${plan.cards} cards`);
      console.log(`  already on disk: ${plan.alreadyPresent} files`);
      for (const [kind, info] of Object.entries(plan.kinds)) {
        console.log(`  ${kind.padEnd(14)} ${String(info.files).padStart(6)} files  ~${gb(info.bytes).padStart(8)}  (avg ${Math.round(info.averageBytes / 1024)} kB from ${info.sampled} samples)`);
      }
      console.log(`  to download:   ~${gb(plan.downloadBytes)}`);
      console.log(`  generated:     ~${gb(plan.derivedBytes)} (thumbnails, processed foils and masks)`);
      console.log(`  total on disk: ~${gb(plan.downloadBytes + plan.derivedBytes)} more than now`);
      break;
    }

    case 'fetch': {
      if (!options['no-sync']) await syncMetadata(assetsDir, { lang });
      const full = await catalog();
      const selection = selectSets(full, options);
      console.log(`Fetching ${selection.sets.length} sets / ${selection.cards.length} cards into ${assetsDir}`);
      let lastLine = 0;
      const totals = await fetchAssets(assetsDir, selection, {
        concurrency: Math.max(1, Number(options.concurrency) || 4),
        progress: (state) => {
          if (Date.now() - lastLine < 5000) return;
          lastLine = Date.now();
          console.log(`  ... ${state.done}/${state.cards} cards (${state.set}), ${state.downloaded} files downloaded (${mb(state.bytes)}), ${state.failed} failed`);
        },
      });
      console.log(`Downloaded ${totals.downloaded} files (${gb(totals.bytes)}), ${totals.skipped} already present, ${totals.failed} failed.`);
      const indexed = await buildIndex(assetsDir, full);
      console.log(`Index rebuilt: ${indexed.cards} cards in ${indexed.sets} sets, ${indexed.pokemon} Pokémon.`);
      if (totals.failed) {
        console.log('Some files failed. Run the same command again to retry them; "assets verify" lists what is missing.');
        process.exitCode = 2;
      }
      break;
    }

    case 'verify': {
      const selection = selectSets(await catalog(), options);
      const result = await verifyAssets(assetsDir, selection, { deep: options.deep });
      const incomplete = Object.entries(result.bySet).filter(([, tally]) => tally.present < tally.expected);
      for (const [setId, tally] of incomplete) {
        if (tally.present > 0) console.log(`  ${setId.padEnd(12)} ${tally.present}/${tally.expected} files`);
      }
      const untouched = incomplete.filter(([, tally]) => tally.present === 0).length;
      console.log(`\n${result.present}/${result.expected} files present across ${selection.sets.length} sets.`);
      if (untouched) console.log(`${untouched} sets have not been downloaded at all.`);
      if (result.corrupt.length) {
        console.log(`${result.corrupt.length} files do not match their recorded size/hash:`);
        for (const file of result.corrupt.slice(0, 50)) console.log(`  ${file.path}`);
        console.log('Delete them and run fetch again to replace them.');
      }
      const partial = result.missing.filter((file) => result.bySet[file.setId].present > 0);
      if (partial.length) {
        console.log(`${partial.length} files missing from partly downloaded sets, by kind:`);
        const byKind = Object.groupBy(partial, (file) => file.kind);
        for (const [kind, files] of Object.entries(byKind)) console.log(`  ${kind.padEnd(14)} ${files.length}  e.g. ${files[0].path}`);
      }
      if (result.corrupt.length || partial.length) process.exitCode = 2;
      break;
    }

    case 'index': {
      const indexed = await buildIndex(assetsDir, await catalog());
      console.log(`Index rebuilt: ${indexed.cards} cards in ${indexed.sets} sets, ${indexed.pokemon} Pokémon.`);
      break;
    }

    default:
      throw new Error(`Unknown command "${command}".\n\n${HELP}`);
  }
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exit(1);
});
