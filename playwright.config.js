import { defineConfig, devices } from '@playwright/test';
import { SESSION_FILE } from './tests/e2e/sign-in.js';

// By default the suite starts the app on a synthetic library (tests/e2e/serve.js).
// Set BASE_URL to run it against an app that is already running, e.g. the Docker container.
const external = process.env.BASE_URL;
const port = Number(process.env.E2E_PORT ?? 18181);

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '*.spec.js',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  globalSetup: './tests/e2e/sign-in.js',
  use: {
    baseURL: external ?? `http://127.0.0.1:${port}`,
    storageState: SESSION_FILE,
    // A visitor's first language follows the browser. The suite reads the museum in Chinese;
    // the tests about the language setting switch to English themselves.
    locale: 'zh-CN',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // An iPhone-sized touch screen. Chromium, not WebKit: these tests drive real touch
    // input through the DevTools protocol, and Playwright's headless Linux WebKit does
    // not render 3D transforms faithfully, so it cannot stand in for iOS Safari here.
    { name: 'phone', use: { ...devices['iPhone 14'], browserName: 'chromium' }, grep: /@phone/ },
  ],
  webServer: external
    ? undefined
    : {
        command: `node tests/e2e/serve.js ${port}`,
        url: `http://127.0.0.1:${port}/api/health`,
        reuseExistingServer: false,
        timeout: 60_000,
      },
});
