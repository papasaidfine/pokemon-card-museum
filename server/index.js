import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_PASSWORD } from './accounts.js';
import { buildApp } from './app.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const config = {
  assetsDir: path.resolve(process.env.ASSETS_DIR ?? '/data/assets'),
  userdataDir: path.resolve(process.env.USERDATA_DIR ?? '/data/userdata'),
  webDir: path.resolve(process.env.WEB_DIR ?? path.join(root, 'dist')),
  logger: process.env.LOG_REQUESTS === '1',
  admin: { username: process.env.ADMIN_USERNAME || 'admin', password: process.env.ADMIN_PASSWORD || '' },
};
// Everything is behind a sign-in. A password too short to use is treated as not set, so
// the app still starts and the sign-in page can say what is missing.
const usable = config.admin.password.length >= MIN_PASSWORD;
if (!usable) config.admin.password = '';
const port = Number(process.env.PORT ?? 8080);

const app = await buildApp(config);
await app.listen({ port, host: '0.0.0.0' });
console.log(`Pokémon Card Museum listening on http://0.0.0.0:${port}`);
console.log(`  assets:   ${config.assetsDir}`);
console.log(`  userdata: ${config.userdataDir}`);
console.log(
  usable
    ? `  administrator: ${config.admin.username}`
    : `  ! ADMIN_PASSWORD is not set or shorter than ${MIN_PASSWORD} characters: nobody can sign in until it is.`,
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
