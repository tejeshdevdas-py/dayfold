'use strict';
// A reproducible UI tuning experiment. The production files are never changed.
// Each candidate uses exactly the same planner, query, navigation and scroll depth.
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { once } = require('node:events');
const { strict: assert } = require('node:assert');
const appServer = require('./serve.cjs');
const M = require('../model.js');
const root = join(__dirname, '..');
const source = readFileSync(join(root, 'app.js'), 'utf8');
const pattern = /const batch\s*=\s*\{[^}]+\};/;
const base = process.argv[2];
const repetitions = 3;
function planner() {
  const date = M.today();
  const projects = Array.from({ length: 12 }, (_, i) => ({
    id: 'p' + i,
    name: 'Team ' + i,
    color: '#396bc4',
  }));
  const tasks = Array.from({ length: 1200 }, (_, i) =>
    M.task({
      id: 'r' + i,
      title: 'Review brief ' + i,
      projectId: 'p' + (i % 12),
      when: i < 720 ? date : 'anytime',
      tags: ['group ' + (i % 7)],
      notes: i % 2 ? 'Check the document.' : '',
      time: i % 4 ? '' : '11:30',
      deadline: i % 5 ? '' : date,
      evening: i % 6 === 5,
      checklist: i % 3 ? [] : [{ text: 'Review', done: false }],
    }),
  );
  return { version: 1, projects, tasks, settings: {} };
}
function variations() {
  const configs = [];
  for (const first of [16, 20, 24, 28, 32])
    for (const next of [16, 24, 32, 40, 48])
      for (const results of [12, 16, 20, 24]) configs.push({ first, next, results });
  // The stride is coprime to 100. Interleave small and large settings.
  return configs.map((_, i) => configs[(i * 37 + 13) % configs.length]);
}
function measure(repetitions) {
  const $ = (s) => document.querySelector(s);
  const all = (s) => [...document.querySelectorAll(s)];
  function click(s) {
    const el = $(s);
    if (!el) throw Error('Missing ' + s);
    el.click();
  }
  function time(action) {
    const start = performance.now();
    action();
    document.body.getBoundingClientRect();
    return performance.now() - start;
  }
  function verify(condition, message) {
    if (!condition) throw Error(message);
  }
  const trials = [];
  for (let n = 0; n < repetitions; n++) {
    click('#side [data-view=inbox]');
    const navigation = time(() => click('#side [data-view=anytime]'));
    const first = all('.row');
    verify(first.length >= 16 && first[0].dataset.id === 'r0', 'Incomplete first screen');
    let worst = 0,
      append = 0;
    while (all('.row').length < 124) {
      const ms = time(() => click('[data-action=load-more]'));
      append += ms;
      worst = Math.max(worst, ms);
    }
    verify(
      all('.row').every((r, i) => r.dataset.id === 'r' + i),
      'Out-of-order scroll results',
    );
    const search = time(() => click('#side [data-action=search]'));
    const query = $('#query');
    const type = (q) => {
      query.value = q;
      query.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const filter = time(() => type('brief 1'));
    const firstResults = all('#results [data-action=found]').length;
    verify(firstResults >= 12, 'Incomplete search results');
    const deeper = time(() => {
      while (all('#results [data-action=found]').length < 46) click('[data-action=more-results]');
    });
    verify(all('#results [data-action=found]')[45].dataset.id === 'r134', 'Search order changed');
    const exact = time(() => type('brief 1199'));
    verify(
      all('#results [data-action=found]').length === 1 &&
        $('#results [data-action=found]').dataset.id === 'r1199',
      'Deep task missing',
    );
    click('#modal [data-action=close]');
    // Include worst observed append latency as well as cumulative work.
    trials.push({
      navigation,
      append,
      worst,
      search,
      filter,
      deeper,
      exact,
      score: navigation + append + worst + search + filter + deeper + exact,
    });
  }
  // Exercise incremental sections independently of the timed run.
  click('#side [data-view=today]');
  const seen = new Set();
  while ($('[data-action=load-more]')) click('[data-action=load-more]');
  for (const row of all('.row')) {
    verify(!seen.has(row.dataset.id), 'Duplicate row');
    seen.add(row.dataset.id);
  }
  verify(seen.size === 816 && all('.group').length === 2, 'Incorrect day or evening totals: ' + seen.size);
  verify(all('.group')[1].querySelectorAll('.row').length === 136, 'Evening grouping error');
  return trials;
}
function median(rows) {
  return Object.fromEntries(
    Object.keys(rows[0]).map((key) => {
      const values = rows.map((r) => r[key]).sort((a, b) => a - b);
      return [key, Number(values[Math.floor(values.length / 2)].toFixed(2))];
    }),
  );
}
async function run() {
  const server = appServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    const data = planner();
    assert.equal(M.list(data, 'today').length, 816);
    await page.addInitScript((raw) => localStorage.setItem('dayfold.v1', raw), JSON.stringify(data));
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    let script = source,
      model = readFileSync(join(root, 'model.js'), 'utf8');
    await page.route('**/app.js', (r) => r.fulfill({ contentType: 'text/javascript', body: script }));
    await page.route('**/model.js', (r) => r.fulfill({ contentType: 'text/javascript', body: model }));
    async function trial(code, repeat) {
      script = code;
      await page.goto(url);
      await page.waitForSelector('#side [data-view=inbox]');
      await page.evaluate(() => document.fonts.ready);
      return median(await page.evaluate(measure, repeat));
    }
    assert.ok(pattern.test(source), 'Missing batch configuration');
    const build = (config) => source.replace(pattern, 'const batch = ' + JSON.stringify(config) + ';');
    const rows = [];
    await trial(source, 1);
    if (!process.env.VERIFY_ONLY) {
      for (const config of variations()) {
        const result = {
          iteration: rows.length + 1,
          ...config,
          ...(await trial(build(config), repetitions)),
        };
        rows.push(result);
        console.log(JSON.stringify(result));
      }
      const shortlist = rows.sort((a, b) => a.score - b.score).slice(0, 5);
      for (const row of shortlist) {
        const { first, next, results } = row;
        row.retest = await trial(build({ first, next, results }), 9);
      }
      shortlist.sort((a, b) => a.retest.score - b.retest.score);
      console.log(JSON.stringify({ shortlist }));
    }
    console.log(JSON.stringify({ current: await trial(source, 9) }));
    if (base) {
      model = readFileSync(join(base, 'model.js'), 'utf8');
      console.log(JSON.stringify({ baseline: await trial(readFileSync(join(base, 'app.js'), 'utf8'), 9) }));
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
