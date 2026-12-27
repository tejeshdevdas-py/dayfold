'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const M = require('../model.js');
const { markdown, matchesSmart, makeProject, templateFrom } = require('../studio.js');
const { merge } = require('../sync.js');
const tasks = (...rows) =>
  M.validate({ version: 1, projects: [], tasks: rows.map(([id, patch]) => ({ id, title: id, ...patch })) });
const day = '2026-03-15';
test('tasks from earlier versions acquire defaults without changing a date, reminder or note', () => {
  const item = { when: day, time: '09:45', timeZone: 'UTC', reminder: 5, notes: 'Morning' };
  const s = tasks(['before', item]);
  assert.deepEqual(s.tasks[0], M.task({ id: 'before', title: 'before', ...item }));
  assert.deepEqual(s.tasks[0].files, []);
  assert.equal(s.tasks[0].stage, 'todo');
  assert.equal(s.tasks[0].spent, 0);
  assert.equal(s.tasks[0].priority, 'auto');
});
test('dependencies prevent early completion and reject cycles, missing references and self-links', () => {
  const plan = tasks(['a', { depends: ['b'] }], ['b']);
  assert.throws(() => M.toggle(plan, 'a', day), /prerequisites/);
  const completed = M.toggle(M.toggle(plan, 'b', day), 'a', day);
  assert.equal(completed.tasks[0].completed, day);
  assert.throws(() => tasks(['a', { depends: ['b'] }], ['b', { depends: ['a'] }]), /each other/);
  assert.throws(() => tasks(['a', { depends: ['a'] }]), /prerequisite/);
  assert.throws(() => tasks(['a', { depends: ['c'] }]), /prerequisite/);
  const retained = M.unlinkMissing(plan.tasks.slice(0, 1));
  assert.deepEqual(retained[0].depends, []);
});
test('trash temporarily releases a prerequisite and restoring it blocks the unfinished task again', () => {
  const plan = tasks(['release', { depends: ['review'] }], ['review', { deleted: day }]);
  assert.equal(M.toggle(plan, 'release', day).tasks[0].completed, day);
  const restored = M.validate(JSON.parse(JSON.stringify(plan)));
  restored.tasks[1].deleted = '';
  assert.throws(() => M.toggle(restored, 'release', day), /prerequisites/);
  const afterReview = M.toggle(restored, 'review', day);
  assert.equal(M.toggle(afterReview, 'release', day).tasks[0].completed, day);
});
test('long chains validate without recursion', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => [String(i), { depends: i ? [String(i - 1)] : [] }]);
  assert.equal(tasks(...rows).tasks.length, 5000);
});
test('independent edits can create a dependency cycle only after merge', () => {
  const s = tasks(['a'], ['b']);
  const l = tasks(['a', { depends: ['b'] }], ['b']);
  const r = tasks(['a'], ['b', { depends: ['a'] }]);
  assert.equal(merge(s, l, r).planner, null);
  assert.deepEqual(M.validate(merge(s, l, r, 'remote').planner), r);
  assert.deepEqual(M.validate(merge(s, l, r, 'local').planner), l);
  assert.deepEqual(merge(s, l, tasks(['a'])).planner.tasks[0].depends, []);
});
test('repeating work resets tracked time, status and attachments on the new occurrence', () => {
  const files = [{ name: 'memo.txt', data: 'YQ==', size: 1 }];
  const s = tasks([
    'repeat',
    { when: day, repeat: 'daily', files, spent: 435, estimate: 50, stage: 'doing' },
  ]);
  const next = M.toggle(s, 'repeat', day);
  assert.equal(next.tasks[1].estimate, 50);
  assert.equal(next.tasks[1].spent, 0);
  assert.equal(next.tasks[1].stage, 'todo');
  assert.deepEqual(next.tasks[1].files, []);
  assert.deepEqual(next.tasks[0].files, files);
});
test('untrusted backups cannot introduce arbitrary workflow values or invalid attachments', () => {
  for (const bad of [
    { stage: 'unknown' },
    { priority: 'custom' },
    { spent: -1 },
    { estimate: 1441 },
    { quadrant: 'urgent' },
    { files: 1 },
    { files: [{ name: 'file', data: 'QQ==', size: 2 }] },
    { files: [{ name: 'file', size: 525000, data: '' }] },
  ])
    assert.throws(() => tasks(['a', bad]));
  const file = { name: 'file', size: 400000, data: Buffer.alloc(400000).toString('base64') };
  assert.throws(() => tasks(['x', { files: Array(4).fill(file) }]), /1.5 MB/);
});
test('template instances shift dates together, remap internal links and reset checklists', () => {
  const p = { id: 'one', name: 'Trip', color: '#112233' };
  const original = tasks(
    ['a', { when: day, completed: day, checklist: [{ done: true, text: 'shoes' }] }],
    ['b', { when: '2026-03-17', deadline: '2026-03-18', depends: ['a'] }],
  );
  original.tasks.forEach((t) => {
    t.projectId = p.id;
  });
  const template = templateFrom(original, p, 'Outline');
  const { project, tasks: copies } = makeProject(template, 'Another trip', '2026-03-31');
  assert.equal(copies[1].when, '2026-04-02');
  assert.equal(copies[1].deadline, '2026-04-03');
  assert.deepEqual(copies[1].depends, [copies[0].id]);
  assert.equal(copies[0].projectId, project.id);
  assert.notEqual(copies[0].id, 'a');
  assert.equal(copies[0].completed, '');
  assert.equal(copies[0].checklist[0].done, false);
});
test('smart filters work together and exclude completed tasks', () => {
  const t = M.task({ title: 'Pack for trip', when: day, tags: ['Travel'], stage: 'doing' });
  const rule = { period: 'soon', query: 'PACK', tag: 'Travel', stage: 'doing', rank: 'normal' };
  assert.ok(
    matchesSmart(
      t,
      rule,
      day,
      () => 'normal',
      () => false,
    ),
  );
  assert.ok(
    !matchesSmart(
      t,
      rule,
      day,
      () => 'high',
      () => false,
    ),
  );
  assert.ok(
    !matchesSmart(
      { ...t, completed: day },
      rule,
      day,
      () => 'normal',
      () => false,
    ),
  );
});
test('a project template carries a recurring series once and remaps internal prerequisites', () => {
  const p = { id: 'p', name: 'Routines', color: '#112233' };
  let state = tasks(['walk', { when: day, repeat: 'daily' }], ['review', { depends: ['walk'] }]);
  state.tasks.forEach((t) => {
    t.projectId = p.id;
  });
  for (let i = 0; i < 7; i++) state = M.toggle(state, state.tasks[i].id, M.addDays(day, i));
  const copy = makeProject(templateFrom(state, p, 'Habits'), 'Next month', day);
  assert.equal(copy.tasks.length, 2);
  assert.equal(copy.tasks[0].when, day);
  assert.deepEqual(copy.tasks[1].depends, [copy.tasks[0].id]);
});
test('concurrent file additions over quota request an explicit attachment choice', () => {
  const file = { name: 'notes.txt', size: 410000, data: Buffer.alloc(410000).toString('base64') };
  const base = tasks(['a'], ['b']);
  const left = tasks(['a', { files: [file, file], title: 'Left' }], ['b']);
  const right = tasks(['a'], ['b', { files: [file, file], title: 'Right' }]);
  const issue = merge(base, left, right);
  assert.equal(issue.planner, null);
  assert.equal(issue.conflicts[0].kind, 'files');
  const chosen = M.validate(merge(base, left, right, 'local').planner);
  assert.deepEqual(
    chosen.tasks.map((t) => [t.title, t.files.length]),
    [
      ['Left', 2],
      ['Right', 0],
    ],
  );
});
test('Markdown preview encodes HTML and leaves unsupported links as text', () => {
  const escape = (s) => s.replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const html = markdown(
    '## Head\n- **Ready**\n- [Site](https://example.org)\n<img src=x> [Click](javascript:bad)',
    escape,
  );
  assert.match(html, /<strong>Ready<\/strong>/);
  assert.match(html, /<a rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /<img|href="javascript/);
});
