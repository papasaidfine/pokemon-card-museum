// HTTP app: the built web UI, card media straight from the asset directory,
// and a small JSON API. Everything is served from local disk; nothing here
// talks to the internet.

import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { Catalog } from './catalog.js';
import { UserData, UserError } from './userdata.js';

// Only these asset folders are web-visible; raw textures, metadata and manifests are not.
const MEDIA_DIRS = ['fronts', 'thumbnails', 'foils', 'masks', 'backs', 'sets', 'brand'];

/**
 * @param {{assetsDir: string, userdataDir: string, webDir: string, logger?: boolean}} config
 */
export async function buildApp({ assetsDir, userdataDir, webDir, logger = false }) {
  const app = Fastify({ logger, bodyLimit: 20 * 1024 * 1024 });
  const catalog = new Catalog(assetsDir);
  const userdata = new UserData(userdataDir);
  app.addHook('onClose', () => userdata.close());

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof UserError) return reply.code(error.status).send({ error: error.message });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: error.message });
    request.log.error(error);
    return reply.code(500).send({ error: 'Internal error' });
  });

  await app.register(fastifyStatic, {
    root: assetsDir,
    prefix: '/media/',
    index: false,
    maxAge: '7d',
    allowedPath: (pathName) => MEDIA_DIRS.some((dir) => pathName.startsWith(`/${dir}/`)),
  });
  await app.register(fastifyStatic, {
    root: webDir,
    prefix: '/',
    decorateReply: false,
    setHeaders: (reply, filePath) => {
      // Hashed build output never changes; index.html must always be revalidated.
      const immutable = filePath.includes(`${webDir}/assets/`);
      reply.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });

  // Collection data changes from other devices; never let a browser cache the API.
  app.addHook('onSend', async (request, reply) => {
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });

  // --- card library (read-only) ---------------------------------------------

  app.get('/api/health', () => ({ ok: true }));
  app.get('/api/overview', () => catalog.overview());
  app.get('/api/facets', () => catalog.facets());
  app.get('/api/artists', (request) => catalog.artists(request.query.q));
  app.get('/api/pokemon', () => catalog.pokemon());
  app.get('/api/cards', (request) => catalog.cards(request.query));
  app.get('/api/cards/:id', (request, reply) => {
    const card = catalog.card(request.params.id);
    return card ?? reply.code(404).send({ error: 'Card not found' });
  });

  // --- personal collection ----------------------------------------------------

  const binderId = (request) => Number(request.params.id);
  // Slots refer to cards by id; a card that is not downloaded (yet) shows up as `card: null`.
  const withCards = (slots) => {
    const cards = new Map(catalog.cardsById(slots.map((slot) => slot.cardId)).map((card) => [card.id, card]));
    return slots.map((slot) => ({ ...slot, card: cards.get(slot.cardId) ?? null }));
  };

  app.get('/api/collection/summary', () => userdata.summary());
  app.get('/api/collection/lists/:name', (request) => withCards(userdata.list(request.params.name)));
  app.get('/api/collection/cards/:id', (request) => userdata.state(request.params.id));
  app.put('/api/collection/cards/:id', (request) => userdata.setState(request.params.id, request.body ?? {}));
  app.get('/api/collection/export', (request, reply) => {
    const stamp = new Date().toISOString().slice(0, 10);
    reply.header('content-disposition', `attachment; filename="card-museum-collection-${stamp}.json"`);
    return userdata.export();
  });
  app.post('/api/collection/import', (request) => userdata.import(request.body?.data, request.body?.mode));

  app.get('/api/binders', () => {
    const binders = userdata.binders();
    const covers = new Map(
      catalog.cardsById(binders.map((binder) => binder.coverCardId).filter(Boolean)).map((card) => [card.id, card.thumb]),
    );
    return binders.map((binder) => ({ ...binder, cover: covers.get(binder.coverCardId) ?? null }));
  });
  app.post('/api/binders', (request) => userdata.createBinder(request.body ?? {}));
  app.get('/api/binders/:id', (request) => {
    const binder = userdata.binder(binderId(request));
    return { ...binder, slots: withCards(binder.slots) };
  });
  app.put('/api/binders/:id', (request) => userdata.updateBinder(binderId(request), request.body ?? {}));
  app.delete('/api/binders/:id', (request, reply) => {
    userdata.deleteBinder(binderId(request));
    return reply.code(204).send();
  });
  app.post('/api/binders/:id/cards', (request) => ({
    position: userdata.addToBinder(binderId(request), request.body?.cardId, request.body?.position),
  }));
  app.put('/api/binders/:id/slots', (request, reply) => {
    userdata.moveSlot(binderId(request), request.body?.from, request.body?.to);
    return reply.code(204).send();
  });
  app.delete('/api/binders/:id/slots/:position', (request, reply) => {
    userdata.removeSlot(binderId(request), request.params.position);
    return reply.code(204).send();
  });

  return app;
}
