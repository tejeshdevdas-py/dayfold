'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const model = require('../model.js');
const { merge, create } = require('../sync.js');

const task = (id, fields) => model.task({ id, title: id, ...fields });
const plan = (...tasks) => model.validate({ version: 1, projects: [], tasks });
const base = plan(task('a'), task('b'));
const edit = (value, fn) => {
  const copy = structuredClone(value);
  fn(copy);
  return model.validate(copy);
};

test('independent edits combine symmetrically and do not mutate inputs', () => {
  const left = edit(base, (p) => {
    p.tasks[0].title = 'Title';
    p.tasks.push(task('x'), task('w'));
    p.settings.sort = 'manual';
  });
  const right = edit(base, (p) => {
    p.tasks[0].notes = 'Notes';
    p.tasks.push(task('y'));
    p.settings.theme = 'system';
  });
  const result = merge(base, left, right);
  assert.deepEqual(result, merge(base, right, left));
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.planner.tasks[0].title, 'Title');
  assert.equal(result.planner.tasks[0].notes, 'Notes');
  assert.deepEqual(
    result.planner.tasks.map((t) => t.id),
    ['a', 'b', 'x', 'w', 'y'],
  );
  assert.deepEqual(result.planner.settings, { sort: 'manual', theme: 'system' });
  assert.deepEqual(merge(base, result.planner, right).planner, result.planner);
  assert.deepEqual(merge(base, left, result.planner).planner, result.planner);
  assert.deepEqual(left.tasks[0].notes, '');
  assert.deepEqual(right.tasks[0].title, 'a');
});

test('deleted records stay gone, while concurrent edits require an explicit choice', () => {
  const removed = plan(task('b'));
  const edited = plan(task('a', { title: 'Edited' }), task('b'), task('c'));
  assert.deepEqual(merge(base, base, removed).planner, removed);
  assert.deepEqual(merge(base, removed, removed).planner, removed);
  for (const left of [removed, plan(task('a', { deleted: '2027-01-01' }), task('b'))]) {
    const result = merge(base, left, edited);
    assert.equal(result.planner, null);
    assert.equal(result.conflicts[0].id, 'a');
    assert.deepEqual(merge(base, left, edited, 'remote').planner, edited);
    assert.deepEqual(merge(base, left, edited, 'local').planner.tasks, [...left.tasks, task('c')]);
  }
});

test('resolving a title conflict preserves independent edits to the same task', () => {
  const left = plan(task('a', { title: 'one', notes: 'notes' }));
  const right = plan(task('a', { title: 'two', tags: ['red'] }));
  const { planner } = merge(base, left, right, 'local');
  assert.deepEqual(planner, plan(task('a', { title: 'one', notes: 'notes', tags: ['red'] })));
});

test('a schedule, time zone and reminder move together', () => {
  const original = plan(task('a', { when: '2027-01-01', time: '12:00' }));
  const left = plan(task('a'));
  const right = plan(task('a', { when: '2027-01-01', time: '12:00', reminder: 15, timeZone: 'UTC' }));
  assert.equal(merge(original, left, right).planner, null);
  assert.deepEqual(merge(original, left, right, 'remote').planner, right);
});

test('concurrent completions of a recurring task never create duplicate series', () => {
  const first = plan(task('a', { when: '2027-01-05', repeat: 'daily' }));
  const left = model.toggle(first, 'a', '2027-01-05');
  const next = model.toggle(first, 'a', '2027-01-05');
  const right = model.toggle(next, next.tasks[1].id, '2027-01-06');
  assert.equal(merge(first, left, right).planner, null);
  assert.deepEqual(merge(first, left, right, 'local').planner, left);
  assert.deepEqual(merge(first, left, right, 'remote').planner, right);
  assert.deepEqual(merge(first, plan(), right, 'local').planner, plan());
});

test('project removal retains independently added tasks without an invalid project reference', () => {
  const project = { id: 'p', name: 'Project', color: '#000000' };
  const original = edit(base, (p) => p.projects.push(project));
  const right = edit(original, (p) => p.tasks.push(task('c', { projectId: 'p' })));
  const { planner } = merge(original, base, right);
  assert.equal(model.validate(planner).tasks[2].projectId, '');
  assert.equal(planner.projects.length, 0);
  const collision = plan(task('p'));
  assert.equal(merge(base, original, collision).planner, null);
  assert.deepEqual(merge(base, original, collision, 'remote').planner, collision);
});

test('reorders and setting changes merge or prompt if the two preferences conflict', () => {
  const first = plan(task('a'), task('b'), task('c'));
  const left = plan(task('c'), task('a'), task('b'));
  const right = plan(task('b'), task('a'), task('c'));
  assert.deepEqual(merge(first, first, left).planner, left);
  left.settings.sort = 'title';
  right.settings.sort = 'date';
  assert.deepEqual(
    merge(first, left, right).conflicts.map((item) => item.kind),
    ['order', 'setting'],
  );
  assert.deepEqual(merge(first, left, right, 'local').planner, left);
  assert.deepEqual(merge(first, left, right, 'remote').planner, right);
});

// Make the network, account storage and journal independently controllable.
function fixture(initial = base, cloud = null) {
  const entries = new Map();
  const f = {
    local: initial,
    remote: cloud,
    revision: cloud ? 1 : 0,
    writes: 0,
    offline: false,
    journal: () => structuredClone(entries.get('project/user')),
    publish(value) {
      f.remote = structuredClone(value);
      f.revision++;
    },
    options: {
      key: 'project/user',
      pollMs: 0,
      validate: model.validate,
      async storage(key, method, value) {
        if (method === 'put') entries.set(key, structuredClone(value));
        if (method === 'get') return structuredClone(entries.get(key));
      },
      read: () => structuredClone(f.local),
      async apply(next, expected, signal) {
        signal.throwIfAborted();
        if (f.dirty) return false;
        assert.deepEqual(expected, f.local);
        f.local = structuredClone(next);
        return true;
      },
      async fetchRemote() {
        if (f.offline) throw new Error('No network');
        return { revision: f.revision, planner: structuredClone(f.remote) };
      },
      async writeRemote(expected, value) {
        f.writes++;
        if (expected !== f.revision) return { ok: false, revision: f.revision };
        f.publish(value);
        return { ok: true, revision: f.revision };
      },
    },
    engine: (options) => create({ ...f.options, ...options }),
  };
  return f;
}

async function connected(f) {
  const engine = f.engine();
  assert.equal((await engine.start()).state, 'consent');
  assert.equal((await engine.resolve('local')).state, 'synced');
  return engine;
}

test('revocation on a write pauses sync until an explicit recheck and preserves subsequent edits', async () => {
  const f = fixture();
  (await connected(f)).stop();
  let allowed = false,
    calls = 0;
  const engine = f.engine({
    async writeRemote(...args) {
      calls++;
      if (!allowed) throw Object.assign(new Error('private details'), { code: 'premium' });
      return f.options.writeRemote(...args);
    },
  });
  f.local = plan(task('one'));
  const result = await engine.start();
  assert.equal(result.state, 'locked');
  assert.doesNotMatch(result.message, /private details/);
  f.local = plan(task('two'));
  assert.equal((await engine.mark()).state, 'locked');
  assert.equal(calls, 1);
  assert.deepEqual(f.remote, base);
  allowed = true;
  assert.equal((await engine.run()).state, 'synced');
  assert.deepEqual(f.remote, f.local);
  assert.equal(calls, 2);
  engine.stop();
});

test('first upload requires consent and permits copying the local planner at confirmation time', async () => {
  const f = fixture(null);
  const engine = f.engine();
  assert.equal((await engine.start()).hasRemote, false);
  assert.equal((await engine.resolve('remote')).state, 'consent');
  assert.equal(f.writes, 0);
  f.local = base;
  assert.equal((await engine.resolve('local')).state, 'synced');
  assert.equal(f.writes, 1);
  assert.deepEqual(f.remote, base);
  assert.equal(await engine.backup(), null);
});

test('first download cannot be bypassed or approved against a stale remote revision', async () => {
  const f = fixture(null, base);
  const engine = f.engine();
  assert.equal((await engine.start()).hasRemote, true);
  assert.equal((await engine.resolve('local')).state, 'consent');
  f.publish(plan(task('c')));
  assert.equal((await engine.resolve('remote')).state, 'consent');
  assert.equal(f.local, null);
  assert.equal((await engine.resolve('remote')).state, 'synced');
  assert.deepEqual(f.local, f.remote);
  assert.equal(f.writes, 0);
});

test('offline changes survive restarting the engine and merge with another device', async () => {
  const f = fixture();
  const engine = await connected(f);
  f.offline = true;
  f.local = plan(task('b'), task('c'));
  assert.equal((await engine.mark()).state, 'offline');
  assert.deepEqual(f.journal().pending, f.local);
  engine.stop();
  assert.equal(await engine.backup(), null);
  f.publish(plan(task('a'), task('b', { notes: 'remote' })));
  f.offline = false;
  const resumed = f.engine();
  assert.equal((await resumed.start()).state, 'synced');
  assert.deepEqual(f.local, plan(task('b', { notes: 'remote' }), task('c')));
  assert.deepEqual(f.local, f.remote);
  assert.equal(await resumed.backup(), null);
});

test('missing local storage is never uploaded as an empty planner, even on restart', async () => {
  const f = fixture();
  const engine = await connected(f);
  f.local = null;
  assert.equal((await engine.run()).state, 'consent');
  engine.stop();
  f.local = plan();
  const restored = f.engine();
  assert.equal((await restored.start()).state, 'consent');
  assert.deepEqual(f.remote, base);
  assert.equal((await restored.resolve('remote')).state, 'synced');
  assert.deepEqual(f.local, base);
});

test('updated records invalidate a pending conflict decision and require a fresh resolution', async () => {
  const f = fixture();
  const engine = await connected(f);
  f.local = plan(task('a', { title: 'mine' }), task('b'));
  f.publish(plan(task('a', { title: 'cloud' }), task('b')));
  const status = await engine.mark();
  assert.equal(status.state, 'conflict');
  assert.equal(status.conflicts[0].id, 'a');
  f.publish(plan(task('a', { title: 'newer' }), task('b'), task('c')));
  assert.equal((await engine.resolve('remote')).state, 'conflict');
  assert.equal((await engine.resolve('local')).state, 'synced');
  assert.deepEqual(f.remote, plan(task('a', { title: 'mine' }), task('b'), task('c')));
});

test('a concurrent remote replacement cannot reuse consent to create an empty account', async () => {
  const f = fixture();
  const engine = await connected(f);
  f.remote = null;
  f.revision = 0;
  f.local = plan(task('mine'));
  assert.equal((await engine.run()).state, 'consent');
  f.revision = 2;
  f.publish(plan(task('another')));
  const status = await engine.resolve('local');
  assert.equal(status.state, 'consent');
  assert.equal(status.hasRemote, true);
  assert.deepEqual(f.remote, plan(task('another')));
  assert.deepEqual(await engine.backup(), f.local);
});

test('changes during a remote read are checkpointed before offering a backup', async () => {
  const f = fixture();
  (await connected(f)).stop();
  f.publish(plan(task('a', { title: 'remote' }), task('b')));
  const engine = f.engine({
    fetchRemote() {
      f.local = plan(task('a', { title: 'local' }), task('b'));
      return f.options.fetchRemote();
    },
  });
  assert.equal((await engine.start()).state, 'conflict');
  assert.deepEqual(await engine.backup(), f.local);
});

test('an open draft defers applying cloud changes without advancing the checkpoint', async () => {
  const f = fixture();
  const engine = await connected(f);
  f.dirty = true;
  f.publish(plan(task('b')));
  assert.equal((await engine.run()).state, 'pending');
  assert.deepEqual(f.journal().base, base);
  assert.deepEqual(f.local, base);
  f.dirty = false;
  assert.equal((await engine.run()).state, 'synced');
  assert.deepEqual(f.local, f.remote);
});

test('failed compare-and-set refetches and rebases instead of overwriting newer edits', async () => {
  const f = fixture();
  (await connected(f)).stop();
  f.local = plan(task('a'), task('b'), task('c'));
  let race = true;
  const engine = f.engine({
    async writeRemote(...args) {
      if (race) f.publish(plan(task('b')));
      race = false;
      return f.options.writeRemote(...args);
    },
  });
  assert.equal((await engine.start()).state, 'synced');
  assert.deepEqual(f.local, plan(task('b'), task('c')));
  assert.deepEqual(f.remote, f.local);
  assert.equal(f.writes, 3);
});

test('lost upload response followed by offline undo is recognized after restart', async () => {
  const f = fixture();
  (await connected(f)).stop();
  f.local = plan(task('a'));
  const engine = f.engine({
    async writeRemote(...args) {
      await f.options.writeRemote(...args);
      throw new Error('Disconnected');
    },
  });
  assert.equal((await engine.start()).state, 'offline');
  assert.deepEqual(f.journal().flight, f.remote);
  engine.stop();
  f.local = base;
  assert.equal((await f.engine().start()).state, 'synced');
  assert.deepEqual(f.remote, base);
});

test('a later deletion cannot be resurrected after a lost response and another remote revision', async () => {
  const f = fixture();
  (await connected(f)).stop();
  f.local = plan(task('a'), task('b'), task('new'));
  const engine = f.engine({
    async writeRemote(...args) {
      await f.options.writeRemote(...args);
      throw new Error('Disconnected');
    },
  });
  assert.equal((await engine.start()).state, 'offline');
  engine.stop();
  f.publish(base);
  f.local = edit(f.local, (p) => {
    p.tasks[0].notes = 'offline';
  });
  const resumed = f.engine();
  const status = await resumed.start();
  assert.equal(status.state, 'conflict');
  assert.deepEqual(
    status.conflicts.map((item) => item.id),
    ['new'],
  );
  assert.equal((await resumed.resolve('remote')).state, 'synced');
  assert.deepEqual(f.remote, plan(task('a', { notes: 'offline' }), task('b')));
});

test('reverting all changes while offline clears the pending backup', async () => {
  const f = fixture();
  const engine = await connected(f);
  f.offline = true;
  f.local = plan(task('a'));
  await engine.mark();
  assert.deepEqual(await engine.backup(), f.local);
  f.local = base;
  await engine.mark();
  assert.equal(await engine.backup(), null);
});

test('edits made during upload are sent in a second revision', async () => {
  const f = fixture();
  (await connected(f)).stop();
  f.local = plan(task('a'));
  const engine = f.engine({
    async writeRemote(...args) {
      f.local = plan(task('c'));
      return f.options.writeRemote(...args);
    },
  });
  assert.equal((await engine.start()).state, 'synced');
  assert.deepEqual(f.remote, plan(task('c')));
  assert.equal(f.writes, 3);
});

test('a stopped engine cannot apply a late response or sync a different account', async () => {
  const f = fixture();
  (await connected(f)).stop();
  const request = Promise.withResolvers();
  const started = Promise.withResolvers();
  const engine = f.engine({
    fetchRemote(signal) {
      started.resolve(signal);
      return request.promise;
    },
  });
  const result = engine.start();
  const signal = await started.promise;
  engine.stop();
  assert.ok(signal.aborted);
  f.local = plan(task('newOwner'));
  request.resolve({ revision: 2, planner: plan() });
  assert.equal((await result).state, 'stopped');
  assert.deepEqual(f.local, plan(task('newOwner')));
  assert.deepEqual(f.remote, base);
  const next = f.engine({ key: 'project/other' });
  assert.equal((await next.start()).state, 'consent');
  assert.equal(f.writes, 1);
});

test('bad cloud data, auth and storage errors fail closed and redact error details', async () => {
  const f = fixture();
  (await connected(f)).stop();
  f.remote = { version: 2 };
  const invalid = await f.engine().start();
  assert.equal(invalid.code, 'data');
  assert.deepEqual(f.local, base);
  const denied = () => {
    throw Object.assign(new Error('secret'), { status: 401 });
  };
  const auth = await f.engine({ fetchRemote: denied }).start();
  assert.equal(auth.code, 'auth');
  assert.doesNotMatch(auth.message, /secret/);
  const blocked = await f.engine({ storage: denied }).start();
  assert.equal(blocked.code, 'storage');
  assert.equal(f.writes, 1);
});
