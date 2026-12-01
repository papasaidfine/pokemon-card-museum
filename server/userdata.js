// Everyone's own data: favorites, owned counts, wishlist and binders, kept per account.
// Stored in <userdata>/museum.sqlite, separate from the (re-buildable) card library, so
// each person sees the same collection on every device they sign in on.

import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Accounts } from './accounts.js';
import { UserError } from './errors.js';

export { UserError };
export const SLOTS_PER_PAGE = 9;
const EXPORT_VERSION = 1;
const MAX_POSITION = SLOTS_PER_PAGE * 500;
const SCHEMA_VERSION = 1;

const ACCOUNTS = `
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;
`;
const CARD_STATE = `
CREATE TABLE card_state (
  user_id INTEGER NOT NULL,
  card_id TEXT NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  owned INTEGER NOT NULL DEFAULT 0,
  wishlist INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, card_id)
) WITHOUT ROWID;
`;
const SCHEMA = `
${ACCOUNTS}
${CARD_STATE}
CREATE TABLE binders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'oxblood',
  created_at TEXT NOT NULL
);
CREATE TABLE binder_slots (
  binder_id INTEGER NOT NULL REFERENCES binders (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  card_id TEXT NOT NULL,
  PRIMARY KEY (binder_id, position)
) WITHOUT ROWID;
CREATE INDEX binders_by_user ON binders (user_id);
`;
// Before accounts existed there was one collection and no user column. It becomes the
// collection of user 1, which is the first account ever created: the administrator.
const FROM_SINGLE_COLLECTION = `
${ACCOUNTS}
ALTER TABLE card_state RENAME TO card_state_single;
${CARD_STATE}
INSERT INTO card_state (user_id, card_id, favorite, owned, wishlist, updated_at)
  SELECT 1, card_id, favorite, owned, wishlist, updated_at FROM card_state_single;
DROP TABLE card_state_single;
ALTER TABLE binders ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1;
CREATE INDEX binders_by_user ON binders (user_id);
`;

/** Bring the database to the current layout, keeping a copy of it before changing existing data. */
function migrate(db, file) {
  if (db.prepare('PRAGMA user_version').get().user_version >= SCHEMA_VERSION) return;
  const single = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'card_state'").get();
  const copy = file.replace(/\.sqlite$/, '.before-accounts.sqlite');
  if (single && !existsSync(copy)) db.prepare('VACUUM INTO ?').run(copy);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(single ? FROM_SINGLE_COLLECTION : SCHEMA);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const LISTS = { favorites: 'favorite = 1', owned: 'owned > 0', wishlist: 'wishlist = 1' };

const now = () => new Date().toISOString();
const cleanName = (name) => {
  const text = String(name ?? '').trim().slice(0, 80);
  if (!text) throw new UserError('A binder needs a name.');
  return text;
};
const cleanColor = (color) => String(color ?? 'oxblood').replace(/[^a-z]/g, '').slice(0, 20) || 'oxblood';
const cleanPosition = (value) => {
  const position = Number(value);
  if (!Number.isInteger(position) || position < 0 || position >= MAX_POSITION) {
    throw new UserError('Invalid binder position.');
  }
  return position;
};

export class UserData {
  #db;
  /** @type {Accounts} */
  accounts;

  constructor(userdataDir) {
    mkdirSync(userdataDir, { recursive: true });
    const file = path.join(userdataDir, 'museum.sqlite');
    this.#db = new DatabaseSync(file);
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    migrate(this.#db, file);
    this.accounts = new Accounts(this.#db);
  }

  close() {
    this.#db.close();
  }

  /** The collection of one account. */
  of(userId) {
    return new Collection(this.#db, userId);
  }
}

/** One account's collection. Nothing here can read or change another account's cards or binders. */
class Collection {
  #db;
  #user;

  constructor(db, userId) {
    this.#db = db;
    this.#user = userId;
  }

  #transaction(work) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  // --- per-card state -----------------------------------------------------

  state(cardId) {
    const row = this.#db
      .prepare('SELECT favorite, owned, wishlist FROM card_state WHERE user_id = ? AND card_id = ?')
      .get(this.#user, cardId);
    const binders = this.#db
      .prepare(`SELECT DISTINCT s.binder_id AS id FROM binder_slots s JOIN binders b ON b.id = s.binder_id
                WHERE b.user_id = ? AND s.card_id = ?`)
      .all(this.#user, cardId)
      .map((entry) => entry.id);
    return {
      favorite: Boolean(row?.favorite),
      owned: row?.owned ?? 0,
      wishlist: Boolean(row?.wishlist),
      binders,
    };
  }

  setState(cardId, changes) {
    const current = this.state(cardId);
    const next = {
      favorite: changes.favorite === undefined ? current.favorite : Boolean(changes.favorite),
      wishlist: changes.wishlist === undefined ? current.wishlist : Boolean(changes.wishlist),
      owned: changes.owned === undefined ? current.owned : Math.min(9999, Math.max(0, Math.trunc(Number(changes.owned)) || 0)),
    };
    if (!next.favorite && !next.wishlist && next.owned === 0) {
      this.#db.prepare('DELETE FROM card_state WHERE user_id = ? AND card_id = ?').run(this.#user, cardId);
    } else {
      this.#db.prepare(`
        INSERT INTO card_state (user_id, card_id, favorite, owned, wishlist, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, card_id) DO UPDATE SET favorite = excluded.favorite, owned = excluded.owned,
          wishlist = excluded.wishlist, updated_at = excluded.updated_at`)
        .run(this.#user, cardId, Number(next.favorite), next.owned, Number(next.wishlist), now());
    }
    return this.state(cardId);
  }

  summary() {
    return this.#db.prepare(`
      SELECT COALESCE(SUM(favorite), 0) AS favorites, COALESCE(SUM(owned > 0), 0) AS owned,
             COALESCE(SUM(owned), 0) AS copies, COALESCE(SUM(wishlist), 0) AS wishlist
      FROM card_state WHERE user_id = ?`).get(this.#user);
  }

  /** @returns {{cardId: string, owned: number}[]} newest first */
  list(name) {
    const filter = LISTS[name];
    if (!filter) throw new UserError('Unknown list.', 404);
    return this.#db
      .prepare(`SELECT card_id AS cardId, owned FROM card_state WHERE user_id = ? AND ${filter} ORDER BY updated_at DESC`)
      .all(this.#user);
  }

  // --- binders --------------------------------------------------------------

  binders() {
    return this.#db.prepare(`
      SELECT b.id, b.name, b.color, COUNT(s.card_id) AS cardCount,
             (SELECT card_id FROM binder_slots WHERE binder_id = b.id ORDER BY position LIMIT 1) AS coverCardId
      FROM binders b LEFT JOIN binder_slots s ON s.binder_id = b.id
      WHERE b.user_id = ? GROUP BY b.id ORDER BY b.id`).all(this.#user);
  }

  binder(id) {
    const binder = this.#db.prepare('SELECT id, name, color FROM binders WHERE id = ? AND user_id = ?').get(id, this.#user);
    if (!binder) throw new UserError('Binder not found.', 404);
    binder.slots = this.#db
      .prepare('SELECT position, card_id AS cardId FROM binder_slots WHERE binder_id = ? ORDER BY position')
      .all(id);
    return binder;
  }

  createBinder({ name, color }) {
    const { lastInsertRowid } = this.#db
      .prepare('INSERT INTO binders (user_id, name, color, created_at) VALUES (?, ?, ?, ?)')
      .run(this.#user, cleanName(name), cleanColor(color), now());
    return this.binder(Number(lastInsertRowid));
  }

  updateBinder(id, { name, color }) {
    const current = this.binder(id);
    this.#db.prepare('UPDATE binders SET name = ?, color = ? WHERE id = ?').run(
      name === undefined ? current.name : cleanName(name),
      color === undefined ? current.color : cleanColor(color),
      id,
    );
    return this.binder(id);
  }

  deleteBinder(id) {
    this.binder(id);
    this.#db.prepare('DELETE FROM binders WHERE id = ?').run(id);
  }

  /** Put a card in a pocket; without a position it goes into the first empty pocket. */
  addToBinder(id, cardId, position) {
    if (typeof cardId !== 'string' || !cardId) throw new UserError('Which card?');
    return this.#transaction(() => {
      this.binder(id);
      let target;
      if (position === undefined || position === null) {
        const taken = new Set(
          this.#db.prepare('SELECT position FROM binder_slots WHERE binder_id = ?').all(id).map((slot) => slot.position),
        );
        target = 0;
        while (taken.has(target)) target++;
      } else {
        target = cleanPosition(position);
      }
      this.#db
        .prepare('INSERT OR REPLACE INTO binder_slots (binder_id, position, card_id) VALUES (?, ?, ?)')
        .run(id, target, String(cardId));
      return target;
    });
  }

  /** Move a card to another pocket; if that pocket is occupied the two cards swap. */
  moveSlot(id, from, to) {
    const source = cleanPosition(from);
    const target = cleanPosition(to);
    this.#transaction(() => {
      this.binder(id);
      const read = this.#db.prepare('SELECT card_id AS cardId FROM binder_slots WHERE binder_id = ? AND position = ?');
      const moving = read.get(id, source);
      if (!moving) throw new UserError('That pocket is empty.');
      const displaced = read.get(id, target);
      const remove = this.#db.prepare('DELETE FROM binder_slots WHERE binder_id = ? AND position = ?');
      const insert = this.#db.prepare('INSERT INTO binder_slots (binder_id, position, card_id) VALUES (?, ?, ?)');
      remove.run(id, source);
      remove.run(id, target);
      insert.run(id, target, moving.cardId);
      if (displaced && source !== target) insert.run(id, source, displaced.cardId);
    });
  }

  removeSlot(id, position) {
    this.binder(id);
    this.#db.prepare('DELETE FROM binder_slots WHERE binder_id = ? AND position = ?').run(id, cleanPosition(position));
  }

  // --- backup -----------------------------------------------------------------

  export() {
    return {
      app: 'pokemon-card-museum',
      version: EXPORT_VERSION,
      exportedAt: now(),
      cards: this.#db
        .prepare('SELECT card_id AS id, favorite, owned, wishlist FROM card_state WHERE user_id = ? ORDER BY card_id')
        .all(this.#user)
        .map((row) => ({ id: row.id, favorite: Boolean(row.favorite), owned: row.owned, wishlist: Boolean(row.wishlist) })),
      binders: this.binders().map(({ id, name, color }) => ({
        name,
        color,
        slots: this.binder(id).slots,
      })),
    };
  }

  /**
   * @param {object} data a file produced by export()
   * @param {'merge' | 'replace'} mode merge keeps what is here and adds the file's binders as new ones
   */
  import(data, mode = 'merge') {
    if (data?.app !== 'pokemon-card-museum' || !Array.isArray(data.cards) || !Array.isArray(data.binders)) {
      throw new UserError('This is not a Card Museum collection file.');
    }
    if (data.version > EXPORT_VERSION) throw new UserError('This file was made by a newer version of the app.');

    return this.#transaction(() => {
      if (mode === 'replace') {
        this.#db.prepare('DELETE FROM binders WHERE user_id = ?').run(this.#user); // pockets go with their binder
        this.#db.prepare('DELETE FROM card_state WHERE user_id = ?').run(this.#user);
      }

      const upsert = this.#db.prepare(`
        INSERT INTO card_state (user_id, card_id, favorite, owned, wishlist, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, card_id) DO UPDATE SET favorite = MAX(favorite, excluded.favorite),
          owned = MAX(owned, excluded.owned), wishlist = MAX(wishlist, excluded.wishlist), updated_at = excluded.updated_at`);
      for (const card of data.cards) {
        if (typeof card?.id !== 'string') continue;
        upsert.run(this.#user, card.id, Number(Boolean(card.favorite)), Math.max(0, Math.trunc(Number(card.owned)) || 0), Number(Boolean(card.wishlist)), now());
      }

      const createBinder = this.#db.prepare('INSERT INTO binders (user_id, name, color, created_at) VALUES (?, ?, ?, ?)');
      const createSlot = this.#db.prepare('INSERT OR REPLACE INTO binder_slots (binder_id, position, card_id) VALUES (?, ?, ?)');
      for (const binder of data.binders) {
        const { lastInsertRowid } = createBinder.run(this.#user, cleanName(binder.name), cleanColor(binder.color), now());
        for (const slot of binder.slots ?? []) {
          if (typeof slot?.cardId === 'string') createSlot.run(lastInsertRowid, cleanPosition(slot.position), slot.cardId);
        }
      }
      return { cards: data.cards.length, binders: data.binders.length };
    });
  }
}
