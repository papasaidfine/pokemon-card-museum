// Builds <assets>/catalog.sqlite: the read-only card database the app serves.
// It is derived entirely from metadata + the files on disk, so it can be
// deleted and rebuilt at any time ("assets index").

import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { svEffect, swshEffect } from './effects.js';
import { fileSize } from './http.js';

export const CATALOG_FILE = 'catalog.sqlite';

const SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
CREATE TABLE sets (
  id TEXT PRIMARY KEY, lang TEXT NOT NULL, name TEXT NOT NULL, series TEXT NOT NULL,
  release_date TEXT, year INTEGER, printed_total INTEGER, total INTEGER,
  card_count INTEGER NOT NULL, logo TEXT, symbol TEXT
);
CREATE TABLE cards (
  id TEXT PRIMARY KEY, set_id TEXT NOT NULL, lang TEXT NOT NULL, name TEXT NOT NULL,
  number TEXT NOT NULL, sort INTEGER NOT NULL, supertype TEXT, subtypes TEXT, types TEXT,
  rarity TEXT, artist TEXT, hp TEXT, flavor_text TEXT, release_date TEXT, year INTEGER,
  front TEXT NOT NULL, thumb TEXT NOT NULL, variants TEXT NOT NULL, fidelity TEXT
);
CREATE INDEX cards_by_set ON cards (set_id, sort);
CREATE INDEX cards_by_date ON cards (release_date, set_id, sort);
CREATE INDEX cards_by_rarity ON cards (rarity);
CREATE INDEX cards_by_artist ON cards (artist);
CREATE TABLE pokemon (dex INTEGER PRIMARY KEY, name TEXT NOT NULL, card_count INTEGER NOT NULL, thumb TEXT);
CREATE TABLE card_pokemon (dex INTEGER NOT NULL, card_id TEXT NOT NULL, PRIMARY KEY (dex, card_id)) WITHOUT ROWID;
CREATE VIRTUAL TABLE cards_fts USING fts5(
  name, artist, set_name, number,
  content='', tokenize="unicode61 remove_diacritics 2", prefix='1 2 3'
);
`;

const FIDELITY_RANK = { authentic: 3, adapted: 2, simulated: 1 };

/** Species name for each Pokédex number: the most common name among its single-species cards. */
function speciesNames(cards) {
  const counts = new Map();
  for (const card of cards) {
    if (card.dex.length !== 1) continue;
    const names = counts.get(card.dex[0]) ?? new Map();
    names.set(card.name, (names.get(card.name) ?? 0) + 1);
    counts.set(card.dex[0], names);
  }
  const result = new Map();
  for (const [dex, names] of counts) {
    const [best] = [...names].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
    result.set(dex, best);
  }
  return result;
}

/** Variants as the app sees them: only textures that actually exist on disk. */
async function presentVariants(assetsDir, card) {
  const variants = [];
  for (const variant of card.variants) {
    const onDisk = variant.foil
      && (await fileSize(path.join(assetsDir, variant.foil)))
      && (await fileSize(path.join(assetsDir, variant.mask)));
    if (onDisk) {
      variants.push({ key: variant.key, engine: variant.engine, effect: variant.effect, fidelity: variant.fidelity, foil: variant.foil, mask: variant.mask });
    } else if (variant.key === 'std') {
      // Texture not downloaded (or none exists): fall back to a rarity-based effect.
      const fallback = variant.engine === 'sv' ? svEffect(card, 'std', null) : swshEffect(card, null);
      variants.push({ key: 'std', engine: variant.engine, effect: fallback.effect, fidelity: fallback.fidelity, foil: null, mask: null });
    }
  }
  return variants;
}

/**
 * @param {string} assetsDir
 * @param {{sets: object[], cards: object[]}} catalog full catalog (not a selection)
 * @returns {Promise<{sets: number, cards: number, pokemon: number}>}
 */
export async function buildIndex(assetsDir, catalog) {
  const target = path.join(assetsDir, CATALOG_FILE);
  const temp = `${target}.tmp`;
  await rm(temp, { force: true });

  const db = new DatabaseSync(temp);
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
  db.exec(SCHEMA);
  db.exec('BEGIN');

  const setById = new Map(catalog.sets.map((set) => [set.id, set]));
  const names = speciesNames(catalog.cards);
  const insertCard = db.prepare(`INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertFts = db.prepare('INSERT INTO cards_fts (rowid, name, artist, set_name, number) VALUES (?, ?, ?, ?, ?)');
  const insertDex = db.prepare('INSERT OR IGNORE INTO card_pokemon VALUES (?, ?)');

  const perSet = new Map();
  const perDex = new Map();
  let cardCount = 0;

  for (const card of catalog.cards) {
    if (!(await fileSize(path.join(assetsDir, card.front.path)))) continue;
    const set = setById.get(card.setId);
    const thumb = (await fileSize(path.join(assetsDir, card.thumb))) ? card.thumb : card.front.path;
    const variants = await presentVariants(assetsDir, card);
    const fidelity = variants
      .map((variant) => variant.fidelity)
      .sort((a, b) => (FIDELITY_RANK[b] ?? 0) - (FIDELITY_RANK[a] ?? 0))[0] ?? null;
    const year = set.releaseDate ? Number(set.releaseDate.slice(0, 4)) : null;

    const { lastInsertRowid } = insertCard.run(
      card.id, card.setId, card.lang, card.name, card.number, card.order, card.supertype,
      JSON.stringify(card.subtypes), JSON.stringify(card.types), card.rarity, card.artist,
      card.hp, card.flavorText, set.releaseDate, year, card.front.path, thumb,
      JSON.stringify(variants), fidelity,
    );
    insertFts.run(lastInsertRowid, card.name, card.artist ?? '', set.name, card.number);
    for (const dex of card.dex) {
      insertDex.run(dex, card.id);
      const entry = perDex.get(dex) ?? { count: 0, thumb };
      entry.count++;
      perDex.set(dex, entry);
    }
    perSet.set(card.setId, (perSet.get(card.setId) ?? 0) + 1);
    cardCount++;
  }

  const insertSet = db.prepare('INSERT INTO sets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const set of catalog.sets) {
    const count = perSet.get(set.id);
    if (!count) continue;
    const image = async (kind) => {
      const file = set.images.find((candidate) => candidate.kind === kind);
      return file && (await fileSize(path.join(assetsDir, file.path))) ? file.path : null;
    };
    insertSet.run(
      set.id, set.lang, set.name, set.series, set.releaseDate,
      set.releaseDate ? Number(set.releaseDate.slice(0, 4)) : null,
      set.printedTotal, set.total, count, await image('logo'), await image('symbol'),
    );
  }

  const insertPokemon = db.prepare('INSERT INTO pokemon VALUES (?, ?, ?, ?)');
  for (const [dex, entry] of perDex) {
    insertPokemon.run(dex, names.get(dex) ?? `#${dex}`, entry.count, entry.thumb);
  }

  const insertMeta = db.prepare('INSERT INTO meta VALUES (?, ?)');
  insertMeta.run('built_at', new Date().toISOString());
  insertMeta.run('card_count', String(cardCount));
  db.exec('COMMIT');
  db.close();

  await rename(temp, target);
  return { sets: perSet.size, cards: cardCount, pokemon: perDex.size };
}
