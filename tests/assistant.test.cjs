'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const A = require('../assistant.js');
require('../reminders.js');

const today = '2026-12-27';
const tomorrow = '2026-12-28';
const yesterday = '2026-12-26';
const t = (id, fields = {}) => M.task({ id, title: id, ...fields });
const parse = (s) => A.parse(s, today);

test('capture strips dates and times, keeping the title useful', () => {
  assert.deepEqual(parse('Call John tomorrow at 5pm'), {
    title: 'Call John',
    when: tomorrow,
    time: '17:00',
  });
  assert.deepEqual(parse('Reply today at 12am'), { title: 'Reply', when: today, time: '00:00' });
  assert.deepEqual(parse('Check in Friday at noon'), {
    title: 'Check in',
    when: '2027-01-01',
    time: '12:00',
  });
  assert.deepEqual(parse('Visit Alex on Tuesday 19:45'), {
    title: 'Visit Alex',
    when: '2026-12-29',
    time: '19:45',
    evening: true,
  });
  assert.deepEqual(parse('Read tonight #Focus'), {
    title: 'Read',
    when: today,
    evening: true,
    tags: ['Focus'],
  });
  assert.deepEqual(parse('Get milk in 3 days'), { title: 'Get milk', when: '2026-12-30' });
  assert.deepEqual(parse('Start next Sunday'), { title: 'Start', when: '2027-01-03' });
});

test('named dates, deadlines, Unicode tags, priority and estimates combine', () => {
  assert.deepEqual(parse('Review on December 29th by 3 Jan #España #QA-team !high ~45m'), {
    title: 'Review',
    when: '2026-12-29',
    deadline: '2027-01-03',
    tags: ['España', 'QA-team'],
    priority: 'high',
    estimate: 45,
  });
  assert.deepEqual(parse('Plan launch due March 14, 2027 for 1h 30m'), {
    title: 'Plan launch',
    deadline: '2027-03-14',
    estimate: 90,
  });
  assert.deepEqual(parse('Draft 2027-02-01 by 2027-02-14 !p3 #work #work'), {
    title: 'Draft',
    when: '2027-02-01',
    deadline: '2027-02-14',
    priority: 'low',
    tags: ['work'],
  });
  assert.deepEqual(parse('Prepare demo every Monday at 9am'), {
    title: 'Prepare demo',
    when: tomorrow,
    time: '09:00',
    repeat: 'weekly',
  });
  assert.deepEqual(parse('Practice every weekday'), {
    title: 'Practice',
    when: tomorrow,
    repeat: 'weekdays',
  });
});

test('ambiguous and malformed captures keep their original text', () => {
  for (const name of [
    'Read C# 12',
    'Call 5551234',
    'February 31',
    'Launch on 2027-02-29',
    'Write the weekly report',
    'Read https://example.test/today',
    'Email monday@example.test',
    'Send at 13pm',
    'Send 24:10',
    'Keep for 25 hours',
    '#tag',
    'tomorrow',
    'Review next quarter',
  ]) {
    assert.deepEqual(parse(name), { title: name }, name);
  }
  assert.deepEqual(parse('Plan 2028-02-29'), { title: 'Plan', when: '2028-02-29' });
  assert.deepEqual(parse('Pay due by Friday'), { title: 'Pay', deadline: '2027-01-01' });
  assert.deepEqual(parse('Contact Chris tomorrow or Friday'), {
    title: 'Contact Chris or Friday',
    when: tomorrow,
  });
});

test('priority explains current urgency without overriding a manual level', () => {
  assert.equal(A.priority(t('a', { deadline: today }), today), 'high');
  assert.equal(A.priority(t('b', { when: yesterday }), today), 'high');
  assert.equal(A.priority(t('c', { when: 'someday' }), today), 'low');
  assert.equal(A.priority(t('d', { tags: ['urgent'] }), today), 'high');
  assert.equal(A.priority(t('e', { deadline: today, priority: 'low' }), today), 'low');
  assert.equal(A.priority(t('f'), today), 'normal');
});

test('a week plan preserves fixed dates, avoids blocked work and respects the daily limit', () => {
  const tasks = [
    t('fixed', { when: today, estimate: 45 }),
    t('future', { when: tomorrow, estimate: 30 }),
    t('move', { when: yesterday, estimate: 40, spent: 15 * 60 }),
    t('due', { deadline: today, estimate: 20 }),
    t('blocked', { depends: ['fixed'] }),
    t('waiting', { stage: 'waiting' }),
    t('later', { when: 'someday' }),
    t('done', { completed: today }),
    t('gone', { deleted: today }),
  ];
  const plan = A.schedule(tasks, today, 60, 0);
  assert.deepEqual(
    plan.proposals.map((p) => [p.task.id, p.day, p.duration]),
    [['move', tomorrow, 25]],
  );
  assert.deepEqual(
    plan.unplaced.map((t) => t.id),
    ['due'],
  );
  assert.equal(plan.days.length, 7);
  assert.deepEqual(
    plan.days.map((d) => d.load + d.proposed),
    [45, 55, 0, 0, 0, 0, 0],
  );
  assert.deepEqual(new Set(plan.priorities.map((p) => p.task.id)), new Set(['move', 'due', 'fixed']));
});

test('rescheduling preserves deadlines, repeats, time zones and checklist items', () => {
  const item = t('late', {
    when: '2026-11-30',
    deadline: yesterday,
    repeat: 'monthly',
    time: '12:00',
    reminder: 15,
    timeZone: 'UTC',
    checklist: [{ text: 'Verify', done: true }],
  });
  const state = { version: 1, tasks: [item], projects: [], settings: {} };
  const { proposals } = A.schedule(state.tasks, today, 120, 0);
  const updated = M.validate(A.applySchedule(state, proposals));
  assert.deepEqual(updated.tasks[0], { ...item, when: today, monthDay: 30 });
  assert.equal(item.when, '2026-11-30');
  assert.throws(() => A.applySchedule({ ...state, tasks: [{ ...item, completed: today }] }, proposals));
  assert.throws(() => A.applySchedule({ ...state, tasks: [] }, proposals));
});

test('fixed meetings, elapsed reminders and weekend restrictions are respected', () => {
  const tasks = [
    t('morning', { when: yesterday, time: '10:00', timeZone: 'UTC', reminder: 30 }),
    t('meeting', { when: tomorrow, time: '10:15', timeZone: 'UTC', reminder: 0 }),
    t('weekdays', { when: yesterday, repeat: 'weekdays' }),
  ];
  const { proposals } = A.schedule(tasks, today, 240, Date.parse(today + 'T09:45:00Z'));
  assert.equal(proposals.find((p) => p.task.id === 'morning').day, '2026-12-29');
  assert.equal(proposals.find((p) => p.task.id === 'weekdays').day, tomorrow);
});

test('weekly review counts two distinct weeks and excludes deleted items', () => {
  const facts = A.review(
    [
      t('today', { completed: today }),
      t('first', { completed: '2026-12-21' }),
      t('prior', { completed: '2026-12-20' }),
      t('old', { completed: '2026-12-13' }),
      t('removed', { completed: today, deleted: today }),
      t('open', { deadline: tomorrow }),
      t('late', { when: yesterday, deadline: yesterday }),
    ],
    today,
  );
  assert.deepEqual(facts, { completed: 2, previous: 1, overdue: 1, dueSoon: 1, inbox: 1, open: 2 });
  assert.match(A.reflection(facts), /overdue/);
});

test('duplicate detection is case and punctuation insensitive and skips recurring successors', () => {
  const groups = A.duplicates([
    t('first', { title: 'Buy   Coffee!', nextId: 'next' }),
    t('second', { title: 'buy coffee' }),
    t('next', { title: 'BUY COFFEE' }),
    t('old', { title: 'buy coffee', completed: today }),
    t('deleted', { title: 'buy coffee', deleted: today }),
    t('other', { title: 'Buy tea' }),
  ]);
  assert.deepEqual(
    groups.map((group) => group.map((t) => t.id)),
    [['first', 'second']],
  );
});

test('offline breakdown uses note bullets and avoids duplicating existing steps', () => {
  const item = t('task', {
    notes: 'Notes\n- Outline\n2. Edit\n- Publish',
    checklist: [{ text: 'outline', done: true }],
  });
  assert.deepEqual(A.checklist(item), ['Edit', 'Publish']);
  assert.deepEqual(A.checklist(t('steps', { title: 'Draft and then Send' })), ['Draft', 'Send']);
  assert.ok(A.checklist(t('call', { title: 'Call John' }))[0].includes('John'));
  assert.ok(A.checklist(t('write', { title: 'Write the proposal' })).length >= 3);
});

test('an optional installed model sees only the selected title or review counts', async (context) => {
  const previous = globalThis.LanguageModel;
  context.after(() => {
    if (previous) globalThis.LanguageModel = previous;
    else delete globalThis.LanguageModel;
  });
  let destroyed = 0,
    created = 0,
    payload;
  let value = ['Identify the issue', 'Map the options', 'Compare outcomes'];
  globalThis.LanguageModel = {
    availability: async () => 'downloadable',
    create: async () => {
      created++;
      return {
        async prompt(input, opts) {
          payload = JSON.parse(input);
          assert.ok(opts.responseConstraint);
          return JSON.stringify(value);
        },
        destroy() {
          destroyed++;
        },
      };
    },
  };
  const signal = new AbortController().signal;
  const item = t('test', { notes: 'Private', title: 'Review estimates' });
  assert.equal(await A.assist('steps', item, signal), null);
  assert.equal(created, 0);
  globalThis.LanguageModel.availability = async () => 'available';
  assert.deepEqual(await A.assist('steps', item, signal), value);
  assert.deepEqual(payload, { task: 'Review estimates' });
  value = 'Leave some room for the first overdue task.';
  const facts = A.review([item], today);
  assert.equal(await A.assist('review', { ...facts, title: 'Private' }, signal), value);
  assert.deepEqual(payload, facts);
  value = ['<script>', 'Help', 'Go'];
  assert.equal(await A.assist('steps', item, signal), null);
  assert.equal(created, 3);
  assert.equal(destroyed, 3);
});
