// Starts the app on a freshly built synthetic library, for the end-to-end suite.
// Needs `pnpm build` first (it serves dist/).

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../../server/app.js';
import { buildFixture } from '../fixtures/build.js';
import { ACCOUNT } from './account.js';

const port = Number(process.argv[2] ?? 18181);
const root = await mkdtemp(path.join(tmpdir(), 'museum-e2e-'));
const assetsDir = path.join(root, 'assets');
await buildFixture(assetsDir);

const app = await buildApp({
  assetsDir,
  userdataDir: path.join(root, 'userdata'),
  webDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist'),
  admin: ACCOUNT,
});
await app.listen({ port, host: '127.0.0.1' });
console.log(`e2e app on http://127.0.0.1:${port} (library: ${root})`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
    process.exit(0);
  });
}
