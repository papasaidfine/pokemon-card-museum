// Names in Simplified Chinese, from tables that ship with the app; nothing is looked up online.
// - Pokémon, by Pokédex number: the official names (see tools/update-pokemon-names.js).
// - Sets and series: these sets were printed in English and most never had a Chinese release,
//   so set-names.json holds our own translations, using the official Chinese words for the
//   Pokémon, places and teams in them. A set that is not in the table keeps its printed name.

import table from './pokemon-names.json' with { type: 'json' };
import setNames from './set-names.json' with { type: 'json' };

const SPECIES = new Map(Object.entries(table).map(([dex, [name, nameZh]]) => [Number(dex), { name, nameZh }]));

const HAN = /\p{Script=Han}/u;
// A query is cut into runs of Chinese characters and runs of other letters or digits,
// so "快龙ex" searches for the species 快龙 and the word "ex".
const QUERY_WORDS = /\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu;

// Regional forms are part of the Pokémon's name on the card.
const REGIONS = { Alolan: '阿罗拉', Galarian: '伽勒尔', Hisuian: '洗翠', Paldean: '帕底亚' };

/** @returns {{name: string, nameZh: string} | undefined} */
export const species = (dex) => SPECIES.get(dex);

/** The Chinese names of a set and of its series; null where the table has none. */
export const chineseSetNames = (setId, series) => ({
  nameZh: setNames.sets[setId] ?? null,
  seriesZh: setNames.series[series] ?? null,
});

/**
 * Splits a search text into the species its Chinese words name and whatever is left.
 * A Chinese word matches every species whose name contains it ("龙" finds 快龙 and 喷火龙);
 * one that matches no species stays in `text`.
 * @returns {{text: string, species: number[][]}} one list of Pokédex numbers per Chinese word
 */
export function splitQuery(query) {
  const rest = [];
  const groups = [];
  for (const word of String(query ?? '').normalize('NFKC').match(QUERY_WORDS) ?? []) {
    const matches = HAN.test(word)
      ? [...SPECIES].filter(([, entry]) => entry.nameZh.includes(word)).map(([dex]) => dex)
      : [];
    if (matches.length) groups.push(matches);
    else rest.push(word);
  }
  return { text: rest.join(' '), species: groups };
}

const patterns = new Map();
/** Finds a species' English name inside a card name: whole words, either apostrophe, "Nidoran ♀". */
function pattern(dex) {
  if (!patterns.has(dex)) {
    const source = SPECIES.get(dex).name
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/['’]/g, "['’]")
      .replace(/[♀♂]/g, '\\s*$&');
    patterns.set(dex, new RegExp(`(?<![\\p{L}\\p{N}])${source}(?![\\p{L}\\p{N}])`, 'iu'));
  }
  return patterns.get(dex);
}

/**
 * A card's name with its Pokémon named in Chinese: "Dragonite ex" becomes "快龙 ex".
 * Only the Pokémon's own name (and a regional form) is translated; the rest stays as printed.
 * @param {string} name the name printed on the card
 * @param {number[]} dexes Pokédex numbers of the Pokémon on the card
 * @returns {string | null} null when the card names no known Pokémon
 */
export function chineseCardName(name, dexes) {
  let result = name;
  // Longest name first, so "Mewtwo" is not half-replaced as "Mew".
  const known = dexes.filter((dex) => SPECIES.has(dex)).sort((a, b) => SPECIES.get(b).name.length - SPECIES.get(a).name.length);
  for (const dex of known) result = result.replace(pattern(dex), SPECIES.get(dex).nameZh);
  if (result === name) return null;
  return result.replace(/\b(Alolan|Galarian|Hisuian|Paldean)\b/g, (region) => REGIONS[region]);
}
