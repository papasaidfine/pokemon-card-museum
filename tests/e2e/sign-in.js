// Runs once before the suite: signs in as the administrator and keeps the session, so
// every test starts inside the museum. tests/e2e/accounts.spec.js covers the door itself.

import { tmpdir } from 'node:os';
import path from 'node:path';
import { request } from '@playwright/test';
import { ACCOUNT } from './account.js';

export const SESSION_FILE = path.join(tmpdir(), 'museum-e2e-session.json');

export default async function signIn(config) {
  const context = await request.newContext({ baseURL: config.projects[0].use.baseURL });
  const response = await context.post('/api/session', { data: ACCOUNT });
  if (!response.ok()) {
    throw new Error(`Could not sign in as "${ACCOUNT.username}" (HTTP ${response.status()}). Start the app with that administrator, or set E2E_USERNAME / E2E_PASSWORD.`);
  }
  await context.storageState({ path: SESSION_FILE });
  await context.dispose();
}
