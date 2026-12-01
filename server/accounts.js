// Who may enter the museum: accounts, their passwords and their sign-in sessions.
// Lives in the same database as the collections (see userdata.js), because deleting
// an account deletes its collection in the same transaction.

import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { UserError } from './errors.js';

const derive = promisify(scrypt);

export const ROLES = ['admin', 'member'];
export const MIN_PASSWORD = 8;
const SESSION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;

const now = () => new Date().toISOString();
const digest = (token) => createHash('sha256').update(token).digest('hex');

async function hashPassword(password, salt = randomBytes(16)) {
  const key = await derive(password.normalize('NFKC'), salt, 32);
  return `scrypt:${salt.toString('base64')}:${key.toString('base64')}`;
}

async function passwordMatches(password, stored) {
  const [, salt, key] = stored.split(':');
  const expected = Buffer.from(key, 'base64');
  const actual = Buffer.from((await hashPassword(password, Buffer.from(salt, 'base64'))).split(':')[2], 'base64');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Checked against when the name is unknown, so a wrong name takes as long as a wrong password.
const NOBODY = await hashPassword(randomBytes(12).toString('hex'));

const cleanUsername = (value) => {
  const name = String(value ?? '').trim().normalize('NFKC');
  if (!/^[\p{L}\p{N}._-]{1,32}$/u.test(name)) {
    throw new UserError('A user name is 1 to 32 letters, digits, dots, dashes or underscores.');
  }
  return name;
};
const cleanPassword = (value) => {
  if (typeof value !== 'string' || value.length < MIN_PASSWORD || value.length > 200) {
    throw new UserError(`A password needs at least ${MIN_PASSWORD} characters.`);
  }
  return value;
};
const cleanRole = (value) => {
  if (!ROLES.includes(value)) throw new UserError('Unknown role.');
  return value;
};

export class Accounts {
  #db;
  /** The administrator defined in the environment; its password and role are not editable here. */
  #managed = null;

  constructor(db) {
    this.#db = db;
  }

  #public(row) {
    return row && { id: row.id, username: row.username, role: row.role, managed: row.id === this.#managed };
  }

  #find(id) {
    const row = this.#db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id);
    if (!row) throw new UserError('User not found.', 404);
    return row;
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

  /**
   * Create or refresh the administrator named in the environment. Called at every start,
   * so a forgotten password is recovered by changing the setting and restarting.
   */
  async ensureAdmin(username, password) {
    const name = cleanUsername(username);
    cleanPassword(password);
    const existing = this.#db.prepare('SELECT id, password FROM users WHERE username = ?').get(name);
    if (!existing) {
      const { lastInsertRowid } = this.#db
        .prepare('INSERT INTO users (username, password, role, created_at) VALUES (?, ?, ?, ?)')
        .run(name, await hashPassword(password), 'admin', now());
      this.#managed = Number(lastInsertRowid);
    } else {
      if (!(await passwordMatches(password, existing.password))) {
        this.#db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await hashPassword(password), existing.id);
        this.#db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
      }
      this.#db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
      this.#managed = existing.id;
    }
    return this.#managed;
  }

  hasAdmin() {
    return Boolean(this.#db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get());
  }

  // --- signing in -------------------------------------------------------------

  /** @returns {Promise<{id: number, username: string, role: string, managed: boolean} | null>} */
  async login(username, password) {
    const row = this.#db
      .prepare('SELECT id, username, role, password FROM users WHERE username = ?')
      .get(String(username ?? '').trim().normalize('NFKC'));
    const matches = await passwordMatches(String(password ?? ''), row?.password ?? NOBODY);
    return row && matches ? this.#public(row) : null;
  }

  /** @returns {string} the secret to hand to the browser; only its hash is stored */
  openSession(userId) {
    const token = randomBytes(32).toString('base64url');
    this.#db
      .prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(digest(token), userId, now(), new Date(Date.now() + SESSION_DAYS * DAY_MS).toISOString());
    this.#db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
    return token;
  }

  /**
   * The user a session cookie belongs to. A session used in the last third of its life
   * is extended, and `renew` tells the caller to send the cookie again.
   */
  userForSession(token) {
    const row = this.#db.prepare(`
      SELECT u.id, u.username, u.role, s.expires_at AS expiresAt
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(digest(token));
    if (!row || row.expiresAt < now()) return null;
    const renew = Date.parse(row.expiresAt) - Date.now() < (SESSION_DAYS / 3) * DAY_MS;
    if (renew) {
      this.#db
        .prepare('UPDATE sessions SET expires_at = ? WHERE token = ?')
        .run(new Date(Date.now() + SESSION_DAYS * DAY_MS).toISOString(), digest(token));
    }
    return { ...this.#public(row), renew };
  }

  closeSession(token) {
    this.#db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token));
  }

  /** Change one's own password; every other device is signed out. */
  async changePassword(userId, current, next, keepToken) {
    if (userId === this.#managed) {
      throw new UserError('This password is set by ADMIN_PASSWORD in the server settings.');
    }
    const row = this.#db.prepare('SELECT password FROM users WHERE id = ?').get(userId);
    if (!row || !(await passwordMatches(String(current ?? ''), row.password))) {
      throw new UserError('The current password is not right.');
    }
    const hashed = await hashPassword(cleanPassword(next));
    this.#db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashed, userId);
    this.#db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(userId, digest(keepToken ?? ''));
  }

  // --- administration ---------------------------------------------------------

  list() {
    return this.#db.prepare(`
      SELECT u.id, u.username, u.role, u.created_at AS createdAt,
             (SELECT COUNT(*) FROM card_state WHERE user_id = u.id) AS cards,
             (SELECT COUNT(*) FROM binders WHERE user_id = u.id) AS binders
      FROM users u ORDER BY u.id`).all().map((row) => ({ ...row, managed: row.id === this.#managed }));
  }

  async create({ username, password, role = 'member' }) {
    const name = cleanUsername(username);
    const hashed = await hashPassword(cleanPassword(password));
    if (this.#db.prepare('SELECT 1 FROM users WHERE username = ?').get(name)) {
      throw new UserError('That user name is taken.', 409);
    }
    const { lastInsertRowid } = this.#db
      .prepare('INSERT INTO users (username, password, role, created_at) VALUES (?, ?, ?, ?)')
      .run(name, hashed, cleanRole(role), now());
    return this.#public(this.#find(Number(lastInsertRowid)));
  }

  /** Set another user's password and/or role. */
  async update(id, { password, role }, actorId) {
    const user = this.#find(id);
    if (id === this.#managed) {
      throw new UserError('This account is defined by ADMIN_USERNAME and ADMIN_PASSWORD in the server settings.');
    }
    if (role !== undefined && cleanRole(role) !== user.role) {
      if (id === actorId) throw new UserError('You cannot change your own role.');
      this.#db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    }
    if (password !== undefined) {
      const hashed = await hashPassword(cleanPassword(password));
      this.#db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashed, id);
      this.#db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    return this.#public(this.#find(id));
  }

  /** Delete an account together with its collection. */
  remove(id, actorId) {
    this.#find(id);
    if (id === actorId) throw new UserError('You cannot delete your own account.');
    if (id === this.#managed) {
      throw new UserError('This account is defined by ADMIN_USERNAME in the server settings.');
    }
    this.#transaction(() => {
      this.#db.prepare('DELETE FROM binders WHERE user_id = ?').run(id); // pockets go with their binder
      this.#db.prepare('DELETE FROM card_state WHERE user_id = ?').run(id);
      this.#db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      this.#db.prepare('DELETE FROM users WHERE id = ?').run(id);
    });
  }
}
