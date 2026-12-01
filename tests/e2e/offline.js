// The suite's `test`: every page behaves like a client with no internet. Anything not
// served by the app itself is refused, and having asked for it fails the test.

import { expect, test as base } from '@playwright/test';

/** Refuse and record every request `page` makes to a host other than the app. */
export async function refuseOutside(page, baseURL) {
  const outside = [];
  const origin = new URL(baseURL).origin;
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    outside.push(url);
    return route.abort();
  });
  return outside;
}

export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const outside = await refuseOutside(page, baseURL);
    await use(page);
    expect(outside, 'requests to hosts other than the app').toEqual([]);
  },
});

export { expect };
