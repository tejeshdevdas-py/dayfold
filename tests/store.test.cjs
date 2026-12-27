'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../store.js');

const example = { version: 1, projects: [], tasks: [], settings: {} };

function validate(state) {
  if (state?.version !== 1) throw new Error('Unsupported version');
  const { version, projects, tasks, settings } = state;
  return structuredClone({ version, projects, tasks, settings });
}

function memory() {
  const entries = new Map();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    clear: () => entries.clear(),
  };
}

test('only missing data means first use, and saves store the validated clone', () => {
  const storage = memory();
  const store = create(storage, validate);
  assert.equal(store.load(), null);
  const saved = store.save({ ...example, transient: 'discard' });
  assert.deepEqual(saved, example);
  saved.tasks.push({ title: 'New' });
  assert.deepEqual(JSON.parse(storage.getItem(store.key)), example);
  assert.deepEqual(create(storage, validate).load(), example);
  store.save(saved);
  assert.deepEqual(store.load(), saved);
});

test('stale creates, updates and edits following a clear cannot clobber data', () => {
  const storage = memory();
  const first = create(storage, validate);
  const other = create(storage, validate);
  const update = { ...example, settings: { theme: 'dark' } };
  other.load();
  first.save(example);
  assert.throws(() => other.save(update), { code: 'stale' });
  assert.throws(() => create(storage, validate).save(update), { code: 'stale' });
  other.load();
  other.save(update);
  assert.throws(() => first.save(example), { code: 'stale' });
  assert.deepEqual(first.load(), update);
  storage.clear();
  assert.throws(() => first.save(example), { code: 'stale' });
  assert.equal(first.load(), null);
});

test('malformed or unsupported data can only be replaced through explicit recovery', () => {
  const storage = memory();
  const store = create(storage, validate);
  for (const raw of ['', 'null', '{broken', '{"version":2}']) {
    storage.setItem(store.key, raw);
    assert.throws(store.load, { code: 'corrupt', raw });
    assert.throws(() => store.save(example), { code: 'stale' });
    assert.throws(() => store.recover('different', example), { code: 'stale' });
    assert.throws(() => store.recover(raw, {}), { code: 'invalid' });
    assert.equal(storage.getItem(store.key), raw);
    assert.deepEqual(store.recover(raw, example), example);
    assert.throws(() => store.recover(raw, example), { code: 'stale' });
    assert.deepEqual(store.load(), example);
  }
});

test('recovery cannot overwrite a repair made by another tab', () => {
  const storage = memory();
  const store = create(storage, validate);
  storage.setItem(store.key, 'broken');
  assert.throws(store.load, { code: 'corrupt' });
  storage.setItem(store.key, JSON.stringify(example));
  assert.throws(() => store.recover('broken', example), { code: 'stale' });
  assert.deepEqual(store.load(), example);
});

test('denied access, bad data and quota failures do not replace the last save', () => {
  assert.throws(create(null, validate).load, { code: 'unavailable' });
  const storage = memory();
  const store = create(storage, validate);
  store.save(example);
  const update = { ...example, settings: { theme: 'light' } };
  const { setItem, getItem } = storage;
  assert.throws(() => store.save({}), { code: 'invalid' });
  storage.setItem = () => {
    throw new Error('Denied');
  };
  assert.throws(() => store.save(update), { code: 'unavailable' });
  storage.setItem = () => {
    throw new DOMException('Full', 'QuotaExceededError');
  };
  assert.throws(() => store.save(update), { code: 'quota' });
  assert.deepEqual(JSON.parse(getItem(store.key)), example);
  storage.setItem = setItem;
  store.save(update);
  storage.getItem = () => {
    throw new Error('Denied');
  };
  assert.throws(() => store.save(example), { code: 'unavailable' });
  assert.throws(store.load, { code: 'unavailable' });
  storage.getItem = getItem;
  assert.throws(() => store.save(example), { code: 'stale' });
  assert.deepEqual(store.load(), update);
});

test('watch handles changes and clear, ignores unrelated keys and unsubscribes', () => {
  const storage = memory();
  const store = create(storage, validate);
  const target = new EventTarget();
  const dispatch = (key, storageArea = storage) =>
    target.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea }));
  let calls = 0;
  const unwatch = store.watch(target, () => {
    calls++;
  });
  dispatch('another-app');
  dispatch(store.key, memory());
  assert.equal(calls, 0);
  dispatch(store.key);
  dispatch(null);
  assert.equal(calls, 2);
  unwatch();
  dispatch(store.key);
  assert.equal(calls, 2);
});
