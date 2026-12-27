'use strict';

// Run with node tests/rhythm-browser.cjs. Set BROWSER_CHANNEL=chrome to use installed Chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { buffer } = require('node:stream/consumers');
const { chromium, firefox, webkit } = require('playwright');
const engine = process.env.BROWSER || 'chromium';
const appServer = require('../tools/serve.cjs');

const fixed = Date.parse('2032-05-12T12:00:00Z'); // Wednesday
const main = (page, action) => page.locator('#main [data-action=rh-' + action + ']');
const full = (page, action) => page.locator('dialog.rh-full [data-action=rh-' + action + ']');
const form = (page) => page.locator('form[data-module=rh]');
async function go(page, view) {
  if (page.viewportSize().width <= 760) await page.locator('#main [data-action=panel]').click();
  await page.locator('#side [data-action=go][data-view=' + view + ']').click();
}
async function fit(page) {
  const overflow = await page.locator('#main').evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(overflow <= 1, 'Horizontal overflow ' + overflow + 'px');
}
async function submit(page) {
  await form(page).locator('[type=submit]').click();
  await form(page).waitFor({ state: 'hidden' });
}

async function routines(page) {
  await go(page, 'habits');
  await main(page, 'habit-edit').click();
  const name = 'Walk <i data-habit>outside</i>';
  await form(page).locator('[name=title]').fill(name);
  await submit(page);
  assert.equal(await page.locator('[data-habit]').count(), 0);
  assert.equal(await main(page, 'checkin').count(), 7);
  assert.ok(await main(page, 'checkin').nth(3).isDisabled(), 'Future date unavailable');
  for (const i of [1, 2]) {
    await main(page, 'checkin').nth(i).click();
    await page
      .locator('.rh-day[aria-pressed=true]')
      .nth(i - 1)
      .waitFor();
  }
  assert.match(await page.locator('.rh-habit').innerText(), /2 days in a row/);
  await main(page, 'habit-date').first().click();
  assert.equal(await page.locator('.rh-day[aria-pressed=true]').count(), 0);
  await page.locator('[data-action=rh-habit-date][data-value="0"]').click();
  assert.equal(await page.locator('.rh-day[aria-pressed=true]').count(), 2);
  await fit(page);

  await go(page, 'goals');
  await main(page, 'goal-edit').click();
  await form(page).locator('[name=title]').fill('Book a weekend trip');
  await form(page).locator('[name=target]').fill('2032-06-30');
  await form(page).locator('[name=steps]').fill('Find hotel\nReserve tickets');
  await submit(page);
  await main(page, 'step').first().click();
  await page.locator('.rh-progress progress[value="50"]').waitFor();
  await main(page, 'goal-edit').last().click();
  await form(page).locator('[name=steps]').fill('Reserve tickets\nFind hotel');
  await submit(page);
  assert.equal(await main(page, 'step').nth(1).getAttribute('aria-checked'), 'true');
  await main(page, 'step').first().click();
  await page.locator('.rh-progress progress[value="100"]').waitFor();
  await fit(page);
  await page.reload();
  await go(page, 'goals');
  await page.locator('.rh-progress progress[value="100"]').waitFor();
  await go(page, 'habits');
  assert.match(await page.locator('.rh-habit').innerText(), /2 days in a row/);
}

async function focus(page) {
  await go(page, 'today');
  const row = page.locator('.row').filter({ hasText: 'Review homepage wireframes' }).first();
  await row.locator('[data-action=taskmenu]').click();
  await page.locator('#pop [data-action=start-focus]').click();
  await page.locator('.rh-full').getByRole('heading', { name: 'Review homepage wireframes' }).waitFor();
  await full(page, 'quiet').click();
  assert.equal(await full(page, 'start').isVisible(), false);
  assert.match(await page.locator('.rh-full .rh-notes').innerText(), /layouts on mobile/);
  await full(page, 'subtask').nth(1).click();
  await page.locator('dialog.rh-full [data-action=rh-subtask][aria-checked=true]').nth(1).waitFor();
  await full(page, 'quiet').click();
  await full(page, 'start').click();
  await page.clock.setFixedTime(new Date(fixed + 15000));
  await full(page, 'start').click();
  await page.locator('dialog.rh-full [data-rh-count]').filter({ hasText: '24:45' }).waitFor();
  await page.locator('dialog.rh-full [data-action=close]').click();
  await page.reload();
  await go(page, 'focus');
  assert.equal(await page.locator('[data-rh-count]').innerText(), '24:45');
  await main(page, 'start').click();
  await go(page, 'today');
  await row.locator('[data-action=edit]').click();
  await page.locator('#task-title').fill('Review the final wireframes');
  await page.clock.setFixedTime(new Date(fixed + 1500000));
  const tracked = () => page.evaluate(() => JSON.parse(localStorage.getItem('dayfold.v1')).tasks[0].spent);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('dayfold.v1')).tasks[0].spent === 1500);
  await page.locator('#task-form button[type=submit]').click();
  await page.locator('#task-form').waitFor({ state: 'hidden' });
  assert.equal(await tracked(), 1500);
  await go(page, 'focus');
  await page.locator('.rh-phase').filter({ hasText: 'Short break' }).waitFor();
  assert.equal(await page.locator('.rh-total').innerText(), '25m');
  await main(page, 'start').click();
  await page.clock.setFixedTime(new Date(fixed + 1800000));
  await page.locator('.rh-phase').filter({ hasText: 'Pomodoro' }).waitFor();
  assert.equal(await page.locator('.rh-total').innerText(), '25m');
  await page.locator('[data-action=rh-mode][data-value=watch]').click();
  await main(page, 'start').click();
  await page.clock.setFixedTime(new Date(fixed + 1860000));
  await main(page, 'finish').click();
  await page.locator('.rh-total').filter({ hasText: '26m' }).waitFor();
  await main(page, 'complete').click();
  await main(page, 'complete').waitFor({ state: 'hidden' });
  await fit(page);
}

async function insights(page) {
  await go(page, 'insights');
  await page.getByRole('heading', { name: 'Weekly report' }).waitFor();
  assert.match(await page.locator('.rh-stats').innerText(), /26m/);
  assert.equal(await main(page, 'heat').count(), 367);
  const cell = page.locator('[data-action=rh-heat][tabindex="0"]');
  await cell.focus();
  await page.keyboard.press('ArrowUp');
  assert.equal(await cell.getAttribute('data-value'), '2032-05-11');
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#rh-summary').innerText(), /May 11, 2032/);
  await page.locator('[data-action=rh-period][data-value=month]').click();
  assert.equal(await main(page, 'bar').count(), 31);
  await page.locator('[data-rh-metric]').selectOption('habits');
  assert.equal(await page.locator('[data-rh-metric]').inputValue(), 'habits');
  const [download] = await Promise.all([page.waitForEvent('download'), main(page, 'csv').click()]);
  assert.equal(download.suggestedFilename(), 'dayfold-month-2032-05-01.csv');
  const csv = (await buffer(await download.createReadStream())).toString('utf8').trim().split('\r\n');
  assert.equal(csv.length, 32);
  assert.match(csv[12], /^2032-05-12,\d+,1560,1$/);
  await fit(page);
}

test('habits, milestones, a full-screen Pomodoro, stopwatch and dated reports', async () => {
  const server = appServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await { chromium, firefox, webkit }[engine].launch({
      channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
    });
    for (const width of [1366, 360]) {
      const page = await browser.newPage({
        viewport: { width, height: 820 },
        timezoneId: 'UTC',
        hasTouch: width < 600,
      });
      page.setDefaultTimeout(7500);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.setFixedTime(new Date(fixed));
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      await routines(page);
      await focus(page);
      await insights(page);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser?.close();
    server.close();
  }
});
