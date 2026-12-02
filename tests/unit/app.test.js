// API tests against a synthetic library (see tests/fixtures/build.js). No network beyond localhost.

import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { buildApp } from '../../server/app.js';
import { frontFallback, loadCatalog } from '../../tools/lib/catalog.js';
import { fetchAssets, readManifest, verifyAssets } from '../../tools/lib/fetch.js';
import { sha256 } from '../../tools/lib/http.js';
import { syncSupplement } from '../../tools/lib/metadata.js';
import { buildFixture } from '../fixtures/build.js';

let root;
let assetsDir;
let app;
let cookie;

// Everything here is asked by a signed-in visitor; tests/unit/accounts.test.js covers who may ask what.
const ADMIN = { username: 'curator', password: 'opening-night' };
const get = async (url) => (await app.inject({ method: 'GET', url, headers: { cookie } })).json();
const send = (method, url, payload) => app.inject({ method, url, payload, headers: { cookie } });

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'museum-test-'));
  assetsDir = path.join(root, 'assets');
  await buildFixture(assetsDir);
  const webDir = path.join(root, 'web');
  await mkdir(webDir);
  await writeFile(path.join(webDir, 'index.html'), '<!doctype html><title>test</title>');
  app = await buildApp({ assetsDir, userdataDir: path.join(root, 'userdata'), webDir, admin: ADMIN });
  const signedIn = await app.inject({ method: 'POST', url: '/api/session', payload: ADMIN });
  cookie = signedIn.headers['set-cookie'].split(';')[0];
});

after(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

test('the overview lists every downloaded set in release order', async () => {
  const overview = await get('/api/overview');
  assert.equal(overview.ready, true);
  assert.equal(overview.cards, 36);
  assert.deepEqual(overview.sets.map((set) => set.id), ['fx0', 'fx1', 'fx2']);
  assert.equal(overview.sets[1].cardCount, 20);
  // Names for the Chinese interface ride along; the made-up sets have none of their own.
  assert.deepEqual(overview.sets.map((set) => set.seriesZh), ['最初系列', '剑&盾', '朱&紫']);
  assert.equal(overview.sets[1].nameZh, null);
  const card = await get('/api/cards/fx1-4');
  assert.equal(card.seriesZh, '剑&盾');
  assert.equal(card.setNameZh, null);
});

test('cards can be browsed by set, in collector order, page by page', async () => {
  const first = await get('/api/cards?set=fx1&limit=5');
  assert.equal(first.total, 20);
  assert.deepEqual(first.items.map((card) => card.number), ['1', '2', '3', '4', '5']);
  const second = await get('/api/cards?set=fx1&limit=5&offset=5');
  assert.equal(second.items[0].number, '6');
});

test('search matches name prefixes, artists and set names', async () => {
  // 3 in fx1, 2 in fx2, 1 in fx0 (including "Pikachu V")
  assert.equal((await get('/api/cards?q=pika')).total, 6);
  assert.equal((await get('/api/cards?q=arita')).total, 18);
  assert.equal((await get('/api/cards?q=fixture%20beta')).total, 12);
  assert.equal((await get('/api/cards?q=pikachu&set=fx2')).total, 2);
  assert.equal((await get('/api/cards?q=zzzz')).total, 0);
});

test('a Pokémon can be searched by its Chinese name, whole or in part, alone or with other words', async () => {
  const english = await get('/api/cards?q=pikachu');
  const chinese = await get(`/api/cards?q=${encodeURIComponent('皮卡丘')}`);
  assert.deepEqual(chinese.items.map((card) => card.id), english.items.map((card) => card.id));
  assert.equal((await get(`/api/cards?q=${encodeURIComponent('皮卡')}`)).total, 6);
  // 喷火龙 (Charizard) is the only Pokémon in the library whose name contains 龙
  assert.equal((await get(`/api/cards?q=${encodeURIComponent('龙')}`)).total, (await get('/api/cards?dex=6')).total);
  assert.equal((await get(`/api/cards?q=${encodeURIComponent('皮卡丘 beta')}`)).total, 2);
  assert.equal((await get(`/api/cards?q=${encodeURIComponent('皮卡丘ex')}`)).total, (await get('/api/cards?q=pikachu%20ex')).total);
  assert.equal((await get(`/api/cards?q=${encodeURIComponent('不存在')}`)).total, 0);
});

test('cards and species carry a Chinese name next to the printed one', async () => {
  const { items } = await get('/api/cards?q=pikachu&set=fx2');
  for (const card of items) assert.equal(card.nameZh, card.name.replace('Pikachu', '皮卡丘'));
  const card = await get(`/api/cards/${items[0].id}`);
  assert.equal(card.nameZh, items[0].nameZh);
  assert.deepEqual(card.pokemon, [{ dex: 25, name: 'Pikachu', nameZh: '皮卡丘' }]);
});

test('filters combine: rarity, year, series, Pokédex number, texture', async () => {
  assert.equal((await get('/api/cards?rarity=Rare%20Holo%20V')).total, 3);
  assert.equal((await get('/api/cards?year=1999')).total, 4);
  assert.equal((await get('/api/cards?series=Scarlet%20%26%20Violet')).total, 12);
  const pikachu = await get('/api/cards?dex=25');
  assert.equal(pikachu.total, 6);
  assert.deepEqual(pikachu.items.map((card) => card.year), [1999, 2022, 2022, 2022, 2023, 2023]);
  const real = await get('/api/cards?texture=real&limit=200');
  assert.ok(real.items.every((card) => ['authentic', 'adapted'].includes(card.fidelity)));
});

test('a card reports its printings and whether each effect is real or simulated', async () => {
  const holoV = await get('/api/cards/fx1-5');
  assert.equal(holoV.variants[0].effect, 'rare holo v');
  assert.equal(holoV.variants[0].fidelity, 'authentic');
  assert.match(holoV.variants[0].mask, /^masks\/en\/fx1\/5\.std\.webp$/);
  assert.equal(holoV.previous, 'fx1-4');
  assert.equal(holoV.next, 'fx1-6');

  const simulated = await get('/api/cards/fx1-4');
  assert.deepEqual(simulated.variants.map((variant) => [variant.fidelity, variant.mask]), [['simulated', null]]);

  const common = await get('/api/cards/fx2-1');
  assert.deepEqual(common.variants.map((variant) => variant.key), ['std', 'reverse']);
  assert.equal(common.variants[0].fidelity, null);
  assert.equal(common.variants[1].effect, 'common reverse holo');

  assert.equal((await send('GET', '/api/cards/nope-1')).statusCode, 404);
});

test('two cards that share a collector number keep separate images', async () => {
  const original = await get('/api/cards/fx0-2');
  const reprint = await get('/api/cards/fx0-2_A');
  assert.equal(original.number, '2');
  assert.equal(reprint.number, '2');
  assert.notEqual(reprint.name, original.name);
  assert.notEqual(reprint.front, original.front);
  assert.notEqual(reprint.thumb, original.thumb);
  const [a, b] = await Promise.all([send('GET', `/media/${original.front}`), send('GET', `/media/${reprint.front}`)]);
  assert.equal(a.statusCode, 200);
  assert.equal(b.statusCode, 200);
  assert.notDeepEqual(a.rawPayload, b.rawPayload);
});

test('the Pokédex lists each species once with its card count', async () => {
  const pokemon = await get('/api/pokemon');
  assert.equal(pokemon.length, 8);
  assert.deepEqual(pokemon[0], { dex: 1, name: 'Bulbasaur', nameZh: '妙蛙种子', cardCount: 6, thumb: pokemon[0].thumb });
  // "Pikachu V" and "Pikachu ex" cards still belong to Pikachu.
  assert.equal(pokemon.find((species) => species.dex === 25).name, 'Pikachu');
});

test('only display assets are served; raw downloads and the database are not', async () => {
  assert.equal((await send('GET', '/media/fronts/en/fx1/1.png')).statusCode, 200);
  assert.equal((await send('GET', '/media/masks/en/fx1/5.std.webp')).statusCode, 200);
  assert.equal((await send('GET', '/media/catalog.sqlite')).statusCode, 404);
  assert.equal((await send('GET', '/media/metadata/ptcg/sets.json')).statusCode, 404);
  assert.equal((await send('GET', '/media/textures/en/fx1/5.std.foil.png')).statusCode, 404);
  assert.equal((await send('GET', '/media/fronts/../catalog.sqlite')).statusCode, 404);
});

test('the owner can supply a logo and a background pattern; without them nothing breaks', async () => {
  assert.equal((await send('GET', '/media/brand/logo.png')).statusCode, 404);
  await mkdir(path.join(assetsDir, 'brand'));
  await writeFile(path.join(assetsDir, 'brand/logo.png'), 'not really a png');
  const logo = await send('GET', '/media/brand/logo.png');
  assert.equal(logo.statusCode, 200);
  assert.equal(logo.headers['content-type'], 'image/png');
});

test('favorites, owned counts and the wishlist are stored per card', async () => {
  const saved = (await send('PUT', '/api/collection/cards/fx1-5', { favorite: true, owned: 3 })).json();
  assert.deepEqual(saved, { favorite: true, owned: 3, wishlist: false, binders: [] });
  await send('PUT', '/api/collection/cards/fx2-4', { wishlist: true });
  assert.deepEqual(await get('/api/collection/summary'), { favorites: 1, owned: 1, copies: 3, wishlist: 1 });
  const owned = await get('/api/collection/lists/owned');
  assert.equal(owned[0].card.name, 'Mewtwo V');
  assert.equal(owned[0].owned, 3);
  // Negative counts are clamped rather than stored.
  assert.equal((await send('PUT', '/api/collection/cards/fx1-5', { owned: -4 })).json().owned, 0);
});

test('a binder holds cards in pockets that can be filled, swapped and emptied', async () => {
  const binder = (await send('POST', '/api/binders', { name: '  Favorites  ', color: 'navy' })).json();
  assert.equal(binder.name, 'Favorites');
  const url = `/api/binders/${binder.id}`;

  for (const cardId of ['fx1-1', 'fx1-2', 'fx1-3']) await send('POST', `${url}/cards`, { cardId });
  assert.equal((await send('POST', `${url}/cards`, { cardId: 'fx2-1', position: 12 })).json().position, 12);
  let slots = (await get(url)).slots;
  assert.deepEqual(slots.map((slot) => [slot.position, slot.cardId]), [[0, 'fx1-1'], [1, 'fx1-2'], [2, 'fx1-3'], [12, 'fx2-1']]);
  assert.equal(slots[0].card.name, 'Pikachu');

  await send('PUT', `${url}/slots`, { from: 0, to: 2 }); // swap two cards
  await send('PUT', `${url}/slots`, { from: 1, to: 5 }); // move into an empty pocket
  await send('DELETE', `${url}/slots/12`);
  slots = (await get(url)).slots;
  assert.deepEqual(slots.map((slot) => [slot.position, slot.cardId]), [[0, 'fx1-3'], [2, 'fx1-1'], [5, 'fx1-2']]);

  // The next card without a position takes the first empty pocket.
  assert.equal((await send('POST', `${url}/cards`, { cardId: 'fx1-9' })).json().position, 1);
  assert.deepEqual((await get('/api/collection/cards/fx1-9')).binders, [binder.id]);

  assert.equal((await send('PUT', `${url}/slots`, { from: 40, to: 1 })).statusCode, 400);
  assert.equal((await send('POST', '/api/binders', { name: '   ' })).statusCode, 400);
  assert.equal((await send('GET', '/api/binders/9999')).statusCode, 404);
});

test('a collection survives an export and a replace-import', async () => {
  const backup = await get('/api/collection/export');
  assert.equal(backup.app, 'pokemon-card-museum');
  assert.equal(backup.binders.length, 1);

  await send('PUT', '/api/collection/cards/fx0-1', { favorite: true });
  await send('POST', '/api/binders', { name: 'Scratch' });
  const result = (await send('POST', '/api/collection/import', { data: backup, mode: 'replace' })).json();
  assert.deepEqual(result, { cards: backup.cards.length, binders: 1 });

  assert.deepEqual(await get('/api/collection/export').then(({ cards, binders }) => ({ cards, binders })), {
    cards: backup.cards,
    binders: backup.binders,
  });
  assert.equal((await send('POST', '/api/collection/import', { data: { hello: 'world' } })).statusCode, 400);
});

test('collection data persists across an app restart', async () => {
  await app.close();
  app = await buildApp({ assetsDir, userdataDir: path.join(root, 'userdata'), webDir: path.join(root, 'web'), admin: ADMIN });
  // Still signed in: sessions are kept with the collection.
  assert.equal((await get('/api/binders')).length, 1);
  assert.equal((await get('/api/collection/cards/fx2-4')).wishlist, true);
});

test('a deleted file is reported by verify and restored by the next fetch without re-downloading the rest', async () => {
  const catalog = await loadCatalog(assetsDir);
  const thumb = path.join(assetsDir, 'thumbnails/en/fx1/7.webp');
  await rm(thumb);
  const broken = await verifyAssets(assetsDir, catalog);
  assert.deepEqual(broken.missing.map((file) => file.path), ['thumbnails/en/fx1/7.webp']);

  const totals = await fetchAssets(assetsDir, catalog, { log: () => {} });
  assert.equal(totals.downloaded, 0);
  assert.equal(totals.failed, 0);
  assert.ok((await stat(thumb)).size > 0);
  assert.equal((await verifyAssets(assetsDir, catalog)).missing.length, 0);
});

test('a missing source file is recorded as an error instead of stopping the run', async () => {
  const catalog = await loadCatalog(assetsDir);
  await rm(path.join(assetsDir, 'fronts/en/fx0/1.png'));
  const selection = { sets: catalog.sets.filter((set) => set.id === 'fx0'), cards: catalog.cards.filter((card) => card.setId === 'fx0') };
  // The fixture's "remote" host does not exist, so this download must fail, quickly and quietly.
  const totals = await fetchAssets(assetsDir, selection, { log: () => {}, retries: 0 });
  assert.equal(totals.failed, 1);
  const verify = await verifyAssets(assetsDir, selection);
  assert.ok(verify.missing.some((file) => file.path === 'fronts/en/fx0/1.png'));
});

test('a card image that is gone from its usual host is taken from the fallback host', async () => {
  const image = await readFile(path.join(assetsDir, 'fronts/en/fx0/2.png'));
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    if (request.url.startsWith('/fallback/')) response.writeHead(200, { 'content-type': 'image/png' }).end(image);
    else response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const catalog = await loadCatalog(assetsDir);
    const front = 'fronts/en/fx0/1.png';
    await rm(path.join(assetsDir, front), { force: true });
    const cards = catalog.cards
      .filter((card) => card.setId === 'fx0')
      .map((card) => (card.front.path === front
        ? { ...card, front: { ...card.front, url: `${origin}/gone/1.png`, fallbackUrl: `${origin}/fallback/fx0-1` } }
        : card));
    const selection = { sets: catalog.sets.filter((set) => set.id === 'fx0'), cards };

    const totals = await fetchAssets(assetsDir, selection, { log: () => {}, retries: 0 });
    assert.deepEqual(requests, ['/gone/1.png', '/fallback/fx0-1']);
    assert.equal(totals.failed, 0);
    assert.equal(totals.downloaded, 1);
    assert.deepEqual(await readFile(path.join(assetsDir, front)), image);
    const manifest = await readManifest(assetsDir, 'en', 'fx0');
    assert.equal(manifest.files[front].source, `${origin}/fallback/fx0-1`);
    assert.deepEqual(manifest.errors, {});
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the picture a host serves in place of a missing card is never kept as that card', async () => {
  const standIn = await readFile(path.join(assetsDir, 'fronts/en/fx0/2.png'));
  // Answers 404 on the usual address and "200, here is our stand-in picture" on the fallback.
  const server = createServer((request, response) => {
    if (request.url.startsWith('/fallback/')) response.writeHead(200, { 'content-type': 'image/png' }).end(standIn);
    else response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const catalog = await loadCatalog(assetsDir);
    const front = 'fronts/en/fx0/1.png';
    const kept = await readFile(path.join(assetsDir, front));
    await rm(path.join(assetsDir, front));
    const cards = catalog.cards
      .filter((card) => card.setId === 'fx0')
      .map((card) => (card.front.path === front
        ? { ...card, front: { ...card.front, url: `${origin}/gone/1.png`, fallbackUrl: `${origin}/fallback/fx0-1` } }
        : card));
    const selection = { sets: catalog.sets.filter((set) => set.id === 'fx0'), cards };

    const totals = await fetchAssets(assetsDir, selection, { log: () => {}, retries: 0, standIns: new Set([sha256(standIn)]) });
    assert.equal(totals.failed, 1);
    assert.equal(totals.downloaded, 0);
    assert.equal(await stat(path.join(assetsDir, front)).catch(() => null), null);
    const manifest = await readManifest(assetsDir, 'en', 'fx0');
    assert.equal(manifest.errors[front].permanent, true);
    await writeFile(path.join(assetsDir, front), kept); // leave the library whole for later tests
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('sets the upstream card list does not carry come from the supplement; upstream wins where both have a set', async () => {
  const library = path.join(root, 'supplemented');
  await cp(path.join(assetsDir, 'metadata'), path.join(library, 'metadata'), { recursive: true });
  const supplement = path.join(library, 'metadata/supplement');
  await syncSupplement(supplement, () => {});

  const catalog = await loadCatalog(library);
  const set = catalog.sets.find((candidate) => candidate.id === 'mcd26');
  assert.deepEqual([set.name, set.series, set.releaseDate, set.cardCount], ["McDonald's Collection 2026", 'Other', '2026-11-03', 15]);
  assert.deepEqual(set.images.map((image) => image.path), ['sets/mcd26/logo.png', 'sets/mcd26/symbol.png']);
  for (const id of ['mcd23', 'mcd24', 'mcd26']) {
    const cards = catalog.cards.filter((card) => card.setId === id);
    assert.deepEqual(cards.map((card) => card.id), Array.from({ length: 15 }, (_, index) => `${id}-${index + 1}`));
    for (const card of cards) {
      assert.equal(card.front.url, `https://images.scrydex.com/pokemon/${card.id}/large`);
      assert.equal(card.supertype, 'Pokémon');
      assert.ok(card.name && card.artist && /^\d+$/.test(card.hp), card.id);
      assert.ok(card.types.length === 1 && card.dex.length === 1 && card.subtypes.length === 1, card.id);
    }
  }
  assert.equal(catalog.cards.find((card) => card.id === 'mcd26-4').name, 'Pikachu');

  const sets = JSON.parse(await readFile(path.join(supplement, 'sets.json'), 'utf8'));
  await writeFile(path.join(supplement, 'sets.json'), JSON.stringify([...sets, { id: 'fx0', name: 'Impostor', series: 'Other', releaseDate: '2000/01/01' }]));
  const again = await loadCatalog(library);
  assert.deepEqual(again.sets.filter((candidate) => candidate.id === 'fx0').map((candidate) => candidate.name), ['Fixture Classic']);
  assert.equal(again.cards.length, catalog.cards.length);
});

test('every card image has a fallback address on the newer image host, unless it already lives there', async () => {
  const catalog = await loadCatalog(assetsDir);
  const card = catalog.cards.find((candidate) => candidate.id === 'fx0-2_A');
  assert.equal(card.front.fallbackUrl, 'https://images.scrydex.com/pokemon/fx0-2_A/large');
  assert.equal(frontFallback('me55-1', 'https://images.scrydex.com/pokemon/me55-1/large'), null);
  assert.equal(frontFallback('fx0-1', null), null);
});
