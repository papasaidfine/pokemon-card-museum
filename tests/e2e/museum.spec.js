// End-to-end checks on the synthetic library (tests/fixtures/build.js).
// Every test starts signed in as the administrator (sign-in.js) and enforces the offline
// rule: the page may only talk to the app itself (offline.js).

import { ACCOUNT } from './account.js';
import { expect, test } from './offline.js';

const viewer = (page) => page.getByRole('dialog');
const bigCard = (page) => viewer(page).locator('.card');
// The card flies in from where it lay; anything that measures it must wait until it has landed.
const landed = (page) =>
  viewer(page).locator('.mount').evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
// Everything there is to read about a card, and its collection controls, are in the details sheet.
const details = (page) => viewer(page).getByRole('complementary', { name: '卡牌详情' });
// The suite's browser speaks Chinese; this switches the museum to English from the settings panel.
const inEnglish = async (page) => {
  await page.getByRole('button', { name: '设置' }).click();
  await page.getByRole('radio', { name: 'English' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
};
const openDetails = async (page) => {
  await viewer(page).getByRole('button', { name: '详情', exact: true }).click();
  await expect(details(page)).toBeVisible();
};

test('the entrance lists every wing and its sets', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('博物馆');
  await expect(page.getByRole('heading', { level: 2, name: '最初系列' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '剑&盾' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Fixture Beta/ })).toBeVisible();
  // The showpiece is a real interactive card, already lit.
  await expect(page.locator('.showpiece .card')).toBeVisible();
});

test('a set opens as a grid; a card opens in the viewer and Escape returns to the grid @phone', async ({ page }) => {
  await page.goto('/#/set/fx1');
  await expect(page.getByRole('heading', { level: 1, name: 'Fixture Alpha' })).toBeVisible();
  const cards = page.locator('.grid li a');
  await expect(cards).toHaveCount(20);

  await cards.nth(4).click();
  await expect(viewer(page).getByRole('heading', { level: 1 })).toHaveText('超梦 V');
  await expect(page).toHaveURL(/card=fx1-5/);

  await page.keyboard.press('Escape');
  await expect(viewer(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/set\/fx1$/);
  await expect(cards).toHaveCount(20);
});

test('a card is lifted out of its place in the list and put back; its details wait until asked for', async ({ page }) => {
  await page.goto('/#/set/fx1');
  const tile = page.locator('.grid li a').nth(4);
  const slot = await tile.locator('img').boundingBox();
  await tile.click();

  // The page is still there underneath, with a gap where the card lay...
  await expect(tile).toHaveClass(/away/);
  await expect(tile.locator('img')).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Fixture Alpha' })).toBeVisible();
  // ...and the card comes from that gap, back first, and ends up large and facing us.
  const rotation = () => bigCard(page).evaluate((node) => parseFloat(node.style.getPropertyValue('--rotate-x')));
  await landed(page);
  await expect.poll(rotation).toBeGreaterThan(-12);
  const held = await viewer(page).locator('.card__rotator').boundingBox();
  expect(held.width).toBeGreaterThan(slot.width * 1.8);

  // Only the name and number are shown at first.
  await expect(viewer(page).getByRole('heading', { level: 1 })).toHaveText('超梦 V');
  await expect(details(page)).toHaveCount(0);
  await expect(viewer(page).getByText('稀有度')).toHaveCount(0);
  const toggle = viewer(page).getByRole('button', { name: '详情', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(details(page).getByText('稀有度')).toBeVisible();
  await expect(details(page).getByRole('button', { name: '最爱' })).toBeVisible();
  await details(page).getByRole('button', { name: '收起详情' }).click();
  await expect(details(page)).toHaveCount(0);

  // Clicking the dimmed page beside the card puts it back in its place.
  await viewer(page).locator('.stage').click({ position: { x: 12, y: 300 } });
  await expect(viewer(page)).toHaveCount(0);
  await expect(tile).not.toHaveClass(/away/);
  await expect(tile.locator('img')).toBeVisible();
  await expect(page).toHaveURL(/#\/set\/fx1$/);
});

test('a textured card is rendered by its era engine with its own foil and mask', async ({ page }) => {
  await page.goto('/#/set/fx1?card=fx1-5');
  const card = bigCard(page);
  await expect(card).toHaveAttribute('data-rarity', 'rare holo v');
  await expect(viewer(page).locator('.holo')).toHaveClass(/engine-swsh/);
  await expect(card).toHaveClass(/masked/);
  const style = await card.getAttribute('style');
  expect(style).toContain('/media/masks/en/fx1/5.std.webp');
  expect(style).toContain('/media/foils/en/fx1/5.std.webp');
  await openDetails(page);
  await expect(details(page).getByText('真实纹理')).toBeVisible();

  // The engine's stylesheet is actually applied: the shine layer blends over the art.
  const blend = await card.locator('.card__shine').evaluate((node) => getComputedStyle(node).mixBlendMode);
  expect(blend).toBe('color-dodge');
});

test('a card without a texture says its effect is simulated', async ({ page }) => {
  await page.goto('/#/set/fx1?card=fx1-4');
  await expect(bigCard(page)).toHaveAttribute('data-rarity', 'rare holo');
  await expect(bigCard(page)).not.toHaveClass(/masked/);
  await openDetails(page);
  await expect(details(page).getByText('模拟效果')).toBeVisible();
});

test('a card with no foil only catches a soft sheen; foil cards keep their own glare', async ({ page }) => {
  // How strongly the glare layer is painted when the light is fully on the card.
  async function glareUnderPointer(hash) {
    await page.goto(hash);
    const rotator = viewer(page).locator('.card__rotator');
    await expect(rotator.locator('.card__front img')).toBeVisible();
    await landed(page);
    const box = await rotator.boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4, { steps: 6 });
    const light = () => bigCard(page).evaluate((node) => parseFloat(node.style.getPropertyValue('--card-opacity')));
    await expect.poll(light).toBeGreaterThan(0.97);
    await expect.poll(light).toBeLessThan(1.03);
    return bigCard(page).locator('.card__glare').evaluate((node) => parseFloat(getComputedStyle(node).opacity));
  }

  // fx2-1 is a Common with no foil treatment; fx1-5 is a holo with its own texture.
  const plain = await glareUnderPointer('/#/set/fx2?card=fx2-1');
  expect(plain, 'glare on a plain card').toBeGreaterThan(0.2);
  expect(plain, 'glare on a plain card').toBeLessThan(0.4);
  // Foil effects keep whatever their own stylesheet asks for ("rare holo v" uses half strength).
  const foil = await glareUnderPointer('/#/set/fx1?card=fx1-5');
  expect(foil, 'glare on a foil card').toBeGreaterThan(0.42);
  expect(foil, 'glare on a foil card').toBeLessThan(0.58);
});

test('Safari shows the Scarlet & Violet holo rare with the matte reverse-holo sheen; every other effect is left alone', async ({ page }) => {
  // Safari (seen on 27.2) blends a filter's out-of-range result without clamping it, and
  // this one effect comes out as black and neon bands there. The reverse-holo effect is
  // fine in Safari, so on Apple's engine the holo rare borrows it, on its own foil mask.
  async function effectOf(hash) {
    await page.goto(hash);
    await page.reload(); // the engine is detected once, when the app starts
    await expect(viewer(page).locator('.card__front img')).toBeVisible();
    await expect(bigCard(page)).toHaveClass(/masked/);
    return bigCard(page).evaluate((node) => ({
      rarity: node.dataset.rarity,
      mask: node.style.getPropertyValue('--mask'),
      filter: getComputedStyle(node.querySelector('.card__shine')).filter,
    }));
  }
  const HOLO_RARE = '/#/set/fx2?card=fx2-3';
  const REVERSE = '/#/set/fx2?card=fx2-1&variant=reverse';
  const SWSH_HOLO = '/#/set/fx1?card=fx1-5';

  const elsewhere = { holo: await effectOf(HOLO_RARE), reverse: await effectOf(REVERSE), swsh: await effectOf(SWSH_HOLO) };
  expect(elsewhere.holo.rarity).toBe('rare holo');
  expect(elsewhere.holo.filter).toContain('contrast(3)');
  expect(elsewhere.reverse.rarity).toBe('common reverse holo');

  await page.addInitScript(() => Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.' }));
  const holo = await effectOf(HOLO_RARE);
  expect(holo.rarity).toBe('rare reverse holo');
  // The reverse-holo filter; its brightness depends on the card's type.
  expect(holo.filter).toMatch(/^brightness\(0\.\d+\) contrast\(1\.5\) saturate\(1\)$/);
  expect(holo.mask, 'still the card\'s own foil mask').toBe(elsewhere.holo.mask);
  expect(await effectOf(REVERSE)).toEqual(elsewhere.reverse);
  expect(await effectOf(SWSH_HOLO)).toEqual(elsewhere.swsh);
});

test('moving the pointer tilts the card and moves the light', async ({ page }) => {
  await page.goto('/#/set/fx1?card=fx1-5');
  const rotator = viewer(page).locator('.card__rotator');
  await expect(rotator.locator('.card__front img')).toBeVisible();
  await landed(page);
  const box = await rotator.boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.2, { steps: 8 });

  const pointerX = () => bigCard(page).evaluate((node) => parseFloat(node.style.getPropertyValue('--pointer-x')));
  await expect.poll(pointerX).toBeLessThan(30);
  await expect(bigCard(page)).toHaveClass(/interacting/);
});

test('the card flips to its back, by button and by dragging', async ({ page }) => {
  await page.goto('/#/set/fx1?card=fx1-5');
  const flip = viewer(page).getByRole('button', { name: '翻面' });
  const rotation = () => bigCard(page).evaluate((node) => parseFloat(node.style.getPropertyValue('--rotate-x')));
  await expect(viewer(page).locator('.card__front img')).toBeVisible();
  await landed(page);
  await expect.poll(rotation).toBeGreaterThan(-12); // it arrives back first and has turned to face us

  await flip.click();
  await expect(flip).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(rotation).toBeGreaterThan(170);

  // Dragging far enough turns it over again; it settles on the nearest face.
  const box = await viewer(page).locator('.card__rotator').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 330, box.y + box.height / 2, { steps: 15 });
  await page.mouse.up();
  await expect(flip).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(rotation).toBeGreaterThan(350);
});

test('zooming enlarges the card', async ({ page }) => {
  await page.goto('/#/set/fx1?card=fx1-5');
  const rotator = viewer(page).locator('.card__rotator');
  await expect(rotator).toBeVisible();
  await landed(page);
  const before = (await rotator.boundingBox()).width;
  await viewer(page).getByRole('button', { name: '放大' }).click();
  await expect(viewer(page).getByText('170%')).toBeVisible();
  await expect.poll(async () => (await rotator.boundingBox()).width).toBeGreaterThan(before * 1.5);
});

test('printings of the same card switch engine effect', async ({ page }) => {
  await page.goto('/#/set/fx2?card=fx2-1');
  await expect(viewer(page).locator('.holo')).toHaveClass(/engine-sv/);
  await expect(bigCard(page)).toHaveAttribute('data-rarity', 'common');
  await openDetails(page);
  await viewer(page).getByRole('radio', { name: '反闪' }).click();
  await expect(bigCard(page)).toHaveAttribute('data-rarity', 'common reverse holo');
  await expect(bigCard(page)).toHaveClass(/masked/);
});

test('arrow keys step through the cards of the list', async ({ page }) => {
  await page.goto('/#/set/fx1');
  await page.locator('.grid li a').first().click();
  await expect(viewer(page).getByRole('heading', { level: 1 })).toHaveText('皮卡丘');
  await page.keyboard.press('ArrowRight');
  await expect(viewer(page).getByRole('heading', { level: 1 })).toHaveText('喷火龙');
  await page.keyboard.press('ArrowLeft');
  await expect(viewer(page).getByRole('heading', { level: 1 })).toHaveText('皮卡丘');
});

test('search finds cards by name and narrows with filters @phone', async ({ page }) => {
  await page.goto('/#/search');
  await page.getByRole('searchbox', { name: '搜索卡牌' }).fill('pika');
  await expect(page.getByText('6 张卡牌', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/q=pika/);
  // The filters stay folded away until asked for.
  await expect(page.getByRole('combobox', { name: '系列' })).toHaveCount(0);
  await page.getByRole('button', { name: '筛选' }).click();
  await page.getByRole('combobox', { name: '系列' }).selectOption('fx2');
  await expect(page.getByText('2 张卡牌', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '筛选' })).toContainText('1');
  await page.getByRole('button', { name: '清除条件' }).click();
  await expect(page.getByText('36 张卡牌')).toBeVisible();
});

test('a link that filters the search shows which filter it set', async ({ page }) => {
  await page.goto('/#/search?artist=Ken%20Sugimori');
  await expect(page.getByRole('searchbox', { name: /画师/ })).toHaveValue('Ken Sugimori');
  await expect(page.getByText('18 张卡牌', { exact: true })).toBeVisible();
});

test('a Pokémon is found by its Chinese name, whichever language is on show @phone', async ({ page }) => {
  await page.goto('/#/search');
  await page.getByRole('searchbox', { name: '搜索卡牌' }).fill('皮卡丘');
  await expect(page.getByText('6 张卡牌', { exact: true })).toBeVisible();
  await expect(page.locator('.grid li .caption').first()).toContainText('皮卡丘');

  await page.goto('/#/pokemon');
  await page.getByRole('searchbox', { name: '筛选宝可梦' }).fill('喷火');
  await expect(page.getByRole('link', { name: /喷火龙/ })).toBeVisible();
  await expect(page.getByText('1 只宝可梦')).toBeVisible();

  await inEnglish(page);
  await expect(page.getByRole('link', { name: /Charizard/ })).toBeVisible();
  await expect(page.getByText('1 Pokémon')).toBeVisible();
  await page.goto('/#/search?q=皮卡丘');
  await expect(page.getByText('6 cards', { exact: true })).toBeVisible();
  await expect(page.locator('.grid li .caption').first()).toContainText('Pikachu');
});

test('the language setting changes the whole museum, the appearance setting darkens it, and both are remembered @phone', async ({ page }) => {
  await page.goto('/#/search?q=pikachu&set=fx1');
  // A browser set to Chinese starts in Chinese: the name on the door, the menu, the names.
  await expect(page).toHaveTitle('卡牌博物馆');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page.locator('.bar .name')).toHaveText('卡牌博物馆');
  await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link')).toHaveText(['展厅', '图鉴', '搜索', '收藏']);
  await expect(page.locator('.grid li .caption').first()).toContainText('皮卡丘');
  // Only the Pokémon's name is translated: "Pikachu V" keeps its suffix.
  await expect(page.locator('.grid li .caption').filter({ hasText: '皮卡丘 V' })).toHaveCount(1);
  const cloth = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  const light = await cloth();

  // The card itself: Chinese in the title, the printed name kept in the details.
  await page.locator('.grid li a').first().click();
  await expect(viewer(page).getByRole('heading', { level: 1 })).toContainText('皮卡丘');
  await openDetails(page);
  await expect(details(page).getByText('卡面原名')).toBeVisible();
  await expect(details(page).getByRole('link', { name: '皮卡丘', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(viewer(page)).toHaveCount(0);

  await page.getByRole('button', { name: '设置' }).click();
  await page.getByRole('radio', { name: 'English' }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect(page).toHaveTitle('Card Museum');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.bar .name')).toHaveText('Card Museum');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Gallery', 'Pokédex', 'Search', 'Collection']);
  await expect(page.locator('.grid li .caption').first()).toContainText('Pikachu');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await cloth()).not.toBe(light);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('radio', { name: 'English' })).toHaveCount(0);

  await page.reload();
  await expect(page).toHaveTitle('Card Museum');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.locator('.grid li .caption').first()).toContainText('Pikachu');
});

test('in English nothing on any page is left in Chinese; in Chinese the wings carry their Chinese names', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2, name: '剑&盾' })).toBeVisible();
  await page.goto('/#/set/fx1?card=fx1-4');
  await openDetails(page);
  await expect(details(page).getByText(/^剑&盾 · /)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await inEnglish(page);
  // Text, and what a screen reader or a tooltip would say. The Pokédex filter shows both
  // languages on purpose, and the tests' own binders and accounts may be named anything.
  const chineseLeft = () => page.evaluate(() => {
    const han = /\p{Script=Han}/u;
    const found = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (han.test(node.textContent) && !node.parentElement.closest('script, style')) found.push(node.textContent.trim());
    }
    for (const element of document.querySelectorAll('[aria-label], [title], [placeholder], [alt]')) {
      for (const attribute of ['aria-label', 'title', 'placeholder', 'alt']) {
        const value = element.getAttribute(attribute) ?? '';
        if (han.test(value) && value !== '皮卡丘 / Pikachu / 25') found.push(`${attribute}=${value}`);
      }
    }
    return found;
  });
  const pages = {
    '/#/': page.getByRole('heading', { level: 2, name: 'Sword & Shield' }),
    '/#/set/fx1': page.getByRole('heading', { level: 1, name: 'Fixture Alpha' }),
    '/#/set/nowhere': page.getByRole('heading', { name: 'This set is not in the museum yet' }),
    '/#/pokemon': page.getByRole('heading', { level: 1, name: 'Pokédex' }),
    '/#/pokemon/25': page.getByRole('heading', { level: 1, name: 'Pikachu' }),
    '/#/search?q=pikachu': page.getByText('6 cards', { exact: true }),
    '/#/search?q=zzzz': page.getByText('No cards match.'),
    '/#/binders': page.getByRole('heading', { level: 1, name: 'Binders' }),
    '/#/account': page.getByRole('heading', { level: 1, name: ACCOUNT.username }),
    '/#/admin': page.getByText(/\d+ fully downloaded/),
    '/#/admin/users': page.getByRole('heading', { name: 'New account' }),
    '/#/nowhere': page.getByRole('heading', { name: 'This room does not exist' }),
  };
  for (const [url, landmark] of Object.entries(pages)) {
    await page.goto(url);
    await expect(landmark).toBeVisible();
    expect(await chineseLeft(), url).toEqual([]);
  }

  // The search filters, the settings panel, and a card with its details open.
  await page.goto('/#/search');
  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByRole('combobox', { name: 'Series' })).toBeVisible();
  expect(await chineseLeft(), 'search filters').toEqual([]);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('link', { name: 'Back office' })).toBeVisible();
  // The one place Chinese belongs in English: the name of the other language.
  expect(await chineseLeft(), 'settings').toEqual(['中文']);
  // English labels are longer: every button still sits inside the panel.
  const sticksOut = await page.locator('#settings-panel').evaluate((panel) => {
    const edge = panel.getBoundingClientRect().right - parseFloat(getComputedStyle(panel).paddingRight);
    return [...panel.querySelectorAll('.btn')].filter((button) => button.getBoundingClientRect().right > edge).map((button) => button.textContent.trim());
  });
  expect(sticksOut).toEqual([]);
  await page.keyboard.press('Escape');

  await page.goto('/#/set/fx1?card=fx1-4');
  await viewer(page).getByRole('button', { name: 'Details', exact: true }).click();
  const sheet = viewer(page).getByRole('complementary', { name: 'Card details' });
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Squirtle');
  await expect(sheet.getByText(/^Sword & Shield · /)).toBeVisible();
  await expect(sheet.getByText('Printed name')).toHaveCount(0);
  expect(await chineseLeft(), 'card details').toEqual([]);
});

test('following the system appearance turns dark when the device does', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: '设置' }).click();
  await page.getByRole('radio', { name: '跟随系统' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('the Pokédex leads to every card of one Pokémon, oldest first', async ({ page }) => {
  await page.goto('/#/pokemon');
  await page.getByRole('searchbox', { name: '筛选宝可梦' }).fill('pika');
  await page.getByRole('link', { name: /皮卡丘/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: '皮卡丘' })).toBeVisible();
  await expect(page.locator('.grid li a')).toHaveCount(6);
  await expect(page.locator('.grid li .caption').first()).toContainText('1999');
});

test('favorites and owned counts are saved and survive a reload', async ({ page }) => {
  await page.goto('/#/set/fx0?card=fx0-2');
  await openDetails(page);
  await viewer(page).getByRole('button', { name: '最爱' }).click();
  await viewer(page).getByRole('button', { name: '增加拥有数量' }).click();
  await viewer(page).getByRole('button', { name: '增加拥有数量' }).click();
  await expect(viewer(page).locator('output')).toHaveText('2');

  await page.reload();
  await openDetails(page);
  await expect(viewer(page).getByRole('button', { name: '最爱' })).toHaveAttribute('aria-pressed', 'true');
  await expect(viewer(page).locator('output')).toHaveText('2');

  await page.goto('/#/binders');
  await expect(page.locator('.grid li a')).toHaveCount(1);
  await page.getByRole('tab', { name: /已拥有/ }).click();
  await expect(page.getByText('共 2 张实体卡')).toBeVisible();
});

test('a binder: create, fill past one page, turn the page, rearrange, remove', async ({ page }) => {
  // The longest scenario here (about sixty steps): on a busy machine it does not fit the default 30 s.
  test.setTimeout(90_000);
  await page.goto('/#/binders');
  await page.getByRole('button', { name: /新建收藏册/ }).click();
  await page.getByRole('textbox', { name: '收藏册名称' }).fill('Test Binder');
  await page.getByRole('radio', { name: '藏青' }).click();
  await page.getByRole('button', { name: '创建' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Binder' })).toBeVisible();

  // Fill 20 pockets from the picker: more than the 18 of the first two pages.
  await page.getByRole('button', { name: '添加卡牌' }).click();
  const picker = page.getByRole('dialog', { name: '选择卡牌' });
  await picker.getByRole('searchbox').fill('fixture alpha');
  const choices = picker.locator('.grid li a');
  await expect(choices).toHaveCount(20);
  for (let index = 0; index < 20; index++) await choices.nth(index).click();
  await expect(picker.getByText('已放入 20 张')).toBeVisible();
  await picker.getByRole('button', { name: '完成' }).click();

  const pocketCards = page.locator('.spread > .sheet .pocket .card');
  await expect(pocketCards).toHaveCount(18);
  await expect(page.getByText(/20 张 · 第 1–2 \/ 4 页/)).toBeVisible();

  // Turn the page: the last two cards are on page 3.
  await page.getByRole('button', { name: '下一页（→）' }).click();
  await expect(page.getByText(/第 3–4 \/ 4 页/)).toBeVisible();
  await expect(pocketCards).toHaveCount(2);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText(/第 1–2 \/ 4 页/)).toBeVisible();

  // Rearrange: drag the first card onto the second pocket; they swap.
  await page.getByRole('button', { name: '整理' }).click();
  const title = (position) => page.locator(`.spread > .sheet [data-position="${position}"] .card`).getAttribute('title');
  expect([await title(0), await title(1)]).toEqual(['皮卡丘', '喷火龙']);
  const from = await page.locator('.spread > .sheet [data-position="0"]').boundingBox();
  const to = await page.locator('.spread > .sheet [data-position="1"]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => title(0)).toBe('喷火龙');
  expect(await title(1)).toBe('皮卡丘');

  // Remove one card, then check everything was saved on the server.
  await page.getByRole('button', { name: '从收藏册移除 喷火龙' }).first().click();
  await expect(page.getByText(/^19 张/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^19 张/)).toBeVisible();
  await expect(page.locator('.spread > .sheet [data-position="0"] .card')).toHaveCount(0);
  expect(await title(1)).toBe('皮卡丘');
});

test('a card held at the page edge turns the page and can be dropped on another page', async ({ page }) => {
  await page.goto('/#/binders');
  await page.getByRole('link', { name: /Test Binder/ }).click();
  await page.getByRole('button', { name: '整理' }).click();
  await expect(page.getByText(/第 1–2 \//)).toBeVisible();

  const card = page.locator('.spread > .sheet [data-position="1"] .card');
  await expect(card).toHaveAttribute('title', '皮卡丘');
  const from = await card.boundingBox();
  const spread = await page.locator('.spread').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  // Carry it to the right-hand edge and wait there: the page turns by itself.
  await page.mouse.move(spread.x + spread.width - 12, spread.y + spread.height / 2, { steps: 12 });
  await expect(page.getByText(/第 3–4 \//)).toBeVisible();

  // Drop it into the first pocket of page 4 (pockets are numbered across pages, 9 per page).
  const target = page.locator('.spread > .sheet [data-position="27"]');
  await expect(target).toBeVisible();
  const to = await target.boundingBox();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(target.locator('.card')).toHaveAttribute('title', '皮卡丘');
});

test('a card can be sent to a binder from its details', async ({ page }) => {
  await page.goto('/#/set/fx2?card=fx2-4');
  await openDetails(page);
  await viewer(page).getByRole('combobox', { name: '放入收藏册' }).selectOption({ label: 'Test Binder' });
  await expect(viewer(page).getByText(/已放入《Test Binder》第 1 页/)).toBeVisible();
});

test('the collection can be exported as a backup file', async ({ page, request }) => {
  const response = await request.get('/api/collection/export');
  expect(response.headers()['content-disposition']).toContain('card-museum-collection-');
  const backup = await response.json();
  expect(backup.binders.map((binder) => binder.name)).toContain('Test Binder');
  expect(backup.cards.find((card) => card.id === 'fx0-2')).toMatchObject({ favorite: true, owned: 2 });
  await page.goto('/#/binders');
  await expect(page.getByRole('link', { name: '导出备份' })).toHaveAttribute('href', '/api/collection/export');
});

test('a long list only keeps the visible rows in the page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto('/#/search');
  await expect(page.getByText('36 张卡牌')).toBeVisible();
  // 36 results exist, but only the rows near the viewport are rendered.
  const rendered = await page.locator('.grid li').count();
  expect(rendered).toBeGreaterThan(0);
  expect(rendered).toBeLessThan(36);
  await page.mouse.wheel(0, 4000);
  await expect(page.locator('.grid li a[href*="fx2-12"]')).toBeVisible();
});

// --- phones -------------------------------------------------------------------
// On portrait screens the card takes the whole viewer and its details come up as a sheet
// from the bottom edge. These tests use real touch input (via the DevTools protocol), not
// mouse events.

test.describe('card viewer on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'portrait phone layout only');

  const intersects = (a, b, slack = 8) =>
    a.x + slack < b.x + b.width && b.x + slack < a.x + a.width && a.y + slack < b.y + b.height && b.y + slack < a.y + a.height;

  async function openCardByTap(page) {
    await page.goto('/#/set/fx1');
    await page.locator('.grid li a').nth(4).tap();
    await expect(viewer(page).locator('.mount')).toBeVisible();
    await landed(page);
    const rotator = viewer(page).locator('.card__rotator');
    await expect(rotator.locator('.card__front img')).toBeVisible();
    return rotator;
  }

  test('the card fills the screen and no control covers it @phone', async ({ page }) => {
    const rotator = await openCardByTap(page);
    const screen = page.viewportSize();

    await expect.poll(async () => (await rotator.boundingBox()).width, { message: 'card width' })
      .toBeGreaterThan(screen.width * 0.7);
    const card = await rotator.boundingBox();
    expect(card.y, 'card top is on screen').toBeGreaterThanOrEqual(0);
    expect(card.y + card.height, 'card bottom is on screen').toBeLessThanOrEqual(screen.height);

    // What a finger lands on at the middle of the card is the card.
    const hit = await page.evaluate(
      ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.card__rotator')),
      [card.x + card.width / 2, card.y + card.height / 2],
    );
    expect(hit, 'the card is the topmost element at its own center').toBe(true);

    for (const control of ['.close', '.tools', '.step.next']) {
      const box = await viewer(page).locator(control).boundingBox();
      expect(box, `${control} exists`).not.toBeNull();
      expect(intersects(card, box), `${control} overlaps the card`).toBe(false);
      expect(box.y + box.height, `${control} is on screen`).toBeLessThanOrEqual(screen.height);
    }
  });

  test('a finger turns the card over in 3D, and the details come up as a sheet @phone', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'real touch input needs the DevTools protocol');
    const rotator = await openCardByTap(page);
    const flip = viewer(page).getByRole('button', { name: '翻面' });
    const rotation = () => bigCard(page).evaluate((node) => parseFloat(node.style.getPropertyValue('--rotate-x')));
    await expect.poll(async () => (await rotator.boundingBox()).width).toBeGreaterThan(200);

    const client = await page.context().newCDPSession(page);
    const touch = (type, x, y) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });

    // Drag a finger sideways across the card: it turns with the finger...
    const card = await rotator.boundingBox();
    const startX = card.x + card.width * 0.3;
    const y = card.y + card.height / 2;
    await touch('touchStart', startX, y);
    for (let step = 1; step <= 12; step++) await touch('touchMove', startX + step * 20, y);
    await expect.poll(rotation, { message: 'rotation while the finger is down' }).toBeGreaterThan(60);
    await touch('touchEnd');
    // ...and past a quarter turn it settles showing its back.
    await expect(flip).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(rotation).toBeGreaterThan(170);

    // A single tap does not make the card go anywhere.
    await rotator.tap();
    await expect(rotator).toBeVisible();
    await expect(viewer(page)).toHaveCount(1);

    // The details are out of the way until asked for, then cover the lower part of the screen.
    await expect(details(page)).toHaveCount(0);
    await viewer(page).getByRole('button', { name: '详情', exact: true }).tap();
    await expect(details(page).getByRole('heading', { level: 2 })).toHaveText('超梦 V');
    const screen = page.viewportSize();
    await expect.poll(async () => {
      const sheet = await details(page).boundingBox();
      return Math.round(sheet.y + sheet.height);
    }, { message: 'the sheet rests on the bottom edge' }).toBe(screen.height);
    const sheet = await details(page).boundingBox();
    expect(sheet.y, 'the sheet leaves the top of the card in view').toBeGreaterThan(screen.height * 0.2);
    await expect(details(page).getByText('稀有度')).toBeInViewport();

    // It can be put away again, and the card is still there.
    await details(page).getByRole('button', { name: '收起详情' }).tap();
    await expect(details(page)).toHaveCount(0);
    await expect(rotator).toBeVisible();
  });

  // Real multi-touch through the DevTools protocol: each point is one finger.
  async function fingers(page) {
    const client = await page.context().newCDPSession(page);
    return (type, points) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  }
  const rotationOf = (page) => bigCard(page).evaluate((node) => parseFloat(node.style.getPropertyValue('--rotate-x')));
  const scrollOf = (page) =>
    page.locator('.viewer .stage').evaluate((node) => ({
      left: node.scrollLeft, top: node.scrollTop, width: node.scrollWidth, height: node.scrollHeight,
      viewWidth: node.clientWidth, viewHeight: node.clientHeight,
    }));

  test('pinching zooms in around the middle of the card without turning it @phone', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'real touch input needs the DevTools protocol');
    const rotator = await openCardByTap(page);
    await expect.poll(async () => (await rotator.boundingBox()).width).toBeGreaterThan(200);
    const card = await rotator.boundingBox();
    const x = card.x + card.width / 2;
    const y = card.y + card.height / 2;
    const touch = await fingers(page);

    await touch('touchStart', [[x - 30, y]]);
    await touch('touchStart', [[x - 30, y], [x + 30, y]]);
    let widest = 0;
    for (let step = 1; step <= 10; step++) {
      await touch('touchMove', [[x - 30 - step * 9, y], [x + 30 + step * 9, y]]);
      widest = Math.max(widest, Math.abs(await rotationOf(page)));
    }
    await touch('touchEnd', []);

    // The first finger travelled 90px; treated as a drag that would be a 40 degree turn.
    expect(widest, 'card rotation during the pinch').toBeLessThan(12);
    await expect(viewer(page).getByRole('button', { name: '翻面' })).toHaveAttribute('aria-pressed', 'false');
    await expect(viewer(page).locator('.zoom .label')).not.toHaveText('100%');

    // What was in the middle of the screen is still in the middle.
    await expect.poll(async () => {
      const s = await scrollOf(page);
      return Math.abs(s.top + s.viewHeight / 2 - s.height / 2) / s.height;
    }, { message: 'vertical offset from center' }).toBeLessThan(0.06);
    const s = await scrollOf(page);
    expect(Math.abs(s.left + s.viewWidth / 2 - s.width / 2) / s.width, 'horizontal offset from center').toBeLessThan(0.06);
  });

  test('zoomed in, a finger pans across the card instead of turning it @phone', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'real touch input needs the DevTools protocol');
    const rotator = await openCardByTap(page);
    await expect.poll(async () => (await rotator.boundingBox()).width).toBeGreaterThan(200);
    await viewer(page).getByRole('button', { name: '放大' }).tap();
    await expect(viewer(page).locator('.zoom .label')).toHaveText('170%');
    const before = await scrollOf(page);
    const touch = await fingers(page);

    await touch('touchStart', [[200, 300]]);
    for (let step = 1; step <= 10; step++) await touch('touchMove', [[200 - step * 8, 300 - step * 10]]);
    await touch('touchEnd', []);

    await expect.poll(async () => (await scrollOf(page)).top - before.top, { message: 'vertical pan' }).toBeGreaterThan(50);
    expect((await scrollOf(page)).left - before.left, 'horizontal pan').toBeGreaterThan(30);
    await expect(viewer(page).getByRole('button', { name: '翻面' })).toHaveAttribute('aria-pressed', 'false');
  });
});
