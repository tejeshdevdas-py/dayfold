'use strict';
const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { chromium } = require('playwright');
const appServer = require('../tools/serve.cjs');

test('Keyboard navigation, responsive layout and accessibility', async (t) => {
  const server = appServer().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  await page.addInitScript({ path: require.resolve('axe-core/axe.min.js') });
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  await page.evaluate(() => document.fonts.ready);
  async function audit(label) {
    const issues = await page.evaluate(async () => {
      const results = await axe.run();
      return results.violations.map((v) => [
        v.id,
        v.nodes.slice(0, 4).map((n) => [n.target, n.failureSummary]),
      ]);
    });
    assert.deepEqual(issues, [], label);
  }
  async function layout() {
    // Measure scroll containers and text. Row hover backgrounds bleed into the gutter.
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll('main,aside,dialog,.task,.task-title')]
        .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.id || e.className, e.clientWidth, e.scrollWidth]),
    );
    assert.deepEqual(wide, [], 'Horizontal overflow');
  }
  await t.test('Today', () => audit('Today'));
  await page.locator('[data-view=upcoming]').press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  await page.keyboard.press('1');
  await page.keyboard.press('n');
  await page.locator('#task-title:focus').waitFor();
  await t.test('Editor', () => audit('Editor'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.locator('#query:focus').waitFor();
  await t.test('Search', () => audit('Search'));
  await page.keyboard.press('Escape');
  await page.locator('.toolbar [data-action=view]').click();
  await t.test('View options', () => audit('View menu'));
  await page.keyboard.press('Escape');
  await page.locator('[data-action=settings]').click();
  await t.test('Settings', () => audit('Settings'));
  await page.locator('#account-card [data-action=account]').click();
  await t.test('Premium overview', () => audit('Premium overview'));
  await page.locator('#modal [data-action=connect]').click();
  if (await page.locator('[data-account-form=login]').isVisible()) {
    await t.test('Sign in', () => audit('Sign in'));
    await page.locator('#modal [data-action=personal-project]').click();
  }
  await page.locator('[data-account-form=configure]').waitFor();
  await t.test('Set up sync', () => audit('Connection settings'));
  await page.keyboard.press('Escape');
  for (const [action, title] of [
    ['v4-privacy','Privacy and history'],
    ['connections','Calendars and sharing'],
    ['membership','Membership'],
  ]) {
    await page.locator('#side [data-action=settings]').click();
    await page.locator('#modal [data-action="'+action+'"]').click();
    await t.test(title, () => audit(title));
    if (action === 'v4-privacy') {
      await page.locator('#modal [data-action=v4-diagnostics]').click();
      await t.test('Diagnostics', () => audit('Diagnostics'));
    }
    await page.keyboard.press('Escape');
  }
  for (const width of [1440, 1024, 768, 390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(
      () => document.querySelector('#side').inert === matchMedia('(max-width:760px)').matches,
    );
    await t.test('Width ' + width, async () => {
      await layout();
      await page.locator('.task').first().click();
      await layout();
      if (width <= 390) {
        const save = await page.locator('#task-form button[type=submit]').boundingBox();
        assert.ok(save && save.y + save.height <= 800, 'Save button is in view');
      }
      await page.keyboard.press('Escape');
    });
  }
  await t.test('Mobile Today', () => audit('Mobile Today'));
  await page.locator('#main [data-action=panel]').click();
  await t.test('Mobile navigation', () => audit('Mobile navigation'));
  await page.locator('#account-indicator button').click();
  await t.test('Mobile Premium lock', async () => {
    await layout();
    await audit('Mobile Premium');
    await page.locator('#modal [data-action=close]').filter({ hasText: 'Stay free' }).click();
    assert.equal(await page.locator('#modal').isVisible(), false);
  });
});
