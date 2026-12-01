// Who may see and change what: signing in, one collection per account, the administrator's
// extra powers, and the library jobs behind the admin page. Synthetic library, no network.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { buildApp } from '../../server/app.js';
import { buildFixture } from '../fixtures/build.js';

const ADMIN = { username: 'curator', password: 'opening-night' };
const GUEST = { username: 'ash', password: 'pallet-town' };

let root;
let assetsDir;
let webDir;
let app;
let admin;
let guest;

const start = (userdata, adminAccount = ADMIN) =>
  buildApp({ assetsDir, userdataDir: path.join(root, userdata), webDir, admin: adminAccount });

/** A browser: remembers the session cookie it was given. */
function visitor(target = app) {
  let cookie = '';
  const send = async (method, url, payload, headers = {}) => {
    const response = await target.inject({ method, url, payload, headers: { cookie, ...headers } });
    const set = response.headers['set-cookie'];
    if (set) cookie = set.split(';')[0];
    return response;
  };
  return {
    send,
    get: async (url) => (await send('GET', url)).json(),
    status: async (method, url, payload) => (await send(method, url, payload)).statusCode,
    signIn: (account, headers) => send('POST', '/api/session', account, headers),
  };
}

async function signedIn(account, target = app) {
  const browser = visitor(target);
  assert.equal((await browser.signIn(account)).statusCode, 200);
  return browser;
}

/** Run a library job to its end and return the status afterwards. */
async function job(kind, options = {}) {
  assert.equal(await admin.status('POST', '/api/admin/library/jobs', { kind, ...options }), 202);
  for (let tries = 0; tries < 600; tries++) {
    const status = await admin.get('/api/admin/library');
    if (!status.job) return status;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`The ${kind} job did not finish.`);
}

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'museum-accounts-'));
  assetsDir = path.join(root, 'assets');
  await buildFixture(assetsDir);
  webDir = path.join(root, 'web');
  await mkdir(webDir);
  await writeFile(path.join(webDir, 'index.html'), '<!doctype html><title>test</title>');
  app = await start('userdata');
  admin = await signedIn(ADMIN);
  assert.equal(await admin.status('POST', '/api/admin/users', GUEST), 200);
  guest = await signedIn(GUEST);
});

after(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

test('without signing in, only the sign-in page itself can be loaded', async () => {
  const stranger = visitor();
  assert.equal(await stranger.status('GET', '/'), 200);
  assert.equal(await stranger.status('GET', '/api/health'), 200);
  assert.deepEqual(await stranger.get('/api/session'), { user: null, ready: true });

  for (const url of [
    '/api/overview',
    '/api/cards?q=pika',
    '/api/cards/fx1-1',
    '/api/pokemon',
    '/api/collection/summary',
    '/api/collection/export',
    '/api/binders',
    '/api/admin/users',
    '/api/admin/library',
    '/media/fronts/en/fx1/1.png',
    '/media/thumbnails/en/fx1/1.webp',
    '/media/backs/pokemon.jpg',
  ]) {
    assert.equal(await stranger.status('GET', url), 401, url);
  }
  assert.equal(await stranger.status('PUT', '/api/collection/cards/fx1-1', { favorite: true }), 401);
  assert.equal(await stranger.status('POST', '/api/admin/library/jobs', { kind: 'survey' }), 401);
  // Spelling the path differently does not get around the door.
  for (const url of ['/%6dedia/fronts/en/fx1/1.png', '//media/fronts/en/fx1/1.png', '/media/./fronts/en/fx1/1.png', '/MEDIA/fronts/en/fx1/1.png']) {
    assert.notEqual(await stranger.status('GET', url), 200, url);
  }
  // A made-up or expired cookie is as good as none.
  const forged = await app.inject({ method: 'GET', url: '/api/overview', headers: { cookie: 'museum_session=nonsense' } });
  assert.equal(forged.statusCode, 401);
});

test('signing in gives a cookie scripts cannot read; signing out ends it', async () => {
  const browser = visitor();
  assert.equal((await browser.signIn({ username: GUEST.username, password: 'wrong-password' })).statusCode, 401);
  assert.equal((await browser.signIn({ username: 'nobody', password: GUEST.password })).statusCode, 401);
  assert.equal((await browser.signIn({})).statusCode, 401);

  // User names are not case sensitive; passwords are.
  const response = await browser.signIn({ username: 'ASH', password: GUEST.password });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().user, { id: 2, username: 'ash', role: 'member', managed: false });
  const cookie = response.headers['set-cookie'];
  assert.match(cookie, /^museum_session=[\w-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
  // Reached over HTTPS (a tunnel says so), the cookie is also kept off plain HTTP.
  const tunneled = await visitor().signIn(GUEST, { 'x-forwarded-proto': 'https' });
  assert.match(tunneled.headers['set-cookie'], /; Secure$/);

  assert.equal((await browser.get('/api/session')).user.username, 'ash');
  assert.equal(await browser.status('GET', '/api/overview'), 200);
  assert.equal(await browser.status('DELETE', '/api/session'), 204);
  assert.equal(await browser.status('GET', '/api/overview'), 401);
  // The old cookie value is dead on the server too, not just forgotten by the browser.
  const replay = await app.inject({ method: 'GET', url: '/api/overview', headers: { cookie: cookie.split(';')[0] } });
  assert.equal(replay.statusCode, 401);
});

test('an address that keeps guessing passwords is made to wait', async () => {
  const guesser = { 'cf-connecting-ip': '203.0.113.9' };
  const browser = visitor();
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal((await browser.signIn({ username: ADMIN.username, password: `guess-${attempt}` }, guesser)).statusCode, 401);
  }
  assert.equal((await browser.signIn(ADMIN, guesser)).statusCode, 429);
  // Other visitors are not held up.
  assert.equal((await visitor().signIn(ADMIN, { 'cf-connecting-ip': '203.0.113.10' })).statusCode, 200);
});

test('card images may be kept by the browser but not by a shared cache in front of the app', async () => {
  const image = await admin.send('GET', '/media/fronts/en/fx1/1.png');
  assert.equal(image.statusCode, 200);
  assert.equal(image.headers['cache-control'], 'private, max-age=604800');
  assert.equal((await admin.send('GET', '/api/overview')).headers['cache-control'], 'no-store');
});

test('no other site can put the app in a frame', async () => {
  for (const url of ['/', '/api/session', '/media/fronts/en/fx1/1.png']) {
    const response = await admin.send('GET', url);
    assert.equal(response.headers['x-frame-options'], 'DENY', url);
    assert.equal(response.headers['x-content-type-options'], 'nosniff', url);
  }
});

test('each account has its own collection', async () => {
  await admin.send('PUT', '/api/collection/cards/fx1-5', { favorite: true, owned: 2 });
  const binder = (await admin.send('POST', '/api/binders', { name: 'Curator picks' })).json();
  await admin.send('POST', `/api/binders/${binder.id}/cards`, { cardId: 'fx1-1' });

  assert.deepEqual(await guest.get('/api/collection/summary'), { favorites: 0, owned: 0, copies: 0, wishlist: 0 });
  assert.deepEqual(await guest.get('/api/binders'), []);
  assert.deepEqual(await guest.get('/api/collection/cards/fx1-5'), { favorite: false, owned: 0, wishlist: false, binders: [] });
  assert.deepEqual(await guest.get('/api/collection/cards/fx1-1'), { favorite: false, owned: 0, wishlist: false, binders: [] });

  // The same card, marked differently by each.
  await guest.send('PUT', '/api/collection/cards/fx1-5', { wishlist: true });
  assert.deepEqual(await admin.get('/api/collection/cards/fx1-5'), { favorite: true, owned: 2, wishlist: false, binders: [] });
  assert.deepEqual((await guest.get('/api/collection/lists/wishlist')).map((slot) => slot.cardId), ['fx1-5']);
  assert.deepEqual(await admin.get('/api/collection/lists/wishlist'), []);
});

test("another account's binder cannot be read, filled, rearranged or deleted", async () => {
  const [binder] = await admin.get('/api/binders');
  const url = `/api/binders/${binder.id}`;
  assert.equal(await guest.status('GET', url), 404);
  assert.equal(await guest.status('PUT', url, { name: 'Mine now' }), 404);
  assert.equal(await guest.status('POST', `${url}/cards`, { cardId: 'fx1-2' }), 404);
  assert.equal(await guest.status('PUT', `${url}/slots`, { from: 0, to: 3 }), 404);
  assert.equal(await guest.status('DELETE', `${url}/slots/0`), 404);
  assert.equal(await guest.status('DELETE', url), 404);

  const mine = (await guest.send('POST', '/api/binders', { name: 'Ash' })).json();
  await guest.send('POST', `/api/binders/${mine.id}/cards`, { cardId: 'fx2-1' });
  // Replacing one's collection from a backup replaces only one's own.
  const backup = await guest.get('/api/collection/export');
  assert.deepEqual(backup.binders.map((entry) => entry.name), ['Ash']);
  assert.equal(await guest.status('POST', '/api/collection/import', { data: backup, mode: 'replace' }), 200);

  const untouched = await admin.get(url);
  assert.equal(untouched.name, 'Curator picks');
  assert.deepEqual(untouched.slots.map((slot) => [slot.position, slot.cardId]), [[0, 'fx1-1']]);
  assert.equal((await admin.get('/api/collection/cards/fx1-5')).owned, 2);
});

test('only an administrator can manage accounts and the library', async () => {
  assert.equal(await guest.status('GET', '/api/admin/users'), 403);
  assert.equal(await guest.status('POST', '/api/admin/users', { username: 'misty', password: 'cerulean-gym' }), 403);
  assert.equal(await guest.status('DELETE', '/api/admin/users/1'), 403);
  assert.equal(await guest.status('GET', '/api/admin/library'), 403);
  assert.equal(await guest.status('POST', '/api/admin/library/jobs', { kind: 'fetch', sets: 'all' }), 403);

  const users = await admin.get('/api/admin/users');
  assert.deepEqual(
    users.map(({ username, role, managed, cards, binders }) => ({ username, role, managed, cards, binders })),
    [
      { username: 'curator', role: 'admin', managed: true, cards: 1, binders: 1 },
      { username: 'ash', role: 'member', managed: false, cards: 1, binders: 1 },
    ],
  );
});

test('the administrator creates accounts, resets passwords, changes roles and deletes accounts', async () => {
  assert.equal(await admin.status('POST', '/api/admin/users', { username: 'ash', password: 'another-one' }), 409);
  assert.equal(await admin.status('POST', '/api/admin/users', { username: 'Ash', password: 'another-one' }), 409);
  assert.equal(await admin.status('POST', '/api/admin/users', { username: 'misty', password: 'short' }), 400);
  assert.equal(await admin.status('POST', '/api/admin/users', { username: 'two words', password: 'cerulean-gym' }), 400);
  const misty = (await admin.send('POST', '/api/admin/users', { username: 'misty', password: 'cerulean-gym' })).json();
  assert.deepEqual(misty, { id: 3, username: 'misty', role: 'member', managed: false });

  const browser = await signedIn({ username: 'misty', password: 'cerulean-gym' });
  await browser.send('PUT', '/api/collection/cards/fx0-1', { favorite: true });

  // A reset signs the account out everywhere and retires the old password.
  assert.equal(await admin.status('PUT', '/api/admin/users/3', { password: 'cascade-badge' }), 200);
  assert.equal(await browser.status('GET', '/api/overview'), 401);
  assert.equal((await browser.signIn({ username: 'misty', password: 'cerulean-gym' })).statusCode, 401);
  assert.equal((await browser.signIn({ username: 'misty', password: 'cascade-badge' })).statusCode, 200);

  assert.equal(await browser.status('GET', '/api/admin/users'), 403);
  assert.equal((await admin.send('PUT', '/api/admin/users/3', { role: 'admin' })).json().role, 'admin');
  assert.equal(await browser.status('GET', '/api/admin/users'), 200);

  // Nobody removes or demotes themselves, and the account from the server settings stays as set there.
  assert.equal(await browser.status('DELETE', '/api/admin/users/3'), 400);
  assert.equal(await browser.status('PUT', '/api/admin/users/3', { role: 'member' }), 400);
  assert.equal(await browser.status('DELETE', '/api/admin/users/1'), 400);
  assert.equal(await browser.status('PUT', '/api/admin/users/1', { password: 'taken-over-now' }), 400);
  assert.equal(await browser.status('PUT', '/api/admin/users/1', { role: 'member' }), 400);
  assert.equal(await admin.status('DELETE', '/api/admin/users/99'), 404);

  // Deleting an account takes its collection and its sessions with it.
  assert.equal(await admin.status('DELETE', '/api/admin/users/3'), 204);
  assert.equal(await browser.status('GET', '/api/overview'), 401);
  assert.equal((await browser.signIn({ username: 'misty', password: 'cascade-badge' })).statusCode, 401);
  assert.deepEqual((await admin.get('/api/admin/users')).map((user) => user.username), ['curator', 'ash']);
  // A new account never inherits a deleted one's cards.
  await admin.send('POST', '/api/admin/users', { username: 'brock', password: 'pewter-city' });
  const brock = await signedIn({ username: 'brock', password: 'pewter-city' });
  assert.deepEqual(await brock.get('/api/collection/summary'), { favorites: 0, owned: 0, copies: 0, wishlist: 0 });
});

test('a member changes their own password; other devices are signed out', async () => {
  const phone = await signedIn(GUEST);
  assert.equal(await guest.status('PUT', '/api/account/password', { current: 'not-it', next: 'viridian-forest' }), 400);
  assert.equal(await guest.status('PUT', '/api/account/password', { current: GUEST.password, next: 'short' }), 400);
  assert.equal(await guest.status('PUT', '/api/account/password', { current: GUEST.password, next: 'viridian-forest' }), 204);
  assert.equal(await guest.status('GET', '/api/overview'), 200);
  assert.equal(await phone.status('GET', '/api/overview'), 401);
  assert.equal((await phone.signIn(GUEST)).statusCode, 401);
  assert.equal((await phone.signIn({ ...GUEST, password: 'viridian-forest' })).statusCode, 200);
  // The administrator from the server settings changes theirs there.
  assert.equal(await admin.status('PUT', '/api/account/password', { current: ADMIN.password, next: 'closing-night' }), 400);
});

test("the administrator's password follows the server settings", async () => {
  const other = await start('userdata-settings');
  await other.close();

  const changed = await start('userdata-settings', { ...ADMIN, password: 'second-season' });
  try {
    assert.equal((await visitor(changed).signIn(ADMIN)).statusCode, 401);
    assert.equal((await visitor(changed).signIn({ ...ADMIN, password: 'second-season' })).statusCode, 200);
  } finally {
    await changed.close();
  }
});

test('with no administrator set, nobody gets in and the app says so', async () => {
  const closed = await start('userdata-closed', {});
  try {
    const stranger = visitor(closed);
    assert.deepEqual(await stranger.get('/api/session'), { user: null, ready: false });
    assert.equal((await stranger.signIn({ username: 'admin', password: '' })).statusCode, 401);
    assert.equal(await stranger.status('GET', '/api/overview'), 401);
  } finally {
    await closed.close();
  }
});

test('a collection from before accounts existed becomes the administrator\'s, and a copy of the old file is kept', async () => {
  const dir = path.join(root, 'userdata-old');
  await mkdir(dir);
  const old = new DatabaseSync(path.join(dir, 'museum.sqlite'));
  old.exec(`
    CREATE TABLE card_state (card_id TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0, owned INTEGER NOT NULL DEFAULT 0,
      wishlist INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE binders (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'oxblood', created_at TEXT NOT NULL);
    CREATE TABLE binder_slots (binder_id INTEGER NOT NULL REFERENCES binders (id) ON DELETE CASCADE, position INTEGER NOT NULL,
      card_id TEXT NOT NULL, PRIMARY KEY (binder_id, position)) WITHOUT ROWID;
    INSERT INTO card_state VALUES ('fx1-5', 1, 3, 0, '2026-01-01T00:00:00.000Z'), ('fx2-4', 0, 0, 1, '2026-01-02T00:00:00.000Z');
    INSERT INTO binders (name, color, created_at) VALUES ('Old favorites', 'navy', '2026-01-01T00:00:00.000Z');
    INSERT INTO binder_slots VALUES (1, 0, 'fx1-1'), (1, 4, 'fx1-2');
  `);
  old.close();

  // Started once before the administrator is set: the collection waits, untouched.
  await (await start('userdata-old', {})).close();
  assert.ok(existsSync(path.join(dir, 'museum.before-accounts.sqlite')));

  const migrated = await start('userdata-old');
  try {
    const owner = await signedIn(ADMIN, migrated);
    assert.deepEqual(await owner.get('/api/collection/summary'), { favorites: 1, owned: 1, copies: 3, wishlist: 1 });
    const [binder] = await owner.get('/api/binders');
    assert.deepEqual({ name: binder.name, color: binder.color, cardCount: binder.cardCount }, { name: 'Old favorites', color: 'navy', cardCount: 2 });
    assert.deepEqual((await owner.get(`/api/binders/${binder.id}`)).slots.map((slot) => [slot.position, slot.cardId]), [[0, 'fx1-1'], [4, 'fx1-2']]);

    await owner.send('POST', '/api/admin/users', GUEST);
    const newcomer = await signedIn(GUEST, migrated);
    assert.deepEqual(await newcomer.get('/api/binders'), []);
    assert.equal(await newcomer.status('GET', `/api/binders/${binder.id}`), 404);
  } finally {
    await migrated.close();
  }

  // The copy is the file as it was.
  const copy = new DatabaseSync(path.join(dir, 'museum.before-accounts.sqlite'), { readOnly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM card_state').get().n, 2);
  assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('binders') WHERE name = 'user_id'").get().n, 0);
  copy.close();
});

test('the admin page sees every set and how much of it is on disk', async () => {
  const status = await job('survey');
  assert.deepEqual(
    status.results.survey.sets.map(({ id, cards, expected, present }) => ({ id, cards, complete: expected > 0 && present === expected })),
    [
      { id: 'fx0', cards: 4, complete: true },
      { id: 'fx1', cards: 20, complete: true },
      { id: 'fx2', cards: 12, complete: true },
    ],
  );
  assert.equal(status.overview.cards, 36);
  assert.ok(status.freeBytes > 0);
});

test('a library job finds a missing file and the next download puts it back', async () => {
  const thumb = path.join(assetsDir, 'thumbnails/en/fx1/7.webp');
  await rm(thumb);
  const gap = (await job('survey')).results.survey.sets.find((set) => set.id === 'fx1');
  assert.equal(gap.expected - gap.present, 1);

  const checked = (await job('verify', { sets: 'all' })).results.verify;
  assert.deepEqual({ missing: checked.missing, missingSets: checked.missingSets, corrupt: checked.corrupt }, { missing: 1, missingSets: ['fx1'], corrupt: 0 });

  const status = await job('fetch', { sets: ['fx1'] });
  const fetched = status.results.fetch;
  assert.deepEqual(
    { cards: fetched.cards, done: fetched.done, downloaded: fetched.downloaded, failed: fetched.failed, stopped: fetched.stopped },
    { cards: 20, done: 20, downloaded: 0, failed: 0, stopped: false },
  );
  assert.ok((await stat(thumb)).size > 0);
  // The download re-indexes and re-surveys, so the page is up to date without asking again.
  assert.equal(fetched.indexed.cards, 36);
  const fx1 = status.results.survey.sets.find((set) => set.id === 'fx1');
  assert.equal(fx1.present, fx1.expected);
  assert.equal((await job('verify', { sets: ['fx1'] })).results.verify.missing, 0);
});

test('one library job at a time; a job can be stopped; a bad request starts nothing', async () => {
  assert.equal(await admin.status('POST', '/api/admin/library/jobs', { kind: 'format-disk' }), 400);
  assert.equal(await admin.status('POST', '/api/admin/library/jobs', { kind: 'fetch' }), 400);
  assert.equal(await admin.status('POST', '/api/admin/library/jobs', { kind: 'fetch', sets: ['--all; rm -rf /'] }), 400);
  assert.equal((await admin.get('/api/admin/library')).job, null);

  assert.equal(await admin.status('POST', '/api/admin/library/jobs', { kind: 'verify', sets: 'all', deep: true }), 202);
  assert.equal(await admin.status('POST', '/api/admin/library/jobs', { kind: 'index' }), 409);
  const stopping = (await admin.send('DELETE', '/api/admin/library/jobs/current')).json();
  assert.equal(stopping.job.stopping, true);
  for (let tries = 0; tries < 200 && (await admin.get('/api/admin/library')).job; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const status = await admin.get('/api/admin/library');
  assert.equal(status.job, null);
  assert.equal(status.results.verify.stopped, true);

  // A set that does not exist is reported, not silently skipped.
  const failed = (await job('plan', { sets: ['nope'] })).results.plan;
  assert.match(failed.error, /Unknown set/);
});
