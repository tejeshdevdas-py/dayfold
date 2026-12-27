'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { today, isDate, addDays, task, list, validate, toggle } = require('../model.js');

const date = '2028-03-03'; // Friday
const yesterday = '2028-03-02';
const tomorrow = '2028-03-04';

function fixture(...rows) {
  return {
    version: 1,
    projects: [{ id: 'work', name: 'Work', color: '#3344FA', sample: false }],
    tasks: rows.map((fields) => task({ title: fields.id, ...fields })),
    settings: { theme: 'system', expanded: true },
  };
}

test('calendar arithmetic handles leaps, short months, DST and year boundaries', () => {
  assert.ok(isDate(today()));
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(addDays('2100-02-28', 1), '2100-03-01');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-11-01', 1), '2026-11-02');
  assert.equal(addDays('0099-12-31', 1), '0100-01-01');
  assert.equal(addDays('2025-01-01', -1), '2024-12-31');
  assert.throws(() => addDays('0001-01-01', -1), RangeError);
  assert.throws(() => addDays('9999-12-31', 1), RangeError);
  assert.throws(() => addDays(date, 1.2), RangeError);
});

test('dates must be canonical, real local calendar dates', () => {
  for (const bad of [
    null,
    2028,
    [],
    '',
    '0000-02-03',
    '2026-02-29',
    '2026-04-31',
    '2026-10-00',
    '2026-13-01',
    '2026-6-01',
    ' 2026-01-01',
    '2026-01-01T04:30:45Z',
    '2026-01-01\n',
  ]) {
    assert.equal(isDate(bad), false);
    assert.throws(() => addDays(bad, 1), RangeError);
  }
});

test('calendar validation matches all month ends over a full Gregorian cycle', () => {
  for (let year = 2000; year < 2400; year++) {
    for (let month = 1; month <= 12; month++) {
      const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const prefix = year + '-' + String(month).padStart(2, '0') + '-';
      for (let day = 28; day <= 32; day++) {
        assert.equal(isDate(prefix + day), day <= last, prefix + day);
      }
    }
  }
  for (const date of ['0001-01-01', '0004-02-29', '9999-12-31']) assert.equal(isDate(date), true);
  for (const date of ['0001-02-29', '0100-02-29', '10000-01-01']) assert.equal(isDate(date), false);
});

test('task drafts start in Inbox and normalize user input', () => {
  const first = task();
  const second = task();
  assert.equal(first.title, '');
  assert.equal(first.when, 'inbox');
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.checklist, second.checklist);
  assert.notEqual(first.tags, second.tags);
  assert.equal(first.completed, '');
  const assigned = task({
    title: '  Pack  ',
    projectId: 'trip',
    tags: ['travel ', 'travel', 'summer'],
    repeat: 'weekly',
    time: '09:00',
  });
  assert.equal(assigned.when, 'anytime');
  assert.equal(assigned.repeat, 'none');
  assert.equal(assigned.title, 'Pack');
  assert.deepEqual(assigned.tags, ['travel', 'summer']);
  assert.equal(assigned.time, '09:00');
});

test('smart lists separate active, completed and deleted tasks while preserving order', () => {
  const state = fixture(
    { id: 'later', when: tomorrow, tags: ['errands'] },
    { id: 'in' },
    { id: 'old', when: yesterday, evening: true },
    { id: 'flex', when: 'anytime', projectId: 'work' },
    { id: 'eventually', when: 'someday' },
    { id: 'done', when: date, completed: date, projectId: 'work' },
    { id: 'now', when: date, tags: ['errands'], projectId: 'work' },
    { id: 'removed', when: date, deleted: date, tags: ['errands'] },
    { id: 'hidden', deleted: date, completed: yesterday },
  );
  const ids = (view) => list(state, view, date).map((item) => item.id);
  assert.deepEqual(ids('all'), ['later', 'in', 'old', 'flex', 'eventually', 'now']);
  assert.deepEqual(ids('inbox'), ['in']);
  assert.deepEqual(ids('today'), ['old', 'now']);
  assert.deepEqual(ids('upcoming'), ['later']);
  assert.deepEqual(ids('anytime'), ['old', 'flex', 'now']);
  assert.deepEqual(ids('someday'), ['eventually']);
  assert.deepEqual(ids('logbook'), ['done']);
  assert.deepEqual(ids('trash'), ['removed', 'hidden']);
  assert.deepEqual(ids('project:work'), ['flex', 'now']);
  assert.deepEqual(ids('tag:errands'), ['later', 'now']);
  assert.deepEqual(ids('tag:errand'), []);
  assert.deepEqual(ids('unknown'), []);
});

test('deadlines surface unscheduled tasks and never duplicate Today in Upcoming', () => {
  const state = fixture(
    { id: 'past', deadline: yesterday, when: 'anytime' },
    { id: 'inbox', deadline: date },
    { id: 'early', when: tomorrow, deadline: date },
    { id: 'start', when: date, deadline: tomorrow },
    { id: 'future', deadline: tomorrow, when: 'anytime' },
    { id: 'maybe', deadline: tomorrow, when: 'someday' },
  );
  assert.deepEqual(
    list(state, 'today', date).map((t) => t.id),
    ['past', 'inbox', 'early', 'start'],
  );
  assert.deepEqual(
    list(state, 'upcoming', date).map((t) => t.id),
    ['future', 'maybe'],
  );
  assert.equal(list(state, 'today', tomorrow).length, state.tasks.length);
  assert.throws(() => list(state, 'today', 'yesterday'));
});

test('the first of schedule and deadline controls the smart list, even after edits', () => {
  const state = fixture({ id: 'a', when: tomorrow }, { id: 'b', when: 'someday' });
  const [a, b] = state.tasks;
  for (const when of ['inbox', 'anytime', 'someday', yesterday, date, tomorrow]) {
    for (const deadline of ['', yesterday, date, tomorrow]) {
      a.when = when;
      a.deadline = deadline;
      const first = [when, deadline].filter(isDate).sort()[0];
      assert.deepEqual(list(state, 'today', date), first && first <= date ? [a] : []);
      assert.deepEqual(list(state, 'upcoming', date), first && first > date ? [a] : []);
    }
  }
  assert.equal(list(state, 'someday', date)[0], b);
  list(state, 'all', date).reverse();
  assert.equal(state.tasks[0], a);
});

test('completion is immutable and reopening restores the original nonrecurring task', () => {
  const state = fixture({ id: 'a', when: date }, { id: 'b', deleted: date });
  const closed = toggle(state, 'a', date);
  assert.notEqual(closed, state);
  assert.equal(closed.tasks[0].completed, date);
  assert.equal(state.tasks[0].completed, '');
  assert.deepEqual(toggle(closed, 'a', tomorrow), state);
  assert.equal(toggle(state, 'missing', date), state);
  assert.equal(toggle(state, 'b', date), state);
});

test('repeating tasks carry their metadata and deadline offset to a fresh occurrence', () => {
  const state = fixture(
    {
      id: 'a',
      when: yesterday,
      deadline: tomorrow,
      repeat: 'daily',
      time: '15:30',
      projectId: 'work',
      tags: ['home'],
      notes: 'notes',
      evening: true,
      checklist: [{ text: 'Book', done: true }],
    },
    { id: 'b' },
  );
  const closed = toggle(state, 'a', date);
  const [original, next, other] = closed.tasks;
  assert.equal(original.completed, date);
  assert.equal(original.nextId, next.id);
  assert.equal(other.id, 'b');
  assert.notEqual(next.id, original.id);
  assert.equal(next.when, tomorrow);
  assert.equal(next.deadline, '2028-03-06');
  assert.equal(next.nextId, '');
  assert.equal(next.completed, '');
  assert.equal(next.checklist[0].done, false);
  assert.equal(original.checklist[0].done, true);
  for (const key of ['title', 'notes', 'tags', 'repeat', 'evening', 'time', 'projectId']) {
    assert.deepEqual(original[key], next[key]);
  }
  assert.deepEqual(validate(closed), closed);
  next.title = 'Edited next task';
  const reopened = toggle(validate(closed), 'a', date);
  const reclosed = toggle(reopened, 'a', tomorrow);
  assert.equal(reclosed.tasks.length, 3);
  assert.equal(reclosed.tasks[1].title, 'Edited next task');
});

test('repeats skip missed intervals and preserve the original calendar anchor', () => {
  const next = (repeat, when, completed) =>
    toggle(fixture({ id: 'a', repeat, when }), 'a', completed).tasks[1].when;
  assert.equal(next('weekdays', date, date), '2028-03-06');
  assert.equal(next('weekdays', date, tomorrow), '2028-03-06');
  assert.equal(next('weekdays', date, '2028-03-05'), '2028-03-06');
  assert.equal(next('weekdays', date, '2028-03-06'), '2028-03-07');
  assert.equal(next('weekly', date, yesterday), '2028-03-10');
  assert.equal(next('weekly', date, '2028-03-14'), '2028-03-17');
  assert.equal(next('weekly', date, '2028-03-17'), '2028-03-24');
  assert.equal(next('daily', tomorrow, date), '2028-03-05');
  assert.equal(next('monthly', '2020-12-31', '2029-02-17'), '2029-02-28');
  assert.equal(next('monthly', '2020-12-31', '2029-02-28'), '2029-03-31');
  const jan = fixture({ id: 'a', repeat: 'monthly', when: '2028-01-31' });
  const feb = validate(toggle(jan, 'a', '2028-01-31'));
  assert.equal(feb.tasks[1].when, '2028-02-29');
  const march = toggle(feb, feb.tasks[1].id, '2028-02-29');
  assert.equal(march.tasks[2].when, '2028-03-31');
});

test('backup validation rebuilds independent, whitelisted records', () => {
  const input = fixture({
    id: 'a',
    projectId: 'work',
    tags: ['one'],
    checklist: [{ text: 'done', done: true }],
  });
  input.tasks[0].unknown = 'ignored';
  input.tasks[0].checklist[0].extra = 1;
  input.projects[0].extra = 2;
  input.extra = 'ignored';
  const clean = validate(input);
  assert.equal('unknown' in clean.tasks[0], false);
  assert.equal('extra' in clean.tasks[0].checklist[0], false);
  assert.equal('extra' in clean.projects[0], false);
  assert.equal('extra' in clean, false);
  clean.tasks[0].tags.push('two');
  clean.tasks[0].checklist[0].done = false;
  clean.projects[0].name = 'New';
  clean.settings.theme = 'dark';
  assert.deepEqual(input.tasks[0].tags, ['one']);
  assert.equal(input.tasks[0].checklist[0].done, true);
  assert.equal(input.projects[0].name, 'Work');
  assert.equal(input.settings.theme, 'system');
});

test('invalid backups fail before import', () => {
  const state = fixture({ id: 'a' });
  const [item] = state.tasks;
  const [project] = state.projects;
  for (const bad of [
    { version: 2 },
    { projects: null },
    { tasks: false },
    { tasks: [item, item] },
    { projects: [project, project] },
    { projects: [{ ...project, color: 'var(--bad)' }] },
    { projects: [{ ...project, name: '  ' }] },
    { settings: { constructor: true } },
    { settings: { theme: {} } },
    { settings: JSON.parse('{"__proto__":true}') },
  ])
    assert.throws(() => validate({ ...state, ...bad }), TypeError);
  for (const bad of [
    { id: '' },
    { id: 'work' },
    { id: 'a" b' },
    { id: undefined },
    { projectId: 'missing' },
    { title: '   ' },
    { title: 'x'.repeat(501) },
    { time: '24:00' },
    { time: '7:30' },
    { when: '2026-02-29' },
    { deadline: '2026-01-32' },
    { completed: true },
    { deleted: 1 },
    { repeat: 'daily' },
    { repeat: 'fortnight', when: date },
    { nextId: 'a' },
    { monthDay: 32 },
    { tags: [123] },
    { checklist: [{ text: 'Task', done: 'true' }] },
    { checklist: [null] },
  ])
    assert.throws(() => validate({ ...state, tasks: [{ ...item, ...bad }] }), TypeError);
});
