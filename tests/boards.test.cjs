'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../model.js');
const boards = require('../boards.js');
const day = '2028-02-29';
const task = (fields) => model.task({ id: 'a', title: 'Check draft', when: day, ...fields });

test('calendar periods use complete Monday-first weeks and real local dates', () => {
  const { visibleDates, step } = boards;
  assert.deepEqual(visibleDates(day, 'day'), [day]);
  assert.deepEqual(visibleDates('2024-12-31', 'week'), [
    '2024-12-30',
    '2024-12-31',
    '2025-01-01',
    '2025-01-02',
    '2025-01-03',
    '2025-01-04',
    '2025-01-05',
  ]);
  const month = visibleDates(day, 'month');
  assert.equal(month[0], '2028-01-31');
  assert.equal(month.at(-1), '2028-03-05');
  assert.equal(month.filter((d) => d.startsWith('2028-02')).length, 29);
  assert.equal(visibleDates('2021-02-03', 'month').length, 28);
  assert.equal(visibleDates('2023-10-12', 'month').length, 42);
  assert.equal(step('2028-01-31', 'month', 1), day);
  assert.equal(step('2028-03-31', 'month', -1), day);
  assert.equal(step('2025-03-09', 'week', 1), '2025-03-16');
  assert.equal(step('9999-12-31', 'day', 1), '');
  assert.equal(step('0001-01-01', 'month', -1), '');
});

test('overlapping blocks get separate lanes and back-to-back tasks reuse space', () => {
  const tasks = [
    task({ id: 'c', time: '10:00', estimate: 30 }),
    task({ id: 'b', time: '09:45', estimate: 15 }),
    task({ id: 'a', time: '09:00', estimate: 60 }),
    task({ id: 'd', time: '14:30' }),
    task({ id: 'all-day' }),
  ];
  const blocks = boards.layout(day, tasks);
  assert.deepEqual(
    blocks.map((b) => b.task.id),
    ['a', 'b', 'c', 'd'],
  );
  assert.deepEqual(
    blocks.map((b) => b.columns),
    [2, 2, 2, 1],
  );
  assert.deepEqual(
    blocks.map((b) => b.column),
    [0, 1, 0, 0],
  );
  assert.equal(blocks[1].end - blocks[1].start, 15);
  assert.equal(blocks.at(-1).end - blocks.at(-1).start, 30);
  assert.equal(tasks[0].id, 'c');
});

test('midnight overflow is clipped on both days without creating another task', () => {
  const late = task({ time: '23:30', estimate: 90 });
  const [before] = boards.layout(day, [late]);
  const [after] = boards.layout('2028-03-01', [], [late]);
  assert.equal(before.top, 1410);
  assert.equal(before.bottom, 1440);
  assert.equal(after.top, 0);
  assert.equal(after.bottom, 60);
  assert.equal(before.task, after.task);
  assert.equal(boards.layout('2028-03-01', [], [task({ time: '23:30', estimate: 30 })]).length, 0);
});

test('scheduling retains reminder settings, updates the estimate and resets moved repeat anchors', () => {
  const original = task({
    time: '13:00',
    reminder: 0,
    timeZone: 'Asia/Kolkata',
    repeat: 'monthly',
    monthDay: 31,
  });
  const same = boards.schedule(original, day, '14:00', 60);
  assert.equal(same.monthDay, 31);
  const next = boards.schedule(original, '2028-03-01', '18:30', 75);
  assert.equal(next.monthDay, 0);
  assert.equal(next.estimate, 75);
  assert.equal(next.reminder, 0);
  assert.equal(next.timeZone, 'Asia/Kolkata');
  assert.equal(next.evening, true);
  assert.equal(original.estimate, 0);
  assert.throws(() => boards.schedule(original, day, '08:00', 1441));
  assert.throws(() => boards.schedule(original, day, '08:00', 1.5));
  assert.throws(() => boards.schedule(original, 'anytime', '08:00', 60));
});

test('matrix classification uses urgency and importance independently', () => {
  const auto = (when, priority, deadline = '') => boards.quadrant(task({ when, deadline }), day, priority);
  assert.equal(auto(day, 'high'), 'do');
  assert.equal(auto('2028-02-28', 'low'), 'delegate');
  assert.equal(auto('2028-03-01', 'normal'), 'plan');
  assert.equal(auto('someday', 'low'), 'defer');
  assert.equal(auto('inbox', 'high', day), 'do');
  assert.equal(auto('2028-03-06', 'low', '2028-02-20'), 'delegate');
});

// Exercise the same commands used by the keyboard and pointer controls.
function controller(tasks, view = 'board') {
  const root = {
    addEventListener() {},
    querySelector() {
      return null;
    },
  };
  let state = model.validate({ version: 1, tasks, settings: {}, projects: [] });
  const api = {
    main: root,
    modal: root,
    date: () => day,
    state: () => state,
    view: () => view,
    blocked: (t) =>
      t.depends.some((id) => state.tasks.some((other) => other.id === id && !other.completed)),
    report: (error) => {
      throw error;
    },
    update: async (fn) => {
      state = model.validate(fn(state));
      return true;
    },
  };
  const board = boards.create(api);
  return {
    state: api.state,
    command: (action, value, data = {}) =>
      board.action({ dataset: { action: 'bd-' + action, value, id: 'a', ...data } }),
  };
}

test('Kanban moves finish recurring work exactly once and reopen in the requested stage', async () => {
  const { command, state } = controller([task({ repeat: 'daily' })]);
  await command('place', 'doing');
  assert.equal(state().tasks[0].stage, 'doing');
  await command('place', 'done');
  assert.equal(state().tasks[0].completed, day);
  assert.equal(state().tasks[1].when, '2028-03-01');
  await command('place', 'waiting');
  assert.equal(state().tasks[0].completed, '');
  assert.equal(state().tasks[0].stage, 'waiting');
  await command('place', 'done');
  assert.equal(state().tasks.length, 2);
});

test('blocked tasks cannot be completed by moving to Done', async () => {
  const { command, state } = controller([task({ depends: ['b'] }), task({ id: 'b' })]);
  await assert.rejects(command('place', 'done'), /dependencies/);
  assert.equal(state().tasks[0].completed, '');
});

test('Kanban column order is validated and persisted independently of task order', async () => {
  const { command, state } = controller([task()]);
  await command('place-column', 'waiting', { column: 'todo' });
  assert.equal(state().settings.boardOrder, 'doing,waiting,todo,done');
  assert.equal(state().tasks[0].stage, 'todo');
  for (const order of [false, '', 'todo,todo,done,doing', 'todo,doing,waiting,unknown']) {
    assert.deepEqual(boards.boardOrder(order), ['todo', 'doing', 'waiting', 'done']);
  }
});

test('manual matrix placement can return to automatic without changing a task’s stage or schedule', async () => {
  const { command, state } = controller([task({ stage: 'doing', priority: 'high' })], 'matrix');
  await command('place', 'delegate');
  assert.equal(state().tasks[0].quadrant, 'delegate');
  await command('place', '');
  const edited = state().tasks[0];
  assert.equal(edited.quadrant, '');
  assert.equal(edited.when, day);
  assert.equal(edited.stage, 'doing');
  assert.equal(edited.priority, 'high');
});
