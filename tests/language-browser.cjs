'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit, firefox } = require('playwright');
const appServer = require('../tools/serve.cjs');

test('language selection localizes labels and dates while project, tag and task names stay literal', async (t) => {
  const server = appServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const engine = process.env.BROWSER || 'chromium';
  const browser = await { chromium, webkit, firefox }[engine].launch({
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL : undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'UTC' });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(7500);
  await page.clock.setFixedTime(new Date('2031-02-14T16:00:00Z'));
  await page.addInitScript(() => {
    if (location.protocol !== 'http:' || localStorage.getItem('dayfold.v1')) return;
    localStorage.setItem(
      'dayfold.v1',
      JSON.stringify({
        version: 1,
        tasks: [
          {
            id: 'one',
            title: 'Today',
            notes: 'Save changes',
            when: '2031-02-14',
            time: '17:00',
            tags: ['Inbox'],
            projectId: 'home',
          },
          { id: 'two', title: '<b>New task</b> $&', when: '2031-02-14', evening: true },
        ],
        projects: [{ id: 'home', name: 'Search', color: '#114433' }],
        settings: {},
      }),
    );
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  const $ = (selector) => page.locator(selector);
  const planner = () => page.evaluate(() => localStorage.getItem('dayfold.v1'));
  const settings = () => $('#side [data-action=settings]').click();
  const close = () => $('#modal .modal-head button').click();
  const lang = $('[data-day-language]');
  const previous = await planner();
  assert.equal(await $('h1').innerText(), 'Today');
  await settings();
  assert.equal(await lang.inputValue(), 'en');
  await lang.selectOption('es');
  assert.equal(await $('#modal-title').innerText(), 'Ajustes');
  assert.equal(
    await $('.day-language').evaluate((el) => el.firstChild.textContent.trim()),
    'Idioma en este dispositivo',
  );
  await close();
  assert.equal(await $('html').getAttribute('lang'), 'es');
  assert.equal(await $('h1').innerText(), 'Hoy');
  assert.match(await $('.intro .date').innerText(), /febrero/i);
  assert.match(await $('.group-top').last().innerText(), /Esta noche/i);
  assert.equal(await $('#side [data-view="project:home"] .truncate').innerText(), 'Search');
  assert.equal(await $('#side [data-view="tag:Inbox"] .truncate').innerText(), 'Inbox');
  assert.equal(await $('.task-title').first().innerText(), 'Today');
  assert.equal(await $('.task-title').last().innerText(), '<b>New task</b> $&');
  assert.equal(await $('.task-title b').count(), 0);
  assert.equal(await $('[data-action=toggle]').first().getAttribute('aria-label'), 'Today');
  assert.equal(
    await $('[data-action=taskmenu]').first().getAttribute('aria-label'),
    'Acciones para Today',
  );
  assert.match(await $('.task-meta').first().innerText(), /17:00/);
  await $('[data-action=edit]').first().click();
  assert.equal(await $('#task-title').getAttribute('aria-label'), 'Título de la tarea');
  assert.equal(await $('#task-title').inputValue(), 'Today');
  assert.equal(await $('[name=notes]').inputValue(), 'Save changes');
  assert.equal(await $('[name=projectId] option:checked').innerText(), 'Search');
  assert.equal(await $('[name=when] option:checked').innerText(), 'Hoy');
  assert.equal(await $('[name=when]').inputValue(), 'today');
  assert.equal(await $('#task-form [type=submit]').innerText(), 'Guardar cambios');
  await close();
  await page.reload();
  assert.equal(await $('h1').innerText(), 'Hoy');
  await $('#side [data-view=calendar]').click();
  assert.equal(
    await $('.bd-name')
      .first()
      .evaluate((el) => el.firstChild.textContent.trim()),
    'Sin fecha',
  );
  assert.match(await $('.bd-jump').innerText(), /feb/i);
  assert.equal(await $('.bd-hours > div').first().innerText(), '00:00');
  assert.match(await $('.bd-slot').first().getAttribute('aria-label'), /^Nueva tarea/);
  await $('[data-action=bd-mode][data-value=month]').click();
  assert.match(await $('.bd-jump').innerText(), /febrero/i);
  await $('#side [data-view=today]').click();
  await settings();
  await lang.selectOption('hi');
  assert.equal(await $('#modal-title').innerText(), 'सेटिंग्स');
  await close();
  assert.equal(await $('h1').innerText(), 'आज');
  assert.equal(await $('.toolbar [data-action=new]').innerText(), 'नया काम');
  assert.match(await $('.intro .date').innerText(), /फ़रवरी|फरवरी/);
  assert.equal(await planner(), previous);
  await $('#side [data-view="project:home"]').click();
  assert.equal(await $('h1').innerText(), 'Search');
  await settings();
  await lang.selectOption('en');
  await close();
  assert.equal(await $('html').getAttribute('lang'), 'en');
  await page.setViewportSize({ width: 360, height: 800 });
  for (const code of ['hi', 'es']) {
    await $('#main [data-action=panel]').click();
    await settings();
    await lang.selectOption(code);
    await close();
    await $('#side [data-view=today]').click();
    await $('.toolbar [data-action=new]').click();
    assert.ok(await $('#modal').evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth));
    await close();
    assert.ok(await $('#main').evaluate((main) => main.scrollWidth <= main.clientWidth));
  }
  assert.equal(await planner(), previous);
  assert.deepEqual(errors, []);
});
