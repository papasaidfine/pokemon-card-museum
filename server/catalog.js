// Read-only access to <assets>/catalog.sqlite, the card database built by the
// asset tool. The file is replaced atomically on re-index, so it is reopened
// whenever its modification time changes; no restart is needed after a fetch.

import { statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chineseCardName, chineseSetNames, species, splitQuery } from './names.js';

const CHECK_INTERVAL_MS = 2000;
const MAX_PAGE = 200;

const LIST_COLUMNS = 'c.id, c.name, c.number, c.set_id AS setId, c.rarity, c.thumb, c.fidelity, c.year';

const SORTS = {
  // release order, then position within the set
  chronological: 'c.release_date, c.set_id, c.sort',
  newest: 'c.release_date DESC, c.set_id, c.sort',
  name: 'c.name COLLATE NOCASE, c.release_date, c.sort',
  set: 'c.sort',
};

/** Turn free text into an FTS5 prefix query: every word must match the start of some token. */
export function ftsQuery(text) {
  const words = String(text ?? '')
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  return words.map((word) => `"${word}"*`).join(' ');
}

/** A species row with the names from the shipped table (the index only knows card names). */
const named = (row) => ({ ...row, name: species(row.dex)?.name ?? row.name, nameZh: species(row.dex)?.nameZh ?? null });

const parseCard = (row) => row && {
  ...row,
  subtypes: JSON.parse(row.subtypes ?? '[]'),
  types: JSON.parse(row.types ?? '[]'),
  variants: JSON.parse(row.variants ?? '[]'),
};

export class Catalog {
  #file;
  #db = null;
  #mtime = 0;
  #checkedAt = 0;

  constructor(assetsDir) {
    this.#file = path.join(assetsDir, 'catalog.sqlite');
  }

  /** The open database, or null while no catalog has been built yet. */
  #open() {
    const now = Date.now();
    if (now - this.#checkedAt < CHECK_INTERVAL_MS) return this.#db;
    this.#checkedAt = now;
    let mtime = 0;
    try {
      mtime = statSync(this.#file).mtimeMs;
    } catch {
      // no catalog yet
    }
    if (mtime !== this.#mtime) {
      this.#db?.close();
      this.#db = mtime ? new DatabaseSync(this.#file, { readOnly: true }) : null;
      this.#mtime = mtime;
    }
    return this.#db;
  }

  overview() {
    const db = this.#open();
    if (!db) return { ready: false, cards: 0, sets: [], builtAt: null };
    const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((row) => [row.key, row.value]));
    const sets = db.prepare(`
      SELECT id, name, series, release_date AS releaseDate, year, printed_total AS printedTotal,
             total, card_count AS cardCount, logo, symbol
      FROM sets ORDER BY release_date, id`).all().map((set) => ({ ...set, ...chineseSetNames(set.id, set.series) }));
    return { ready: true, cards: Number(meta.card_count ?? 0), builtAt: meta.built_at ?? null, sets };
  }

  facets() {
    const db = this.#open();
    if (!db) return { rarities: [], years: [], supertypes: [] };
    const column = (name) => db
      .prepare(`SELECT ${name} AS value, COUNT(*) AS count FROM cards WHERE ${name} IS NOT NULL GROUP BY ${name} ORDER BY ${name}`)
      .all();
    return { rarities: column('rarity'), years: column('year'), supertypes: column('supertype') };
  }

  artists(prefix) {
    const db = this.#open();
    if (!db) return [];
    return db.prepare(`
      SELECT artist AS value, COUNT(*) AS count FROM cards
      WHERE artist LIKE ? ESCAPE '\\' GROUP BY artist ORDER BY count DESC LIMIT 20`)
      .all(`%${String(prefix ?? '').replace(/[\\%_]/g, '\\$&')}%`);
  }

  pokemon() {
    const db = this.#open();
    if (!db) return [];
    return db.prepare('SELECT dex, name, card_count AS cardCount, thumb FROM pokemon ORDER BY dex').all().map(named);
  }

  /** Adds `nameZh` to card rows: the card's name with its Pokémon named in Chinese, or null. */
  #withChineseNames(db, rows) {
    if (!rows.length) return rows;
    const dexes = new Map();
    const links = db
      .prepare(`SELECT card_id AS id, dex FROM card_pokemon WHERE card_id IN (${rows.map(() => '?').join(',')})`)
      .all(...rows.map((row) => row.id));
    for (const link of links) dexes.set(link.id, [...(dexes.get(link.id) ?? []), link.dex]);
    return rows.map((row) => ({ ...row, nameZh: chineseCardName(row.name, dexes.get(row.id) ?? []) }));
  }

  /**
   * @param {{q?: string, set?: string, series?: string, dex?: string, rarity?: string, artist?: string,
   *   year?: string, supertype?: string, texture?: string, sort?: string, offset?: string, limit?: string}} query
   */
  cards(query) {
    const db = this.#open();
    if (!db) return { total: 0, items: [] };

    const where = [];
    const args = [];
    let from = 'cards c';
    // Chinese words name Pokémon ("快龙"); everything else is matched against the card text.
    const wanted = splitQuery(query.q);
    const match = ftsQuery(wanted.text);
    if (match) {
      from = 'cards_fts f JOIN cards c ON c.rowid = f.rowid';
      where.push('cards_fts MATCH ?');
      args.push(match);
    }
    for (const dexes of wanted.species) {
      where.push(`c.id IN (SELECT card_id FROM card_pokemon WHERE dex IN (${dexes.map(() => '?').join(',')}))`);
      args.push(...dexes);
    }
    const equals = { set: 'c.set_id', rarity: 'c.rarity', artist: 'c.artist', supertype: 'c.supertype' };
    for (const [param, column] of Object.entries(equals)) {
      if (query[param]) {
        where.push(`${column} = ?`);
        args.push(query[param]);
      }
    }
    if (query.year) {
      where.push('c.year = ?');
      args.push(Number(query.year));
    }
    if (query.series) {
      where.push('c.set_id IN (SELECT id FROM sets WHERE series = ?)');
      args.push(query.series);
    }
    if (query.dex) {
      where.push('c.id IN (SELECT card_id FROM card_pokemon WHERE dex = ?)');
      args.push(Number(query.dex));
    }
    if (query.texture === 'real') where.push(`c.fidelity IN ('authentic', 'adapted')`);
    if (query.texture === 'foil') where.push('c.fidelity IS NOT NULL');

    const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order = SORTS[query.sort] ?? (query.set ? SORTS.set : SORTS.chronological);
    const limit = Math.min(MAX_PAGE, Math.max(1, Number(query.limit) || 60));
    const offset = Math.max(0, Number(query.offset) || 0);

    const { total } = db.prepare(`SELECT COUNT(*) AS total FROM ${from} ${filter}`).get(...args);
    const items = db
      .prepare(`SELECT ${LIST_COLUMNS} FROM ${from} ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...args, limit, offset);
    return { total, offset, items: this.#withChineseNames(db, items) };
  }

  card(id) {
    const db = this.#open();
    if (!db) return null;
    const card = parseCard(db.prepare(`
      SELECT c.id, c.name, c.number, c.set_id AS setId, c.lang, c.supertype, c.subtypes, c.types,
             c.rarity, c.artist, c.hp, c.flavor_text AS flavorText, c.release_date AS releaseDate,
             c.year, c.front, c.thumb, c.variants, c.fidelity, c.sort,
             s.name AS setName, s.series, s.printed_total AS printedTotal, s.symbol AS setSymbol
      FROM cards c JOIN sets s ON s.id = c.set_id WHERE c.id = ?`).get(id));
    if (!card) return null;
    card.pokemon = db.prepare(`
      SELECT p.dex, p.name FROM card_pokemon cp JOIN pokemon p ON p.dex = cp.dex
      WHERE cp.card_id = ? ORDER BY p.dex`).all(id).map(named);
    card.nameZh = chineseCardName(card.name, card.pokemon.map((entry) => entry.dex));
    const set = chineseSetNames(card.setId, card.series);
    card.setNameZh = set.nameZh;
    card.seriesZh = set.seriesZh;
    const neighbor = (comparison, direction) => db
      .prepare(`SELECT id FROM cards WHERE set_id = ? AND sort ${comparison} ? ORDER BY sort ${direction} LIMIT 1`)
      .get(card.setId, card.sort)?.id ?? null;
    card.previous = neighbor('<', 'DESC');
    card.next = neighbor('>', 'ASC');
    return card;
  }

  /** Compact rows for a list of ids, in the order given (unknown ids are dropped). */
  cardsById(ids) {
    const db = this.#open();
    if (!db || !ids.length) return [];
    const unique = [...new Set(ids)];
    const rows = this.#withChineseNames(db, db
      .prepare(`SELECT ${LIST_COLUMNS} FROM cards c WHERE c.id IN (${unique.map(() => '?').join(',')})`)
      .all(...unique));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }
}
