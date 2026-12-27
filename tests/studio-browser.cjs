'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { text } = require('node:stream/consumers');
const { chromium, firefox, webkit } = require('playwright');
const appServer = require('../tools/serve.cjs');
const name = process.env.BROWSER || 'chromium';

test('Dayfold workspace in ' + name, { timeout: 100000 }, async (t) => {
  const server = appServer().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await { chromium, firefox, webkit }[name].launch({
    channel: name === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 840 },
    hasTouch: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  const l = (s) => page.locator(s),
    click = (s) => l(s).click(),
    press = (k) => page.keyboard.press(k);
  const modal = (action) => click('#modal [data-action="' + action + '"]');
  const row = (title) => l('.row').filter({ hasText: title }).first();
  const go = (view) => click('#side [data-view="' + view + '"]');
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('dayfold.v1')));
  const submit = async () => {
    await click('#modal form button[type=submit]');
    await l('#modal').waitFor({ state: 'hidden' });
  };
  const value = (field, input) => l('#modal [name="' + field + '"]').fill(input);
  const select = (field, input) => l('#modal [name="' + field + '"]').selectOption(input);
  const download = async (selector) => {
    const [file] = await Promise.all([page.waitForEvent('download'), click(selector)]);
    return text(await file.createReadStream());
  };
  const add = async (title) => {
    await click('.toolbar [data-action=new]');
    await value('title', title);
    await submit();
    await row(title).waitFor();
  };
  const edit = (title) => row(title).locator('[data-action=edit]').click();
  const toggle = (title) => row(title).locator('[data-action=toggle]').click();
  const lookup = async (title) => (await read()).tasks.find((x) => x.title === title);
  await l('.row').first().waitFor();
  await t.test('capture, Markdown, attachment bytes and time survive reload', async () => {
    await press('q');
    await value('line', 'Call Nina today at 5pm ~45m #Office !high');
    await l('#st-parsed strong').filter({ hasText: 'Call Nina' }).waitFor();
    await modal('st-review');
    assert.equal(await l('#task-title').inputValue(), 'Call Nina');
    assert.equal(await l('#task-form [name=time]').inputValue(), '17:00');
    await value('notes', '## Project\n- **Bold**\n<img src=x onerror=alert(1)>');
    await modal('st-preview');
    await l('.st-markdown strong').waitFor();
    assert.equal(await l('.st-markdown img').count(), 0);
    await l('#st-file').setInputFiles({
      name: 'research.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Saved note'),
    });
    await l('.st-file').waitFor();
    await submit();
    const item = await lookup('Call Nina');
    assert.equal(item.estimate, 45);
    assert.equal(item.priority, 'high');
    assert.equal(item.files.length, 1);
    await page.reload();
    await edit('Call Nina');
    assert.equal(await download('[data-action=st-download]'), 'Saved note');
    await press('Escape');
  });
  await t.test('dependencies block completion and can be satisfied', async () => {
    await add('Create the agenda');
    await edit('Call Nina');
    await page.locator('.st-details summary').filter({ hasText: 'prerequisites' }).click();
    await l('#st-find-dep').fill('Create the agenda');
    await click('#st-deps [data-action=st-link]');
    await submit();
    await toggle('Call Nina');
    await l('#toast').filter({ hasText: 'prerequisites' }).waitFor();
    assert.equal((await lookup('Call Nina')).completed, '');
    await toggle('Create the agenda');
    await row('Create the agenda').waitFor({ state: 'hidden' });
    await toggle('Call Nina');
    await row('Call Nina').waitFor({ state: 'hidden' });
    assert.ok((await lookup('Call Nina')).completed);
  });
  await t.test('the full editor offers scheduling without silently rewriting a title', async () => {
    await press('n');
    await value('title', 'Walk the dog tomorrow at 6pm ~30m');
    assert.equal(await l('#task-title').inputValue(), 'Walk the dog tomorrow at 6pm ~30m');
    await modal('st-parse-title');
    assert.equal(await l('#task-title').inputValue(), 'Walk the dog');
    assert.equal(await l('#task-form [name=when]').inputValue(), 'tomorrow');
    await submit();
    const task = await lookup('Walk the dog');
    assert.equal(task.time, '18:00');
    assert.equal(task.estimate, 30);
    assert.ok(task.evening);
  });
  await t.test('bulk update, smart list, command palette, custom theme and hidden view', async () => {
    await add('Launch checklist');
    await add('Launch slide deck');
    await click('.toolbar [data-action=more]');
    await click('#pop [data-action=bulk]');
    await row('Launch checklist').locator('button').click();
    await row('Launch slide deck').locator('button').click();
    await click('.toolbar [data-action=st-bulk-edit]');
    await value('tags', 'Sprint');
    await select('rank', 'high');
    await submit();
    assert.ok((await lookup('Launch checklist')).tags.includes('Sprint'));
    await click('.toolbar [data-action=view]');
    await click('#pop [data-action=st-smart]');
    await value('label', 'Sprint launch');
    await select('tag', 'Sprint');
    await select('rank', 'high');
    await submit();
    await l('h1').filter({ hasText: 'Sprint launch' }).waitFor();
    assert.equal(await l('.row').count(), 2);
    await press('Control+Shift+k');
    await l('#st-command').fill('Customize');
    await press('Enter');
    await select('theme', 'dark');
    await select('accent', 'teal');
    await l('[name=visible][value=matrix]').uncheck();
    await submit();
    await page.reload();
    await l('html[data-theme=dark][data-accent=teal]').waitFor({ state: 'attached' });
    assert.equal(await l('#side [data-view=matrix]').count(), 0);
    await click('#side [data-action=st-commands]');
    await l('#st-command').fill('matrix');
    await press('Enter');
    await l('h1').filter({ hasText: 'Priority matrix' }).waitFor();
    await click('#side [data-view^="smart:"]');
    assert.equal(await l('.row').count(), 2);
  });
  await t.test('saved project template creates independent tasks with fresh progress', async () => {
    await go('project:studio');
    await click('.toolbar [data-action=more]');
    await click('#pop [data-action=st-save-template]');
    await value('label', 'Retrospective');
    await submit();
    await l('.st-shelf article')
      .filter({ hasText: 'Retrospective' })
      .locator('[data-action=st-use-template]')
      .click();
    await value('label', 'New engagement');
    await submit();
    await l('h1').filter({ hasText: 'New engagement' }).waitFor();
    const data = await read();
    const pid = data.projects.find((p) => p.name === 'New engagement').id;
    const tasks = data.tasks.filter((t) => t.projectId === pid);
    assert.ok(tasks.length > 1);
    assert.ok(tasks.every((t) => !t.completed && t.checklist.every((i) => !i.done)));
    await go('calendar');
    await click('.toolbar [data-action=more]');
    const schedule = await download('#pop [data-action=st-export-schedule]');
    assert.match(schedule, /BEGIN:VEVENT/);
    assert.match(schedule, /SUMMARY:Launch checklist/);
    assert.doesNotMatch(schedule, /Saved note/);
  });
  await t.test('quick capture launch and swipes with a mobile layout', async () => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url + '#capture');
    await page.reload();
    await value('line', 'Send draft today');
    await submit();
    const task = row('Send draft').locator('.task');
    await task.waitFor();
    async function swipe(right) {
      await task.evaluate((el, right) => {
        for (const [type, x] of [
          ['touchstart', right ? 55 : 250],
          ['touchend', right ? 250 : 55],
        ]) {
          const ev = new Event(type, { bubbles: true });
          const list = [{ identifier: 1, clientX: x, clientY: 100 }];
          Object.assign(ev, { touches: type === 'touchstart' ? list : [], changedTouches: list });
          el.dispatchEvent(ev);
        }
      }, right);
    }
    await swipe(false);
    await l('#pop [data-action=edit]').waitFor();
    await press('Escape');
    await swipe(true);
    await task.waitFor({ state: 'hidden' });
    assert.ok((await lookup('Send draft')).completed);
  });
  assert.deepEqual(errors, []);
});
