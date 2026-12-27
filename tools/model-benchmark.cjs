'use strict';

// node tools/model-benchmark.cjs [path/to/previous/model.js]
// Pass a trusted earlier revision to compare timings and check exact results.
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const current = require('../model.js');
const baseline = process.argv[2] ? require(resolve(process.argv[2])) : null;

const views = [
  'inbox',
  'today',
  'upcoming',
  'anytime',
  'someday',
  'logbook',
  'trash',
  'all',
  'project:p0',
  'tag:focus',
];
const sizes = [500, 1000, 2000, 4000, 8000];
const count = 100;

function fixture(seed) {
  let value = seed;
  const random = () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
  const pick = (array) => array[Math.floor(random() * array.length)];
  const dates = Array.from({ length: 121 }, (_, i) =>
    new Date(Date.UTC(2024, 0, seed + i - 60)).toISOString().slice(0, 10),
  );
  const projects = Array.from({ length: 1 + (seed % 29) }, (_, i) => ({
    id: 'p' + i,
    name: 'Project ' + i,
    color: '#3344ff',
    sample: false,
  }));
  const scheduledShare = random(),
    completedShare = random() / 2;
  const tasks = Array.from({ length: sizes[seed % sizes.length] }, (_, i) => {
    const scheduled = random() < scheduledShare;
    const when = scheduled ? pick(dates) : pick(['inbox', 'anytime', 'someday']);
    return {
      id: 'task-' + seed + '-' + i,
      title: ' Task ' + i + ' ',
      notes: random() < 0.3 ? 'Some notes' : '',
      projectId: when === 'inbox' || random() < 0.25 ? '' : pick(projects).id,
      tags: pick([[], ['focus'], ['home'], ['focus', ' errands ', 'focus']]),
      checklist: Array.from({ length: Math.floor(random() ** 3 * 6) }, (_, n) => ({
        text: 'Item ' + n,
        done: random() < 0.5,
      })),
      when,
      evening: random() < 0.25,
      time: pick(['', '', '14:30']),
      deadline: random() < 0.4 ? pick(dates) : '',
      repeat: scheduled ? pick(['none', 'daily', 'weekdays', 'weekly', 'monthly']) : 'none',
      completed: random() < completedShare ? pick(dates) : '',
      deleted: random() < 0.05 ? pick(dates) : '',
      sample: false,
      nextId: '',
      monthDay: 0,
    };
  });
  return { input: { version: 1, projects, tasks, settings: {} }, date: dates[60] };
}

function run(model, { input, date }) {
  const start = performance.now();
  const state = model.validate(input);
  const mid = performance.now();
  const lists = views.map((view) => model.list(state, view, date));
  const end = performance.now();
  return { state, lists, validation: mid - start, filtering: end - mid };
}

const samples = { current: [], baseline: [] };
let total = 0;
// Warm up each model over all five sizes, then alternate measurement order.
for (let seed = 0; seed < count + sizes.length; seed++) {
  const data = fixture(seed);
  const first = baseline && seed % 2 === 0;
  let prior;
  if (first) prior = run(baseline, data);
  const result = run(current, data);
  if (baseline && !first) prior = run(baseline, data);
  if (prior) {
    assert.deepEqual(result.state, prior.state, 'Validation differs at seed ' + seed);
    for (const [i, view] of views.entries()) {
      const ids = (list) => list.map((t) => t.id);
      assert.deepEqual(ids(result.lists[i]), ids(prior.lists[i]), view + ' differs at seed ' + seed);
    }
  }
  if (seed < sizes.length) continue;
  total += data.input.tasks.length;
  samples.current.push([result.validation, result.filtering]);
  if (prior) samples.baseline.push([prior.validation, prior.filtering]);
}

console.log(process.version, count, 'planners,', total, 'tasks,', views.length, 'lists per planner');
const sum = (rows, index) => rows.reduce((ms, pair) => ms + pair[index], 0);
for (const [i, label] of ['Validation', 'Smart lists'].entries()) {
  const ms = sum(samples.current, i);
  const before = sum(samples.baseline, i);
  const comparison = baseline
    ? ' vs ' + before.toFixed(1) + ' ms baseline (' + (before / ms).toFixed(2) + 'x)'
    : '';
  console.log(label + ' took ' + ms.toFixed(1) + ' ms' + comparison);
}
if (baseline) console.log('All validated planners and ordered list memberships matched.');
