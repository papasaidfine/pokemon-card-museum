// HTTP app: the built web UI, card media straight from the asset directory, and a small
// JSON API. Everything is served from local disk; only a library job started by an
// administrator (library.js) talks to the internet.
//
// Three rings of routes, each a Fastify scope so that a route cannot end up outside its ring:
//   open     the web UI's own files, the health check, signing in and out
//   members  card media, the card library, one's own collection
//   admin    accounts and library jobs

import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { SESSION_SECONDS } from './accounts.js';
import { Catalog } from './catalog.js';
import { UserError } from './errors.js';
import { Library } from './library.js';
import { UserData } from './userdata.js';

// Only these asset folders are web-visible; raw textures, metadata and manifests are not.
const MEDIA_DIRS = ['fronts', 'thumbnails', 'foils', 'masks', 'backs', 'sets', 'brand'];

const SESSION_COOKIE = 'museum_session';
// Wrong passwords allowed from one address before it has to wait.
const LOGIN_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function sessionToken(request) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === SESSION_COOKIE && value) return value;
  }
  return null;
}

/** The cookie is marked Secure when the visitor reached us over HTTPS (through a tunnel or proxy). */
function sessionCookie(request, token, maxAge) {
  const secure = request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

/**
 * @param {{assetsDir: string, userdataDir: string, webDir: string, logger?: boolean,
 *   admin?: {username?: string, password?: string}}} config
 *   `admin` is the administrator account kept in step with the server settings.
 */
export async function buildApp({ assetsDir, userdataDir, webDir, logger = false, admin = {} }) {
  const app = Fastify({ logger, bodyLimit: 20 * 1024 * 1024 });
  const catalog = new Catalog(assetsDir);
  const userdata = new UserData(userdataDir);
  const accounts = userdata.accounts;
  const library = new Library(assetsDir);
  app.addHook('onClose', () => {
    library.close();
    userdata.close();
  });

  if (admin.password) await accounts.ensureAdmin(admin.username || 'admin', admin.password);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof UserError) return reply.code(error.status).send({ error: error.message });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: error.message });
    request.log.error(error);
    return reply.code(500).send({ error: 'Internal error' });
  });

  app.addHook('onSend', async (request, reply) => {
    // Collection data changes from other devices; never let a browser cache the API.
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    // The app may be reachable from the internet: no other site may frame it, guess at
    // content types, or learn which page a visitor came from.
    reply.header('x-frame-options', 'DENY');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
  });
  app.decorateRequest('user', null);

  // --- open: no sign-in needed ----------------------------------------------------

  const failures = new Map(); // address -> { count, until }
  const addressOf = (request) => request.headers['cf-connecting-ip'] ?? request.ip;

  await app.register(async (open) => {
    await open.register(fastifyStatic, {
      root: webDir,
      prefix: '/',
      decorateReply: false,
      setHeaders: (reply, filePath) => {
        // Hashed build output never changes; index.html must always be revalidated.
        const immutable = filePath.includes(`${webDir}/assets/`);
        reply.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });

    open.get('/api/health', () => ({ ok: true }));

    open.get('/api/session', (request) => {
      const token = sessionToken(request);
      const user = token ? accounts.userForSession(token) : null;
      // Without an administrator nobody can sign in; the sign-in page then says how to set one.
      return { user: user && { id: user.id, username: user.username, role: user.role, managed: user.managed }, ready: accounts.hasAdmin() };
    });

    open.post('/api/session', async (request, reply) => {
      const address = addressOf(request);
      const record = failures.get(address);
      if (record && record.until < Date.now()) failures.delete(address);
      if ((failures.get(address)?.count ?? 0) >= LOGIN_FAILURES) {
        throw new UserError('Too many attempts. Wait a quarter of an hour and try again.', 429);
      }
      const user = await accounts.login(request.body?.username, request.body?.password);
      if (!user) {
        const entry = failures.get(address) ?? { count: 0, until: Date.now() + LOGIN_WINDOW_MS };
        entry.count++;
        failures.set(address, entry);
        if (failures.size > 5000) {
          for (const [key, value] of failures) if (value.until < Date.now()) failures.delete(key);
        }
        throw new UserError('Wrong user name or password.', 401);
      }
      failures.delete(address);
      reply.header('set-cookie', sessionCookie(request, accounts.openSession(user.id), SESSION_SECONDS));
      return { user };
    });

    open.delete('/api/session', (request, reply) => {
      const token = sessionToken(request);
      if (token) accounts.closeSession(token);
      return reply.header('set-cookie', sessionCookie(request, '', 0)).code(204).send();
    });
  });

  // --- members: everything in the museum ------------------------------------------

  await app.register(async (members) => {
    members.addHook('onRequest', async (request, reply) => {
      const token = sessionToken(request);
      const user = token ? accounts.userForSession(token) : null;
      if (!user) return reply.code(401).send({ error: 'Sign in to continue.' });
      request.user = user;
      if (user.renew) reply.header('set-cookie', sessionCookie(request, token, SESSION_SECONDS));
    });

    await members.register(fastifyStatic, {
      root: assetsDir,
      prefix: '/media/',
      index: false,
      decorateReply: false,
      // "private": a shared cache in front of the app (a CDN, a tunnel) must not keep card
      // images, or it would hand them to visitors who never signed in.
      cacheControl: false,
      setHeaders: (reply) => reply.header('cache-control', 'private, max-age=604800'),
      allowedPath: (pathName) => MEDIA_DIRS.some((dir) => pathName.startsWith(`/${dir}/`)),
    });

    // The card library (read-only).
    members.get('/api/overview', () => catalog.overview());
    members.get('/api/facets', () => catalog.facets());
    members.get('/api/artists', (request) => catalog.artists(request.query.q));
    members.get('/api/pokemon', () => catalog.pokemon());
    members.get('/api/cards', (request) => catalog.cards(request.query));
    members.get('/api/cards/:id', (request, reply) => {
      const card = catalog.card(request.params.id);
      return card ?? reply.code(404).send({ error: 'Card not found' });
    });

    members.put('/api/account/password', async (request, reply) => {
      await accounts.changePassword(request.user.id, request.body?.current, request.body?.next, sessionToken(request));
      return reply.code(204).send();
    });

    // One's own collection.
    const mine = (request) => userdata.of(request.user.id);
    const binderId = (request) => Number(request.params.id);
    // Slots refer to cards by id; a card that is not downloaded (yet) shows up as `card: null`.
    const withCards = (slots) => {
      const cards = new Map(catalog.cardsById(slots.map((slot) => slot.cardId)).map((card) => [card.id, card]));
      return slots.map((slot) => ({ ...slot, card: cards.get(slot.cardId) ?? null }));
    };

    members.get('/api/collection/summary', (request) => mine(request).summary());
    members.get('/api/collection/lists/:name', (request) => withCards(mine(request).list(request.params.name)));
    members.get('/api/collection/cards/:id', (request) => mine(request).state(request.params.id));
    members.put('/api/collection/cards/:id', (request) => mine(request).setState(request.params.id, request.body ?? {}));
    members.get('/api/collection/export', (request, reply) => {
      const stamp = new Date().toISOString().slice(0, 10);
      reply.header('content-disposition', `attachment; filename="card-museum-collection-${stamp}.json"`);
      return mine(request).export();
    });
    members.post('/api/collection/import', (request) => mine(request).import(request.body?.data, request.body?.mode));

    members.get('/api/binders', (request) => {
      const binders = mine(request).binders();
      const covers = new Map(
        catalog.cardsById(binders.map((binder) => binder.coverCardId).filter(Boolean)).map((card) => [card.id, card.thumb]),
      );
      return binders.map((binder) => ({ ...binder, cover: covers.get(binder.coverCardId) ?? null }));
    });
    members.post('/api/binders', (request) => mine(request).createBinder(request.body ?? {}));
    members.get('/api/binders/:id', (request) => {
      const binder = mine(request).binder(binderId(request));
      return { ...binder, slots: withCards(binder.slots) };
    });
    members.put('/api/binders/:id', (request) => mine(request).updateBinder(binderId(request), request.body ?? {}));
    members.delete('/api/binders/:id', (request, reply) => {
      mine(request).deleteBinder(binderId(request));
      return reply.code(204).send();
    });
    members.post('/api/binders/:id/cards', (request) => ({
      position: mine(request).addToBinder(binderId(request), request.body?.cardId, request.body?.position),
    }));
    members.put('/api/binders/:id/slots', (request, reply) => {
      mine(request).moveSlot(binderId(request), request.body?.from, request.body?.to);
      return reply.code(204).send();
    });
    members.delete('/api/binders/:id/slots/:position', (request, reply) => {
      mine(request).removeSlot(binderId(request), request.params.position);
      return reply.code(204).send();
    });

    // --- admin: accounts and the library itself -------------------------------------

    await members.register(async (adminOnly) => {
      adminOnly.addHook('onRequest', async (request, reply) => {
        if (request.user.role !== 'admin') return reply.code(403).send({ error: 'Administrators only.' });
      });
      const userId = (request) => Number(request.params.id);

      adminOnly.get('/api/admin/users', () => accounts.list());
      adminOnly.post('/api/admin/users', (request) => accounts.create(request.body ?? {}));
      adminOnly.put('/api/admin/users/:id', (request) => accounts.update(userId(request), request.body ?? {}, request.user.id));
      adminOnly.delete('/api/admin/users/:id', (request, reply) => {
        accounts.remove(userId(request), request.user.id);
        return reply.code(204).send();
      });

      // What the admin page shows: the running job, the last results, and what is on show.
      const libraryStatus = async () => ({ ...(await library.status()), overview: catalog.overview() });
      adminOnly.get('/api/admin/library', libraryStatus);
      adminOnly.post('/api/admin/library/jobs', async (request, reply) => {
        library.start(request.body?.kind, request.body ?? {});
        return reply.code(202).send(await libraryStatus());
      });
      adminOnly.delete('/api/admin/library/jobs/current', () => {
        library.stop();
        return libraryStatus();
      });
    });
  });

  return app;
}
