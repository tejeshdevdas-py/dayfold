'use strict';

// node tests/endurance.cjs. Set SEED to replay a particular sequence of targets.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { chromium } = require('playwright');
const appServer = require('../tools/serve.cjs');

test('Sequential task workflows in one planner', { timeout: 90_000 }, async (t) => {
  const server = appServer().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', timezoneId: 'UTC' });
  page.setDefaultTimeout(4_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const today = '2026-03-31',
    tomorrow = '2026-04-01';
  await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'));
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  await page.locator('#side [data-action=settings]').click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('[data-action=remove-samples]').click();

  const seed = Number(process.env.SEED ?? 7249) >>> 0;
  let random = seed,
    count = 0,
    view = 'today';
  const tasks = [];
  const pick = (start = 0) => {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    return tasks[start + (random % (tasks.length - start))];
  };
  const key = (shortcut) => page.keyboard.press(shortcut);
  const row = (task) => page.locator('.row[data-id="' + task.id + '"]');
  const go = async (next) => {
    await page.locator('#side [data-view="' + next + '"]').click();
    view = next;
  };
  async function menu(task, action) {
    await row(task).locator('[data-action=taskmenu]').click();
    await page.locator('#pop ' + action).click();
  }

  // Use only visible interactions to mutate the planner. Compare both the saved
  // snapshot and the rendered order against our independent list after each step.
  async function verify() {
    // Let pending cross-tab writes finish before comparing UI and disk.
    await page.evaluate(() => navigator.locks.request('dayfold.v1', () => {}));
    const actual = await page.evaluate(() => ({
      view: document.querySelector('#side [aria-current=page]')?.dataset.view,
      dialog: document.querySelector('#modal').open,
      rows: [...document.querySelectorAll('.row')].map((row) => [
        row.dataset.id,
        row.querySelector('.task-title').textContent,
        row.querySelector('[data-action=toggle]')?.getAttribute('aria-checked') ?? null,
      ]),
      tasks: JSON.parse(localStorage.getItem('dayfold.v1')).tasks.map(
        ({ id, title, notes, tags, when, completed, deleted }) => ({
          id,
          title,
          notes,
          tags,
          when,
          completed,
          deleted,
        }),
      ),
    }));
    const visible = tasks.filter((task) => {
      if (view === 'trash') return task.deleted;
      if (view === 'logbook') return task.completed && !task.deleted;
      if (task.completed || task.deleted) return false;
      if (view.startsWith('tag:')) return task.tags.includes(view.slice(4));
      return task.when === (view === 'upcoming' ? tomorrow : today);
    });
    const rows = visible.map((task) => [
      task.id,
      task.title,
      task.deleted ? null : String(!!task.completed),
    ]);
    assert.deepEqual(errors, [], 'Browser errors');
    assert.equal(actual.dialog, false, 'Unexpected open dialog');
    assert.equal(actual.view, view);
    assert.deepEqual(actual.tasks, tasks, 'Saved task data or order changed unexpectedly');
    assert.deepEqual(actual.rows, rows, 'Visible rows or completion states differ');
  }
  async function step(name, task, run) {
    count++;
    try {
      await run();
      await verify();
    } catch (error) {
      t.diagnostic(
        'SEED=' +
          seed +
          ', step ' +
          count +
          ', ' +
          name +
          ', ' +
          task.title +
          ', id=' +
          task.id +
          ', view=' +
          view,
      );
      throw error;
    }
  }
  async function create(n) {
    const task = {
      title: 'Entry ' + n + ' · café & plans',
      tags: ['Batch' + (n % 3)],
      when: today,
      completed: '',
      deleted: '',
      notes: '',
    };
    await step('create', task, async () => {
      await key('n');
      await page.locator('#task-title').fill(task.title);
      await page.locator('#task-form [name=tags]').fill(task.tags[0]);
      await key('Control+Enter');
      task.id = await page.locator('.row').filter({ hasText: task.title }).getAttribute('data-id');
      assert.ok(task.id && !tasks.some((t) => t.id === task.id));
      tasks.unshift(task);
    });
  }
  await verify();
  await create(0);
  for (let n = 1; n <= 10; n++) {
    await create(n);
    const edited = pick();
    await step('search, edit and inspect tag', edited, async () => {
      await key('Control+k');
      await page.locator('#query').fill(edited.title);
      await key('Enter');
      assert.equal(await page.locator('#task-title').inputValue(), edited.title);
      edited.title += ' #' + n;
      edited.notes = 'Revision ' + n + '\nFollow up';
      await page.locator('#task-title').fill(edited.title);
      await page.locator('#task-form [name=notes]').fill(edited.notes);
      await key('Control+Enter');
      await go('tag:' + edited.tags[0]);
    });
    const scheduled = pick();
    await step('schedule for tomorrow', scheduled, async () => {
      await go('today');
      await menu(scheduled, '[data-action=schedule][data-value=tomorrow]');
      scheduled.when = tomorrow;
      await go('upcoming');
    });
    await step('reschedule for today', scheduled, async () => {
      await row(scheduled).locator('[data-action=edit]').click();
      await page.locator('#task-form [name=when]').selectOption('today');
      await key('Control+Enter');
      scheduled.when = today;
      await go('today');
    });
    const done = pick();
    await step('complete', done, async () => {
      await row(done).locator('[data-action=toggle]').click();
      done.completed = today;
      await go('logbook');
    });
    await step('reopen', done, async () => {
      await row(done).locator('[data-action=toggle]').click();
      done.completed = '';
      await go('today');
    });
    const trashed = pick();
    await step('trash', trashed, async () => {
      await menu(trashed, '[data-action=trash]');
      trashed.deleted = today;
      await go('trash');
    });
    await step('restore', trashed, async () => {
      await row(trashed).locator('.task[data-action=restore]').click();
      trashed.deleted = '';
      await go('today');
    });
    const moved = pick(1),
      i = tasks.indexOf(moved);
    const swap = () => {
      [tasks[i - 1], tasks[i]] = [tasks[i], tasks[i - 1]];
    };
    await step('move up', moved, async () => {
      await menu(moved, '[data-action=move][data-value=up]');
      swap();
    });
    await step('undo move', moved, async () => {
      await key('Control+z');
      swap();
    });
    await step('redo move', moved, async () => {
      await key('Control+Shift+z');
      swap();
    });
    await step('reload', moved, () => page.reload());
  }
  t.diagnostic(count + ' verified workflows, SEED=' + seed);
});
