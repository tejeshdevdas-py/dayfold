'use strict';

// Run with node tests/browser.cjs. BROWSER selects chromium (default), firefox
// or webkit. BROWSER_CHANNEL=chrome or msedge uses an installed Chromium build.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { buffer } = require('node:stream/consumers');
const test = require('node:test');
const { chromium, firefox, webkit } = require('playwright');

const appServer = require('../tools/serve.cjs');

async function checkWidth(page) {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  assert.ok(overflow <= 0, 'Page scrolls horizontally by ' + overflow + 'px');
}

const taskRow = (page, title) => page.locator('.row:visible').filter({ hasText: title });
const saveTask = (page) => page.locator('#task-form button[type=submit]:visible').click();
const go = (page, view) => page.locator('#side [data-view="' + view + '"]:visible').click();

async function addTask(page, title, configure) {
  await page.locator('.toolbar [data-action=new]:visible').click();
  await page.locator('#task-title').fill(title);
  if (configure) await configure(page.locator('#task-form'));
  await saveTask(page);
  await taskRow(page, title).waitFor();
}

async function confirmAction(page, action, accept = true) {
  const [dialog] = await Promise.all([
    page.waitForEvent('dialog').then(async (dialog) => {
      if (accept) await dialog.accept();
      else await dialog.dismiss();
      return dialog;
    }),
    action(),
  ]);
  assert.equal(dialog.type(), 'confirm');
}

async function exercise(page, mobile, offline) {
  const original = 'Prepare the agenda';
  const edited = 'Review <b data-smoke>agenda</b> & "notes"';
  const row = (title) => taskRow(page, title);
  const input = page.locator('#task-title:visible');
  await checkWidth(page);
  await addTask(page, original, () => checkWidth(page));

  await row(original).locator('[data-action=edit]:visible').click();
  assert.equal(await input.inputValue(), original);
  await input.fill(edited);
  await saveTask(page);
  await input.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-smoke]').count(), 0, 'Title became HTML');
  await row(edited).waitFor();
  assert.equal(await row(original).count(), 0, 'Editing duplicated the task');

  if (offline) {
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
    await page.context().setOffline(true);
  }
  const response = await page.reload();
  if (offline) assert.ok(response?.fromServiceWorker(), 'Offline reload missed the service worker');
  await row(edited).waitFor();
  await checkWidth(page);
  await row(edited).locator('[data-action=toggle]:visible').click();
  if (mobile) await page.locator('#main [data-action=panel]:visible').click();
  await go(page, 'logbook');
  await page.getByRole('heading', { name: /Logbook/i }).waitFor();
  await row(edited).waitFor();
  assert.equal(await page.locator('[data-smoke]').count(), 0, 'Logbook title became HTML');
  await checkWidth(page);
}

async function staleSearch(page, remove) {
  const title = 'Review draft';
  const updated = title + ' with Sam';
  await addTask(page, title);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await page.locator('#side [data-action=search]').click();
  await page.locator('#query').fill(title);
  const result = page.locator('#results [data-action=found]').filter({ hasText: title });
  await result.waitFor();

  // Synchronize on the actual cross-tab notifications, even if the app closes Search.
  await page.evaluate(() => {
    window.storageUpdates = 0;
    window.addEventListener('storage', () => window.storageUpdates++);
  });
  const task = taskRow(other, title);
  if (remove) {
    await task.locator('[data-action=taskmenu]').click();
    await other.locator('#pop [data-action=trash]').click();
    await go(other, 'trash');
    await task.locator('[data-action=taskmenu]').click();
    await confirmAction(other, () => other.locator('#pop [data-action=permanent]').click());
    await task.waitFor({ state: 'hidden' });
  } else {
    await task.locator('[data-action=edit]').click();
    await other.locator('#task-title').fill(updated);
    await saveTask(other);
    await taskRow(other, updated).waitFor();
  }
  await page.waitForFunction((n) => window.storageUpdates >= n, remove ? 2 : 1);
  if (await result.isVisible()) await result.click();
  const editor = page.locator('#task-title:visible');
  const editing = await editor.isVisible();
  if (editing && remove) await saveTask(page);
  if (editing && !remove) assert.equal(await editor.inputValue(), updated, 'Search opened a stale task');
  await page.reload();
  if (remove) {
    assert.equal(await taskRow(page, title).count(), 0, 'Search recreated a permanently deleted task');
    assert.ok(!editing, 'Search opened a permanently deleted task');
  } else {
    await taskRow(page, updated).waitFor();
  }
}

async function trashDraft(page) {
  const title = 'Write a proposal';
  await addTask(page, title);
  await taskRow(page, title).locator('[data-action=edit]').click();
  const notes = page.locator('#task-form [name=notes]');
  await notes.fill('Unsaved notes');
  const trash = () => page.locator('#task-form [data-action=trash]').click();
  await confirmAction(page, trash, false);
  assert.equal(await notes.inputValue(), 'Unsaved notes');
  await confirmAction(page, trash);
  await taskRow(page, title).waitFor({ state: 'hidden' });
  await go(page, 'trash');
  await taskRow(page, title).waitFor();
}

async function backups(page) {
  const sample = await page.locator('.row .task-title:visible').first().innerText();
  const title = 'Keep this personal task';
  await addTask(page, title);
  const settings = page.locator('#side [data-action=settings]');
  await settings.click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#modal [data-action=export]').click(),
  ]);
  const file = {
    name: download.suggestedFilename(),
    mimeType: 'application/json',
    buffer: await buffer(await download.createReadStream()),
  };
  assert.ok(JSON.parse(file.buffer.toString()).tasks.some((task) => task.title === title));
  await confirmAction(page, () => page.locator('[data-action=remove-samples]').click());
  await taskRow(page, sample).waitFor({ state: 'hidden' });
  await taskRow(page, title).waitFor();

  await page.locator('#side [data-view=focus]').click();
  await page.locator('#main [data-action=rh-start]').click();
  const timer = () => page.evaluate(() => JSON.parse(localStorage.getItem('dayfold.v1.focus.v1')));
  assert.ok((await timer()).started);
  await settings.click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('#modal [data-action=import]').click(),
  ]);
  await confirmAction(page, () => chooser.setFiles(file));
  await taskRow(page, sample).waitFor();
  assert.equal(await timer(), null);
  await page.reload();
  await taskRow(page, sample).waitFor();
  await taskRow(page, title).waitFor();
}

async function projects(page) {
  const name = 'House repairs';
  const renamed = 'Home improvement';
  const title = 'Repair sink';
  const project = (label) => page.locator('#side [data-view^="project:"]').filter({ hasText: label });
  const fillProject = async (label) => {
    await page.locator('#project-form [name=name]').fill(label);
    await page.locator('#project-form button[type=submit]').click();
    await page.getByRole('heading', { name: label, exact: true }).waitFor();
  };
  await page.locator('#side [data-action=project]').click();
  await fillProject(name);
  await go(page, 'today');
  await addTask(page, title, (form) => form.locator('[name=projectId]').selectOption({ label: name }));
  await project(name).click();
  await taskRow(page, title).waitFor();
  const more = page.locator('#main [data-action=more]');
  await more.click();
  await page.getByRole('button', { name: 'Edit project' }).click();
  await fillProject(renamed);
  await project(renamed).waitFor();
  assert.equal(await project(name).count(), 0);
  await taskRow(page, title).waitFor();
  await more.click();
  await confirmAction(page, () => page.locator('#pop [data-action=delete-project]').click());
  await project(renamed).waitFor({ state: 'hidden' });
  await go(page, 'today');
  await taskRow(page, title).locator('[data-action=edit]').click();
  assert.equal(await page.locator('#task-form [name=projectId]').inputValue(), '');
}

async function repeat(page) {
  const title = 'Practice piano';
  const row = taskRow(page, title);
  const toggle = row.locator('[data-action=toggle]');
  await addTask(page, title, async (form) => {
    await form.locator('[name=repeat]').selectOption('daily');
    await form.locator('[data-action=add-check]').click();
    await form.locator('[name=checktext]').fill('Warm up');
    await form.locator('[name=done]').check();
  });
  await toggle.click();
  await go(page, 'logbook');
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await toggle.click();
  await go(page, 'today');
  await toggle.click();
  await go(page, 'upcoming');
  await row.waitFor();
  assert.equal(await row.count(), 1, 'Reopening and completing twice duplicated the next task');
  await row.locator('[data-action=edit]').click();
  const form = page.locator('#task-form');
  assert.equal(await form.locator('[name=when]').inputValue(), 'tomorrow');
  assert.equal(await form.locator('[name=repeat]').inputValue(), 'daily');
  assert.equal(await form.locator('[name=checktext]').inputValue(), 'Warm up');
  assert.equal(await form.locator('[name=done]').isChecked(), false);
}

const engine = process.env.BROWSER || 'chromium';
test('Dayfold in ' + engine, async (t) => {
  assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), 'Unsupported BROWSER');
  const server = appServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await { chromium, firefox, webkit }[engine].launch({
    headless: true,
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());

  function run(name, scenario, mobile = false) {
    return t.test(name, async (t) => {
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
        hasTouch: mobile,
        ...(engine !== 'firefox' && { isMobile: mobile }),
      });
      t.after(() => context.close());
      context.setDefaultTimeout(10_000);
      const errors = [];
      context.on('weberror', (event) => errors.push(event.error().message));
      context.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      t.after(() => assert.deepEqual(errors, [], 'Browser errors'));
      const page = await context.newPage();
      await page.goto(url);
      await scenario(page);
    });
  }

  await run('1280×800', (page) => exercise(page, false, engine === 'chromium'));
  await run('390×844', (page) => exercise(page, true, engine === 'chromium'), true);
  await run('Search observes an edit in another tab', (page) => staleSearch(page, false));
  await run('Search cannot recreate a deleted task', (page) => staleSearch(page, true));
  await run('Trashing a draft requires confirmation', trashDraft);
  await run('Export, clear sample data and restore from the download', backups);
  await run('Create, assign, rename and delete a project without losing tasks', projects);
  await run('Repeating tasks have one new occurrence with a fresh checklist', repeat);
});
