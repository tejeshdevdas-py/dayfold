'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const read = (file) => readFileSync(join(__dirname, '..', file), 'utf8');
const scope = 'https://example.test/people/dayfold/';
const prefix = 'dayfold:' + encodeURIComponent(scope) + ':';

// Run the actual worker with in-memory stand-ins for browser events and storage.
function worker() {
  const handlers = {};
  const log = { removed: [], claimed: false, fetched: [] };
  const cache = {
    async addAll(requests) {
      log.requests = Array.from(requests);
    },
  };
  const caches = {
    async open(name) {
      log.name = name;
      return cache;
    },
    async match(url, { cacheName }) {
      return { url, cacheName };
    },
    async keys() {
      return [];
    },
    async delete(name) {
      log.removed.push(name);
    },
  };
  const self = {
    registration: { scope },
    clients: {
      async claim() {
        log.claimed = true;
      },
    },
    addEventListener(name, fn) {
      handlers[name] = fn;
    },
  };
  const fetch = async (request) => {
    log.fetched.push(request.url);
    return 'network';
  };
  runInNewContext(read('sw.js'), { self, caches, fetch, Request, URL });

  function dispatch(type, options = {}) {
    let response;
    const capture = (promise) => {
      response = promise;
    };
    const request = { url: scope, method: 'GET', mode: 'navigate', headers: new Headers(), ...options };
    handlers[type]({ request, waitUntil: capture, respondWith: capture });
    return response;
  }
  return { dispatch, log, cache, caches };
}

test('one atomic install includes the launch page and every declared icon at a nested path', async () => {
  const { dispatch, log } = worker();
  await dispatch('install');
  assert.ok(log.name.startsWith(prefix));
  const urls = log.requests.map((request) => request.url);
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(new URL(manifest.start_url, scope).href, scope);
  assert.equal(new URL(manifest.scope, scope).href, scope);
  for (const file of [
    'index.html',
    'app.js',
    'styles.css',
    'seed.js',
    'inter.woff2',
    'manifest.webmanifest',
    ...manifest.icons.map((icon) => icon.src),
  ]) {
    assert.ok(urls.includes(new URL(file, scope).href), file);
  }
  for (const request of log.requests) {
    assert.ok(request.url.startsWith(scope));
    assert.equal(request.cache, 'reload');
    assert.equal(request.mode, 'same-origin');
    assert.equal(request.redirect, 'error');
  }
});

test('an incomplete download fails installation without touching the old worker', async () => {
  const { dispatch, cache, log } = worker();
  cache.addAll = async () => {
    throw new Error('one file unavailable');
  };
  await assert.rejects(dispatch('install'), /unavailable/);
  assert.equal(log.claimed, false);
  assert.deepEqual(log.removed, []);
});

test('activation removes only obsolete caches for this exact installation', async () => {
  const { dispatch, caches, log } = worker();
  await dispatch('install');
  const obsolete = prefix + 'old';
  caches.keys = async () => [
    log.name,
    obsolete,
    'unrelated',
    'dayfold:' + encodeURIComponent(scope + 'other/') + ':old',
  ];
  await dispatch('activate');
  assert.deepEqual(log.removed, [obsolete]);
  assert.equal(log.claimed, true);
});

test('only exact shell requests and root navigation use the current cache', async () => {
  const { dispatch, log } = worker();
  await dispatch('install');
  const index = { url: scope + 'index.html', cacheName: log.name };
  assert.deepEqual(await dispatch('fetch'), index);
  assert.deepEqual(await dispatch('fetch', { url: index.url }), index);
  const url = scope + 'app.js';
  assert.deepEqual(await dispatch('fetch', { url, mode: 'cors' }), { url, cacheName: log.name });
  for (const options of [
    { url: 'https://elsewhere.test/app.js' },
    { url: scope + 'private.json' },
    { url: scope + '?query=1' },
    { url: url + '?query=1' },
    { mode: 'cors' },
    { url, method: 'POST' },
    { url, headers: new Headers({ range: 'bytes=0-5' }) },
  ]) {
    assert.equal(dispatch('fetch', options), undefined);
  }
  assert.deepEqual(log.fetched, []);
});

test('eviction and storage failures fall back to the original network request', async () => {
  const { dispatch, caches, log } = worker();
  caches.match = async () => undefined;
  assert.equal(await dispatch('fetch'), 'network');
  caches.match = async () => {
    throw new Error('storage denied');
  };
  assert.equal(await dispatch('fetch', { url: scope + 'app.js' }), 'network');
  assert.deepEqual(log.fetched, [scope, scope + 'app.js']);
});
