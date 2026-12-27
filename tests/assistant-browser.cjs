'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { chromium, firefox, webkit } = require('playwright');
const appServer = require('../tools/serve.cjs');
const M = require('../model.js');
const engine = process.env.BROWSER || 'chromium';

test('Local planning in ' + engine, { timeout: 75000 }, async (t) => {
  const server = appServer().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const app = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await { chromium, firefox, webkit }[engine].launch({
    headless: true,
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());

  for (const width of [1440, 390]) {
    const mobile = width === 390;
    await t.test(
      mobile ? 'Mobile with offline rules' : 'Desktop with a simulated installed model',
      async (t) => {
        const ctx = await browser.newContext({
          viewport: { width, height: mobile ? 844 : 900 },
          hasTouch: mobile,
          reducedMotion: 'reduce',
          colorScheme: mobile ? 'dark' : 'light',
          serviceWorkers: 'block',
        });
        t.after(() => ctx.close());
        const errors = [];
        ctx.on('weberror', (e) => errors.push(e.error().message));
        await ctx.route('**/*', (route) => {
          if (route.request().url().startsWith(app)) return route.continue();
          errors.push('Unexpected request outside the app');
          return route.abort();
        });
        const today = M.today(),
          yesterday = M.addDays(today, -1);
        const tasks = [
          M.task({
            id: 'overdue',
            title: 'Call John',
            when: yesterday,
            priority: 'high',
            notes: 'Personal notes',
            checklist: [{ text: 'Look up phone number', done: true }],
          }),
          M.task({ id: 'later', title: 'Call JOHN!', when: 'someday' }),
          M.task({ id: 'fixed', title: 'Write the report', when: today, estimate: 90 }),
          M.task({ id: 'unscheduled', title: 'Order new books' }),
        ];
        const page = await ctx.newPage();
        page.setDefaultTimeout(7500);
        await page.addInitScript(
          ({ tasks, mobile }) => {
            if (!localStorage.getItem('dayfold.v1'))
              localStorage.setItem(
                'dayfold.v1',
                JSON.stringify({
                  version: 1,
                  tasks,
                  projects: [],
                  settings: {},
                }),
              );
            // No real model downloads, installed weights or Internet access needed.
            window.assistantPrompts = [];
            Object.defineProperty(globalThis, 'LanguageModel', {
              value: mobile
                ? undefined
                : {
                    availability: async () => 'available',
                    create: async () => ({
                      prompt: async (raw) => {
                        const input = JSON.parse(raw);
                        window.assistantPrompts.push(input);
                        return JSON.stringify(
                          input.task
                            ? ['Gather questions', 'Call John', 'Save notes']
                            : 'Finish your overdue work first.',
                        );
                      },
                      destroy() {},
                    }),
                  },
            });
          },
          { tasks, mobile },
        );
        await page.goto(app);
        const persisted = () => page.evaluate(() => JSON.parse(localStorage.getItem('dayfold.v1')).tasks);
        const click = (selector) => page.locator(selector).click();
        const close = () => page.keyboard.press('Escape');
        const modalClosed = () => page.locator('#modal').waitFor({ state: 'hidden' });
        await page.locator('.row').first().waitFor();
        await page.keyboard.press('q');
        await page
          .locator('#st-capture [name=line]')
          .fill('Review slides tomorrow at 5pm #work !high ~30m');
        await page.locator('#st-parsed strong').getByText('Review slides', { exact: true }).waitFor();
        await click('#st-capture [type=submit]');
        await modalClosed();
        const captured = (await persisted()).find((t) => t.title === 'Review slides');
        assert.equal(captured.when, M.addDays(today, 1));
        assert.equal(captured.time, '17:00');
        assert.equal(captured.priority, 'high');
        assert.equal(captured.estimate, 30);
        assert.deepEqual(captured.tags, ['work']);

        if (mobile) await click('#main [data-action=panel]');
        await click('#side [data-view=plan]');
        await page.locator('#ai-limit').waitFor();
        assert.ok(await page.locator('#main').evaluate((el) => el.scrollWidth <= el.clientWidth));
        await page.locator('.ai-card summary').filter({ hasText: 'Call John (2)' }).click();
        await page.locator('.ai-card details [data-id=later]').click();
        assert.equal(await page.locator('#task-title').inputValue(), 'Call JOHN!');
        await close();
        await click('[data-action=ai-steps][data-id=overdue]');
        const form = page.locator('#ai-breakdown-form');
        const input = form.locator('textarea');
        assert.match(await input.inputValue(), /questions for John/);
        assert.deepEqual(await page.evaluate(() => window.assistantPrompts), []);
        if (!mobile) {
          await form.locator('[data-action=ai-generate]').click();
          await form.getByText('AI suggestions added.', { exact: false }).waitFor();
          assert.equal(await input.inputValue(), 'Gather questions\nCall John\nSave notes');
          assert.deepEqual(await page.evaluate(() => window.assistantPrompts), [{ task: 'Call John' }]);
        }
        await input.fill('Look up phone number\nCheck the agenda\nWrite a short recap');
        await form.locator('button[type=submit]').click();
        await modalClosed();
        assert.deepEqual((await persisted()).find((t) => t.id === 'overdue').checklist, [
          { text: 'Look up phone number', done: true },
          { text: 'Check the agenda', done: false },
          { text: 'Write a short recap', done: false },
        ]);
        await page.locator('#ai-limit').selectOption('60');
        await page.locator('.ai-warning').waitFor();
        await click('[data-action=ai-select]');
        assert.ok(await page.locator('[data-action=ai-apply]').isDisabled());
        await click('[data-action=ai-late]');
        assert.equal(await page.locator('[name=ai-task]:checked').count(), 1);
        await click('[data-action=ai-apply]');
        await page.locator('#toast').filter({ hasText: 'Task scheduled' }).waitFor();
        const saved = await persisted();
        assert.equal(saved.find((t) => t.id === 'overdue').when, M.addDays(today, 1));
        assert.equal(saved.find((t) => t.id === 'unscheduled').when, 'inbox');
        assert.equal(saved.find((t) => t.id === 'fixed').when, today);
        if (!mobile) {
          await click('#main [data-action=ai-generate]');
          await page.locator('.ai-insight').waitFor();
          const review = await page.evaluate(() => window.assistantPrompts.at(-1));
          assert.ok(Object.values(review).every((value) => typeof value === 'number'));
        }
        await page.reload();
        await page.locator('.row').first().waitFor();
        assert.deepEqual(await persisted(), saved);
        assert.deepEqual(errors, []);
      },
    );
  }
});
