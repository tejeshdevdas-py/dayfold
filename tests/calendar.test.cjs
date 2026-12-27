'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const calendar = require('../calendar.js');
const model = require('../model.js');

const now = Date.parse('2025-03-08T14:00:00.123Z');
const task = (fields = {}) =>
  model.task({
    id: 'walk',
    title: 'Walk the dog',
    notes: 'Private notes',
    when: '2025-03-09',
    time: '03:30',
    reminder: 15,
    timeZone: 'America/New_York',
    ...fields,
  });
const planner = (...tasks) => ({ version: 1, tasks, projects: [], settings: {} });
const unfold = (ics) => ics.replace(/\r\n /g, '').split('\r\n');

test('calendar schedule exports timed and all-day tasks, skipping private details and samples', () => {
  const contents = calendar.schedule(
    planner(
      task({ estimate: 75 }),
      task({ id: 'day', time: '', timeZone: '', reminder: null, title: 'All day' }),
      task({ id: 'sample', sample: true, title: 'Fake' }),
      task({ id: 'complete', completed: '2025-03-08', title: 'Done' }),
    ),
    now,
  );
  const entries = unfold(contents);
  assert.ok(entries.includes('DTSTART:20250309T073000Z'));
  assert.ok(entries.includes('DTEND:20250309T084500Z'));
  assert.ok(entries.includes('DTSTART;VALUE=DATE:20250309'));
  assert.equal(entries.filter((x) => x === 'BEGIN:VALARM').length, 1);
  assert.doesNotMatch(contents, /Fake|Done|Private notes/);
});

test('calendar exports the UTC task start and a relative alert across the spring clock change', () => {
  const state = planner(task({ reminder: 120 }));
  const display = Date.parse('2025-03-09T05:30:00Z');
  const data = calendar.ics(state, display);
  assert.equal(calendar.count(state, display), 1);
  assert.match(data, /^BEGIN:VCALENDAR\r\nVERSION:2.0\r\n/);
  assert.ok(data.endsWith('END:VCALENDAR\r\n'));
  const lines = unfold(data);
  for (const field of [
    'DTSTAMP:20250309T053000Z',
    'DTSTART:20250309T073000Z',
    'SUMMARY:Walk the dog',
    'ACTION:DISPLAY',
    'TRIGGER:-PT2H',
    'DESCRIPTION:Walk the dog',
  ]) {
    assert.ok(lines.includes(field), field);
  }
  assert.ok(!data.includes('Private notes'));
  assert.equal(calendar.ics(state, display + 1), '');
  assert.equal(calendar.count(state, display + 1), 0);
});

test('omits inactive reminders, sample tasks, and alerts already in the past', () => {
  const state = planner(
    task({ id: 'earlier', when: '2025-03-08' }),
    task({ id: 'deleted', deleted: '2025-03-08' }),
    task({ id: 'sample', sample: true }),
    task({ id: 'done', completed: '2025-03-08' }),
    task({ id: 'disabled', reminder: null }),
    task({ id: 'someday', when: 'someday' }),
    task({ id: 'untimed', time: '' }),
  );
  assert.equal(calendar.ics(state, now), '');
  assert.equal(calendar.count(state, now), 0);
  state.tasks.push(task(), task({ id: 'later', time: '05:40' }));
  assert.equal(calendar.count(state, now), 2);
  assert.deepEqual(
    unfold(calendar.ics(state, now)).filter((line) => line.startsWith('UID:')),
    ['UID:walk@dayfold.local', 'UID:later@dayfold.local'],
  );
});

test('UIDs survive edits and each exported occurrence carries only its own display alarm', () => {
  for (const [reminder, duration] of [
    [0, 'PT0S'],
    [5, '-PT5M'],
    [10, '-PT10M'],
    [15, '-PT15M'],
    [30, '-PT30M'],
    [60, '-PT1H'],
    [120, '-PT2H'],
    [1440, '-P1D'],
  ]) {
    const data = calendar.ics(
      planner(task({ title: 'Walk ' + reminder, when: '2025-03-11', repeat: 'daily', reminder })),
      now,
    );
    const lines = unfold(data);
    assert.deepEqual(
      lines.filter((line) => line.startsWith('UID:')),
      ['UID:walk@dayfold.local'],
    );
    assert.deepEqual(
      lines.filter((line) => line.startsWith('TRIGGER:')),
      ['TRIGGER:' + duration],
    );
    assert.equal(lines.filter((line) => line === 'BEGIN:VALARM').length, 1);
    assert.ok(!data.includes('RRULE'));
  }
});

test('user text cannot inject calendar properties, actions, event boundaries or extra alarms', () => {
  const title = 'A, B; C\\D\r\nEND:VEVENT\nBEGIN:VALARM\rACTION:EMAIL\u2028ATTENDEE:bad\0';
  const state = planner(task({ title }));
  const data = calendar.ics(state, now);
  const lines = unfold(data);
  assert.equal(lines.filter((line) => line === 'END:VEVENT').length, 1);
  assert.equal(lines.filter((line) => line === 'BEGIN:VALARM').length, 1);
  assert.deepEqual(
    lines.filter((line) => line.startsWith('ACTION:')),
    ['ACTION:DISPLAY'],
  );
  const safe = 'A\\, B\\; C\\\\D\\nEND:VEVENT\\nBEGIN:VALARM\\nACTION:EMAIL\\nATTENDEE:bad';
  assert.ok(lines.includes('SUMMARY:' + safe));
  assert.ok(lines.includes('DESCRIPTION:' + safe));
  assert.ok(!/[\r\n\0\u2028\u2029]/.test(data.replace(/\r\n/g, '')));
  const malicious = { ...task(), id: 'x\r\nBEGIN:VALARM' };
  assert.equal(calendar.ics(planner(malicious), now), '');
});

test('every line fits 75 UTF-8 bytes and full Unicode content survives unfolding', () => {
  const title = '東京 🌄 Café '.repeat(39).trim();
  const id = 'a'.repeat(128);
  const data = calendar.ics(planner(task({ id, title })), now);
  assert.ok(data.includes('\r\n '));
  for (const line of data.split('\r\n')) {
    assert.ok(Buffer.byteLength(line) <= 75);
    assert.equal(Buffer.from(line).toString('utf8'), line);
  }
  const lines = unfold(data);
  assert.ok(lines.includes('SUMMARY:' + title));
  assert.ok(lines.includes('DESCRIPTION:' + title));
  assert.ok(lines.includes('UID:' + id + '@dayfold.local'));
});
