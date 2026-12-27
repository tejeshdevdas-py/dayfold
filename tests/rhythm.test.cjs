'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const R = require('../rhythm.js');

test('weeks start Monday and monthly reports cover leap days and year boundaries', () => {
  const days = R.period('2027-01-03', false);
  assert.equal(days[0], '2026-12-28');
  assert.equal(days[6], '2027-01-03');
  assert.equal(R.period('2024-02-11', true).length, 29);
  assert.equal(R.period('2100-02-11', true).length, 28);
  assert.equal(R.shift('2027-01-31', -1, true), '2026-12-01');
  assert.equal(R.shift('2027-01-31', 1, true), '2027-02-01');
});

test('one entry per day, grace through today, historical best and reset after missed days', () => {
  const history = [
    '2026-12-19',
    '2026-12-18',
    '2026-12-18',
    '2026-12-20',
    '2026-12-23',
    '2026-12-24',
    '2031-02-14',
  ];
  assert.deepEqual(R.streak(history, '2026-12-25'), { current: 2, best: 3 });
  assert.deepEqual(R.streak(history, '2026-12-26'), { current: 0, best: 3 });
  assert.deepEqual(R.streak([], '2026-12-26'), { current: 0, best: 0 });
  assert.deepEqual(R.streak(['2024-02-28', '2024-02-29', '2024-03-01'], '2024-03-01'), {
    current: 3,
    best: 3,
  });
});

test('malformed optional records are ignored and milestone progress is derived', () => {
  const invalid = [
    null,
    'bad',
    { id: '<invalid>', title: 'Title', days: [] },
    { id: 'empty', title: ' ', days: [] },
  ];
  const clean = R.records('habit', [
    ...invalid,
    { id: 'h', title: 'Read', days: ['2026-01-01', 'no', '2026-01-01'] },
  ]);
  assert.deepEqual(clean, [{ id: 'h', title: 'Read', days: ['2026-01-01'] }]);
  const goal = { id: 'g', title: 'Trip', steps: [{ text: 'Book hotel', done: true }], done: false };
  const goals = R.records('goal', [...invalid, goal, { ...goal, id: 'g2', steps: [null] }]);
  assert.equal(goals.length, 1);
  assert.equal(goals[0].done, true);
  assert.equal(R.records('focuslog', [{ id: 'a', taskId: '', date: '2026-01-01', seconds: -1 }]).length, 0);
});

test('focus time uses wall-clock seconds and stops at the session limit', () => {
  const timer = { started: 1000, mode: 'work', saved: 14, minutes: 1 };
  assert.equal(R.elapsed(timer, 500), 14);
  assert.equal(R.elapsed(timer, 12100), 25);
  assert.equal(R.elapsed(timer, 10000000), 60);
  assert.equal(R.elapsed({ ...timer, started: 0 }, 10000000), 14);
  assert.equal(R.elapsed({ ...timer, mode: 'short' }, 10000000), 300);
  assert.equal(R.elapsed({ ...timer, mode: 'long' }, 10000000), 900);
  assert.equal(R.elapsed({ ...timer, mode: 'watch' }, 200000000), 86400);
  assert.equal(R.digital(3661), '01:01:01');
  assert.equal(R.duration(3600), '1h');
});

test('credit only work, split local midnight, and deduplicate replays of a saved interval', () => {
  const task = M.task({ id: 'alpha', title: 'Draft a plan', spent: 7, sample: true });
  const state = { version: 1, tasks: [task], settings: { theme: 'dark' }, projects: [] };
  const timer = {
    started: new Date(2026, 11, 31, 23, 59, 50).getTime(),
    taskId: 'alpha',
    mode: 'work',
    token: 'session',
  };
  const result = M.validate(R.logTime(state, timer, 25));
  assert.equal(state.tasks[0].spent, 7);
  assert.equal(result.tasks[0].spent, 32);
  assert.equal(result.tasks[0].sample, false);
  assert.equal(result.settings.theme, 'dark');
  const first = JSON.parse(result.settings.focuslog_session_0),
    second = JSON.parse(result.settings.focuslog_session_1);
  assert.deepEqual(
    [first.date, first.seconds, second.date, second.seconds],
    ['2026-12-31', 10, '2027-01-01', 15],
  );
  assert.equal(R.logTime(result, timer, 25), result);
  assert.equal(R.logTime(state, { ...timer, mode: 'short' }, 90), state);
  const resumed = R.logTime(result, { ...timer, token: 'resumed', mode: 'watch' }, 5);
  assert.equal(resumed.tasks[0].spent, 37);
});

test('reports count non-trashed completions, check-ins and elapsed work in the chosen period only', () => {
  const date = '2026-12-19';
  const tasks = [
    { completed: date },
    { completed: date, deleted: '2026-12-20' },
    { completed: '2026-12-01' },
    { completed: '' },
  ];
  const data = R.aggregate(
    tasks,
    [{ days: [date, '2026-12-18'] }, { days: [date] }],
    [
      { date, seconds: 61 },
      { date, seconds: 11 },
    ],
  );
  assert.deepEqual(R.totals(data, R.period(date, false)), { tasks: 1, habits: 3, seconds: 72 });
  assert.deepEqual(R.totals(data, R.period(date, true)), { tasks: 2, habits: 3, seconds: 72 });
  assert.deepEqual(R.totals(data, ['2026-12-22']), { tasks: 0, habits: 0, seconds: 0 });
});
