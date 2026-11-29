#!/usr/bin/env node
// Regenerates server/pokemon-names.json: the English and Simplified Chinese name of every
// Pokémon by Pokédex number ({"149": ["Dragonite", "快龙"]}), from PokeAPI's public data.
// The result is committed, so the app never needs the internet for it; run this again
// only when a new generation is released.
//
//   node tools/update-pokemon-names.js

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchWithRetry, writeAtomic } from './lib/http.js';

const SOURCE = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv';
const ENGLISH = '9'; // local_language_id in PokeAPI's languages.csv
const ZH_HANS = '12';
const TARGET = path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/pokemon-names.json');

const csv = await (await fetchWithRetry(SOURCE)).text();
const names = {};
for (const line of csv.split('\n').slice(1)) {
  // pokemon_species_id,local_language_id,name,genus (no name contains a comma)
  const [dex, language, name] = line.split(',');
  if (language !== ENGLISH && language !== ZH_HANS) continue;
  names[Number(dex)] ??= [null, null];
  names[Number(dex)][language === ENGLISH ? 0 : 1] = name;
}

const count = Object.values(names).filter(([english, chinese]) => english && chinese).length;
if (count < 1000 || count !== Object.keys(names).length) {
  throw new Error(`Only ${count} of ${Object.keys(names).length} species have both names; the source format may have changed.`);
}

const lines = Object.entries(names).map(([dex, name]) => `  ${JSON.stringify(dex)}: ${JSON.stringify(name)}`);
await writeAtomic(TARGET, `{\n${lines.join(',\n')}\n}\n`);
console.log(`Wrote ${count} species to ${path.relative(process.cwd(), TARGET)}.`);
