// The door, the accounts behind it, and the back office. Synthetic library; the other
// suite (museum.spec.js) covers the museum itself, always signed in.

import { ACCOUNT } from './account.js';
import { expect, refuseOutside, test } from './offline.js';

const SIGNED_OUT = { cookies: [], origins: [] };

async function signIn(page, username, password) {
  await page.getByLabel('用户名').fill(username);
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '进入展厅' }).click();
}

test.describe('at the door', () => {
  test.use({ storageState: SIGNED_OUT });

  test('a stranger gets the sign-in page and nothing of the library; signing in opens the museum, signing out closes it @phone', async ({ page }) => {
    const library = [];
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      if (pathname.startsWith('/media/') || (pathname.startsWith('/api/') && pathname !== '/api/session')) {
        library.push(`${response.status()} ${pathname}`);
      }
    });

    await page.goto('/#/set/fx1');
    await expect(page.getByRole('heading', { level: 1, name: '登录' })).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);

    await signIn(page, ACCOUNT.username, 'not-the-password');
    await expect(page.getByRole('alert')).toHaveText('用户名或密码不对。');
    // Whatever the page asked the library for so far was refused.
    expect(library.filter((line) => !line.startsWith('401 '))).toEqual([]);

    await signIn(page, ACCOUNT.username, ACCOUNT.password);
    // Straight to the page that was asked for.
    await expect(page.getByRole('heading', { level: 1, name: 'Fixture Alpha' })).toBeVisible();
    await expect(page.locator('.grid li a')).toHaveCount(20);

    await page.getByRole('button', { name: '设置' }).click();
    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page.getByRole('heading', { level: 1, name: '登录' })).toBeVisible();
    await page.goto('/#/binders');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: '登录' })).toBeVisible();
  });
});

test('the administrator creates an account; its owner has their own collection and no back office', async ({ page, browser, baseURL }) => {
  const name = `ash${Date.now() % 1_000_000}`;
  await page.request.put('/api/collection/cards/fx1-5', { data: { favorite: true } });

  await page.goto('/#/admin/users');
  await expect(page.getByRole('heading', { level: 1, name: '用户' })).toBeVisible();
  await page.getByLabel('用户名').fill(name);
  await page.getByLabel(/^密码/).fill('pallet-town');
  await page.getByRole('button', { name: '创建' }).click();
  await expect(page.getByRole('status')).toContainText(`已创建账号 ${name}`);
  const row = page.locator('.users li').filter({ hasText: name });
  await expect(row).toContainText('成员');

  // Their browser.
  const context = await browser.newContext({ storageState: SIGNED_OUT, baseURL });
  const theirs = await context.newPage();
  const outside = await refuseOutside(theirs, baseURL);
  await theirs.goto('/#/binders');
  await signIn(theirs, name, 'pallet-town');
  await expect(theirs.getByRole('heading', { level: 1, name: '收藏册' })).toBeVisible();
  // The administrator's favorite is not theirs.
  await expect(theirs.getByRole('tab', { name: /最爱/ })).toHaveText(/最爱\s*0/);
  await expect(theirs.locator('.shelf .book:not(.add)')).toHaveCount(0);
  // Leave the administrator's collection as the other suite expects to find it.
  await page.request.put('/api/collection/cards/fx1-5', { data: { favorite: false } });

  await theirs.getByRole('button', { name: '设置' }).click();
  await expect(theirs.getByRole('group', { name: `账号 · ${name}` })).toBeVisible();
  await expect(theirs.getByRole('link', { name: '管理后台' })).toHaveCount(0);
  await theirs.goto('/#/admin');
  await expect(theirs.getByRole('heading', { name: '这里只对管理员开放' })).toBeVisible();
  await theirs.goto('/#/admin/users');
  await expect(theirs.getByRole('heading', { name: '这里只对管理员开放' })).toBeVisible();

  // They can change their own password.
  await theirs.goto('/#/account');
  await theirs.getByLabel('当前密码').fill('pallet-town');
  await theirs.getByLabel(/^新密码/).fill('viridian-forest');
  await theirs.getByLabel('再输一次新密码').fill('viridian-forest');
  await theirs.getByRole('button', { name: '保存新密码' }).click();
  await expect(theirs.getByRole('status')).toContainText('密码已修改');
  expect(outside).toEqual([]);

  // Deleting the account shuts that browser out at its next step.
  page.once('dialog', (dialog) => dialog.accept());
  await row.getByRole('button', { name: '删除' }).click();
  await expect(page.locator('.users li').filter({ hasText: name })).toHaveCount(0);
  await theirs.goto('/#/binders');
  await expect(theirs.getByRole('heading', { level: 1, name: '登录' })).toBeVisible();
  await context.close();
});

test('the back office shows what is on disk, estimates, downloads and checks, all from the browser', async ({ page }) => {
  await page.goto('/#/');
  await page.getByRole('button', { name: '设置' }).click();
  await page.getByRole('link', { name: '管理后台' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '卡库' })).toBeVisible();

  const row = (name) => page.locator('.series li').filter({ hasText: name });
  for (const name of ['Fixture Classic', 'Fixture Alpha', 'Fixture Beta']) {
    await expect(row(name)).toContainText('100%');
  }
  const download = page.getByRole('button', { name: '下载', exact: true });
  await expect(download).toBeDisabled();

  await row('Fixture Alpha').getByRole('checkbox').check();
  await page.getByRole('checkbox', { name: '选中 最初系列 的全部系列' }).check();
  await expect(page.locator('.summary')).toHaveText(/已选\s*2\s*个系列 · 24 张卡/);

  await page.getByRole('button', { name: '估算下载量' }).click();
  await expect(page.locator('.estimate')).toContainText('已经下载完整');

  // Nothing is missing, so the download finds every file in place; it still runs end to end.
  page.once('dialog', (dialog) => dialog.accept());
  await download.click();
  await expect(page.getByText(/下载了 0 个文件/)).toBeVisible();

  await page.getByRole('button', { name: '检查选中的' }).click();
  await expect(page.getByText(/检查了 \d+ 个文件：0 个缺失，0 个损坏/)).toBeVisible();

  // The museum is still whole afterwards.
  await page.goto('/#/set/fx1');
  await expect(page.locator('.grid li a')).toHaveCount(20);
});
