'use strict';

// Run with node tests/boards-browser.cjs or BROWSER_CHANNEL=chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, firefox, webkit } = require('playwright');
const engine = process.env.BROWSER || 'chromium';
const appServer = require('../tools/serve.cjs');

const today = '2028-02-29';
const task = 'Prepare the annual report';
const go = async (page, view) => {
  const nav = page.locator('#side [data-view="' + view + '"]');
  if (!(await nav.isVisible())) await page.locator('#main [data-action=panel]').click();
  await nav.click();
  await page.locator('.bd-shell').waitFor();
};
const lane = (page, key) => page.locator('.bd-lane[data-lane="' + key + '"]');
const card = (page, key) => lane(page, key).locator('.bd-card').filter({ hasText: task });
const save = async (page) => {
  await page.locator('#task-form [type=submit]').click();
  await page.locator('#task-form').waitFor({ state: 'hidden' });
};
const mode = (page, key) => page.locator('[data-action=bd-mode][data-value="' + key + '"]').click();
const close = (page) => page.locator('#modal .modal-head [data-action=close]').click();
const field = (page, name) => page.locator('#modal [name="' + name + '"]');

async function newTask(page) {
  await page.locator('.toolbar [data-action=new]').click();
  await page.locator('#task-title').fill(task);
  await field(page, 'when').selectOption('inbox');
  await save(page);
}

async function calendar(page) {
  await go(page, 'calendar');
  const chip = page.locator('.bd-strip .bd-chip').filter({ hasText: task });
  const block = page.locator('.bd-block').filter({ hasText: task });
  const slot = page.locator('.bd-slot[data-day="' + today + '"][data-time="11:30"]');
  await chip.dragTo(slot);
  await block.waitFor();
  assert.equal(await chip.count(), 0);
  await block.click();
  assert.equal(await field(page, 'time').inputValue(), '11:30');
  assert.equal(await field(page, 'when').inputValue(), 'today');
  assert.equal(await field(page, 'estimate').inputValue(), '30');
  await close(page);

  const next = page.locator('.bd-slot[data-day="2028-03-01"][data-time="12:30"]');
  await block.dragTo(next);
  // Inspect the persisted time and day independently of localized AM/PM spacing.
  await block.click();
  assert.equal(await field(page, 'time').inputValue(), '12:30');
  assert.equal(await field(page, 'when').inputValue(), 'tomorrow');
  await close(page);

  // The keyboard grid uses one tab stop and can create a task in any slot.
  await slot.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal(await field(page, 'time').inputValue(), '12:00');
  assert.equal(await field(page, 'when').inputValue(), 'tomorrow');
  await close(page);
  await mode(page, 'month');
  await page.locator('.bd-date-number[data-value="2028-03-01"]').click();
  assert.equal(await page.locator('.bd-scroll').getAttribute('data-mode'), 'day');
  await block.waitFor();
  await page.locator('[data-action=bd-step][data-value="-1"]').click();
  assert.equal(await page.locator('[data-bd-jump]').inputValue(), today);
  assert.equal(await block.count(), 0);
  await page.locator('[data-bd-jump]').fill('2028-03-01');
  // WebKit commits the date and emits change on blur.
  await page.locator('[data-bd-jump]').blur();
  await block.waitFor();
  await page.locator('[data-action=bd-today]').click();
  assert.equal(await page.locator('[data-bd-jump]').inputValue(), today);
  await page.reload();
  await go(page, 'calendar');
  await block.waitFor();
}

async function kanban(page) {
  await go(page, 'board');
  await card(page, 'todo').dragTo(lane(page, 'doing').locator('.bd-head'));
  await card(page, 'doing').waitFor();
  await lane(page, 'todo').locator('.bd-column').dragTo(lane(page, 'waiting').locator('.bd-head'));
  await page.locator('.bd-lanes > [data-lane=doing]:first-child').waitFor();
  await page.reload();
  await go(page, 'board');
  assert.equal(await page.locator('.bd-lane').first().getAttribute('data-lane'), 'doing');
  await card(page, 'doing').locator('[data-action=bd-move]').click();
  await page.locator('[data-action=bd-place][data-value=done]').click();
  await card(page, 'done').waitFor();
  assert.equal(await card(page, 'done').locator('[role=checkbox]').getAttribute('aria-checked'), 'true');
  await card(page, 'done').locator('[role=checkbox]').click();
  await card(page, 'doing').waitFor();
  await lane(page, 'todo').locator('.bd-column').click();
  await page.locator('[data-action=bd-place-column][data-value=doing]').click();
  await page.locator('.bd-lanes > [data-lane=todo]:first-child').waitFor();
}

async function matrix(page) {
  await go(page, 'matrix');
  const current = page.locator('.bd-card').filter({ hasText: task });
  const original = await current.locator('xpath=ancestor::section').getAttribute('data-lane');
  await current.dragTo(lane(page, 'delegate').locator('.bd-head'));
  await card(page, 'delegate').waitFor();
  await page.reload();
  await go(page, 'matrix');
  await card(page, 'delegate').locator('[data-action=bd-move]').click();
  await page.locator('[data-action=bd-place][data-value=""]').click();
  await card(page, original).waitFor();
}

async function accessibleScheduling(page) {
  await go(page, 'calendar');
  await page.locator('[data-action=bd-plan]').click();
  await field(page, 'blockTask').selectOption({ label: task });
  await field(page, 'blockDay').fill('2028-03-01');
  await field(page, 'blockTime').fill('10:15');
  await field(page, 'blockLength').fill('75');
  await page.locator('.bd-schedule [type=submit]').click();
  const block = page.locator('.bd-block').filter({ hasText: task });
  await block.click();
  assert.equal(await field(page, 'when').inputValue(), 'tomorrow');
  assert.equal(await field(page, 'time').inputValue(), '10:15');
  assert.equal(await field(page, 'estimate').inputValue(), '75');
  await close(page);
  for (const view of ['calendar', 'board', 'matrix']) {
    await go(page, view);
    if (view === 'calendar') await mode(page, 'month');
    assert.ok(
      await page.evaluate(() => {
        const main = document.querySelector('#main');
        return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth;
      }),
      view + ' overflows the phone screen',
    );
  }
}

test('Dayfold calendar and board interactions', async (t) => {
  const server = appServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await { chromium, firefox, webkit }[engine].launch({
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());
  async function run(name, scenario, mobile = false) {
    await t.test(name, async (t) => {
      const context = await browser.newContext({
        viewport: mobile ? { width: 360, height: 800 } : { width: 1440, height: 960 },
        isMobile: mobile && engine !== 'firefox',
        hasTouch: mobile,
        timezoneId: 'UTC',
      });
      t.after(() => context.close());
      context.setDefaultTimeout(7500);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      t.after(() => assert.deepEqual(errors, []));
      await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'));
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      await newTask(page);
      await scenario(page);
    });
  }
  await run('calendar drag, arrow keys and leap-day navigation', calendar);
  await run('board drag, persistence, completion and column positioning', kanban);
  await run('matrix drag and reset to automatic priority', matrix);
  await run('phone scheduling without drag and compact layouts', accessibleScheduling, true);
});
