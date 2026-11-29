import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const config = {
  assetsDir: path.resolve(process.env.ASSETS_DIR ?? '/data/assets'),
  userdataDir: path.resolve(process.env.USERDATA_DIR ?? '/data/userdata'),
  webDir: path.resolve(process.env.WEB_DIR ?? path.join(root, 'dist')),
  logger: process.env.LOG_REQUESTS === '1',
};
const port = Number(process.env.PORT ?? 8080);

const app = await buildApp(config);
await app.listen({ port, host: '0.0.0.0' });
console.log(`Pokémon Card Museum listening on http://0.0.0.0:${port}`);
console.log(`  assets:   ${config.assetsDir}`);
console.log(`  userdata: ${config.userdataDir}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
