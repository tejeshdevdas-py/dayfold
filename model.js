// Dayfold's data model. It has no dependency on the document or local storage.
(() => {
  'use strict';

  const DAY = 86_400_000;
  const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const datePattern = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
  const repeats = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
  const reminderMinutes = Object.freeze([0, 5, 10, 15, 30, 60, 120, 1440]);
  const knownZones = new Set();
  const fileLimit = 512 * 1024,
    plannerFileLimit = 3 * fileLimit;
  const stages = ['todo', 'doing', 'waiting'],
    priorities = ['auto', 'low', 'normal', 'high'];
  const quadrants = ['', 'do', 'plan', 'delegate', 'defer'];
  const buckets = ['inbox', 'anytime', 'someday'];
  const pad = (n) => String(n).padStart(2, '0');

  function today() {
    const now = new Date();
    return [
      String(now.getFullYear()).padStart(4, '0'),
      pad(now.getMonth() + 1),
      pad(now.getDate()),
    ].join('-');
  }

  // Only today() reads the local clock. Calendar arithmetic uses UTC midnight
  // so a date stays a date even when a daylight-saving transition intervenes.
  function isDate(value) {
    // Validate without constructing Date objects for every task in each view.
    if (typeof value !== 'string' || value.length !== 10 || !datePattern.test(value)) return false;
    const day = Number(value.slice(8));
    if (day <= 28) return true;
    const month = Number(value.slice(5, 7));
    if (month !== 2 || day !== 29) return day <= monthLengths[month - 1];
    const year = Number(value.slice(0, 4));
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  }

  function addDays(date, count) {
    if (!isDate(date) || !Number.isSafeInteger(count))
      throw new RangeError('Expected a date and a whole number of days.');
    const result = Date.parse(date) + count * DAY;
    if (result < Date.parse('0001-01-01') || result > Date.parse('9999-12-31')) {
      throw new RangeError('Date outside the supported range.');
    }
    return new Date(result).toISOString().slice(0, 10);
  }

  function newId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    if (typeof require === 'function') return require('node:crypto').randomUUID();
    // getRandomValues is also available on local network HTTP origins.
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
  }

  function check(condition, name) {
    if (!condition) throw new TypeError('Invalid ' + name + '.');
  }

  function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function id(value) {
    check(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value), 'ID');
    return value;
  }

  function text(value, limit, field, required = false) {
    check(typeof value === 'string' && value.length <= limit && (!required || value.trim()), field);
    return value;
  }

  function flag(value, field) {
    check(typeof value === 'boolean', field);
    return value;
  }

  function cleanTags(tags) {
    if (!tags.length) return [];
    const labels = tags.map((tag) => text(tag, 80, 'tag', true).trim());
    return labels.length === 1 ? labels : [...new Set(labels)];
  }

  function isTimeZone(zone) {
    // Intl also accepts numeric offsets in newer browsers. Only use named
    // zones so repeating tasks follow the local clock across DST changes.
    if (typeof zone !== 'string' || !/^[A-Za-z][A-Za-z0-9._+/-]{0,127}$/.test(zone)) return false;
    if (knownZones.has(zone)) return true;
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      if (knownZones.size < 512) knownZones.add(zone);
      return true;
    } catch {
      return false;
    }
  }

  function attachment(file) {
    check(
      record(file) && Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= fileLimit,
      'attachment size',
    );
    const data = file.data;
    check(
      typeof data === 'string' &&
        data.length === 4 * Math.ceil(file.size / 3) &&
        /^[a-zA-Z0-9+/]*={0,2}$/.test(data) &&
        (data.length * 3) / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) === file.size,
      'attachment data',
    );
    return { name: text(file.name, 255, 'attachment name', true), size: file.size, data };
  }
  function cycleRule(rule, repeat) {
    if (rule === null) return null;
    check(record(rule), 'repeat rule');
    const { every = 1, days = [], after = false, until = '' } = rule;
    check(Number.isInteger(every) && every >= 1 && every <= 99, 'repeat interval');
    check(
      Array.isArray(days) &&
        days.length <= 7 &&
        days.every((d) => Number.isInteger(d) && d >= 0 && d < 7),
      'repeat days',
    );
    check(!days.length || repeat === 'weekly', 'weekly selection');
    check(typeof after === 'boolean' && !(after && days.length), 'repeat anchor');
    check(until === '' || isDate(until), 'repeat end date');
    return every === 1 && !days.length && !after && !until
      ? null
      : { every, days: [...new Set(days)].sort(), after, until };
  }
  // A new draft may have a blank title. Saved tasks must have an ID and title.
  function task(fields = {}) {
    check(record(fields), 'task');
    const {
      id: taskId = newId(),
      title = '',
      notes = '',
      projectId = '',
      tags = [],
      checklist = [],
      when = 'inbox',
      evening = false,
      time = '',
      reminder = null,
      timeZone = '',
      deadline = '',
      repeat = 'none',
      cycle = null,
      completed = '',
      deleted = '',
      sample = false,
      nextId = '',
      monthDay = 0,
      priority = 'auto',
      stage = 'todo',
      quadrant = '',
      estimate = 0,
      spent = 0,
      depends = [],
      files = [],
    } = fields;
    const scheduled = !buckets.includes(when);
    check(!scheduled || isDate(when), 'schedule');
    check(deadline === '' || isDate(deadline), 'deadline');
    check(completed === '' || isDate(completed), 'completion date');
    check(deleted === '' || isDate(deleted), 'deletion date');
    check(typeof time === 'string' && (time === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(time)), 'time');
    check(reminder === null || reminderMinutes.includes(reminder), 'reminder');
    const enabled = scheduled && time !== '' && reminder !== null;
    check((!enabled && timeZone === '') || isTimeZone(timeZone), 'reminder time zone');
    check(repeats.includes(repeat), 'repeat interval');
    check(Number.isInteger(monthDay) && monthDay >= 0 && monthDay <= 31, 'monthly repeat day');
    check(Array.isArray(tags) && tags.length <= 100, 'tags');
    check(Array.isArray(checklist) && checklist.length <= 1000, 'checklist');
    check(
      priorities.includes(priority) && stages.includes(stage) && quadrants.includes(quadrant),
      'task status',
    );
    check(Number.isSafeInteger(estimate) && estimate >= 0 && estimate <= 1440, 'estimated minutes');
    check(Number.isSafeInteger(spent) && spent >= 0, 'tracked time');
    check(Array.isArray(depends) && depends.length <= 100 && !depends.includes(taskId), 'prerequisite');
    check(Array.isArray(files) && files.length <= 12, 'attachments');

    return {
      id: id(taskId),
      title: text(title, 500, 'task title').trim(),
      notes: text(notes, 50000, 'notes'),
      projectId: projectId === '' ? '' : id(projectId),
      tags: cleanTags(tags),
      checklist: checklist.map((item) => {
        check(record(item), 'checklist item');
        return {
          text: text(item.text, 500, 'checklist text', true).trim(),
          done: flag(item.done, 'checklist status'),
        };
      }),
      when: when === 'inbox' && projectId ? 'anytime' : when,
      evening: flag(evening, 'evening status'),
      time,
      reminder: enabled ? reminder : null,
      timeZone: enabled ? timeZone : '',
      deadline,
      repeat: scheduled ? repeat : 'none',
      cycle: scheduled && repeat !== 'none' ? cycleRule(cycle, repeat) : null,
      completed,
      deleted,
      sample: flag(sample, 'sample status'),
      nextId: nextId === '' ? '' : id(nextId),
      monthDay: ['monthly', 'yearly'].includes(repeat) && scheduled ? monthDay : 0,
      priority,
      stage,
      quadrant,
      estimate,
      spent,
      depends: depends.length ? [...new Set(depends.map(id))] : [],
      files: files.map(attachment),
    };
  }

  // Topological traversal also handles long chains from imported planners.
  function checkLinks(tasks) {
    if (!tasks.some((t) => t.depends.length)) return;
    const dependents = new Map(),
      remaining = new Map(),
      ready = [];
    for (const t of tasks) {
      remaining.set(t.id, t.depends.length);
      if (!t.depends.length) ready.push(t.id);
      for (const source of t.depends) {
        if (!dependents.has(source)) dependents.set(source, []);
        dependents.get(source).push(t.id);
      }
    }
    for (const key of dependents.keys()) check(remaining.has(key), 'missing prerequisite');
    for (let i = 0; i < ready.length; i++) {
      for (const child of dependents.get(ready[i]) || []) {
        remaining.set(child, remaining.get(child) - 1);
        if (!remaining.get(child)) ready.push(child);
      }
    }
    if (ready.length !== tasks.length)
      throw new Error('These tasks would depend on each other. Remove a prerequisite.');
  }
  function unlinkMissing(tasks) {
    if (!tasks.some((t) => t.depends?.length)) return tasks;
    const ids = new Set(tasks.map((t) => t.id));
    return tasks.map((t) =>
      t.depends?.some((key) => !ids.has(key))
        ? { ...t, depends: t.depends.filter((key) => ids.has(key)) }
        : t,
    );
  }
  function blocked(tasks, item) {
    return (
      !!item?.depends?.length &&
      tasks.some((t) => !t.completed && !t.deleted && item.depends.includes(t.id))
    );
  }
  // Rebuild every object from known fields. Invalid backups must fail as a
  // whole, before the caller replaces any existing tasks or preferences.
  function validate(state) {
    check(record(state) && state.version === 1, 'backup version');
    check(Array.isArray(state.projects) && Array.isArray(state.tasks), 'backup contents');
    const ids = new Set();
    const projectIds = new Set();
    function unique(value) {
      check(!ids.has(value), 'duplicate ID');
      ids.add(value);
      return value;
    }

    const projects = state.projects.map((project) => {
      check(record(project), 'project');
      const { name, color, sample = false } = project;
      check(typeof color === 'string' && /^#[a-fA-F0-9]{6}$/.test(color), 'project color');
      projectIds.add(unique(id(project.id)));
      return {
        id: project.id,
        name: text(name, 100, 'project name', true).trim(),
        color,
        sample: flag(sample, 'sample status'),
      };
    });

    const tasks = state.tasks.map((item) => {
      check(record(item), 'task');
      check(item.id !== undefined, 'ID');
      const clean = task(item);
      unique(clean.id);
      check(clean.title, 'task title');
      check(!clean.projectId || projectIds.has(clean.projectId), 'project reference');
      check(clean.nextId !== clean.id, 'recurrence reference');
      check(item.repeat === undefined || item.repeat === clean.repeat, 'unscheduled repetition');
      check(item.cycle == null || !!clean.cycle, 'inactive repeat rule');
      check(item.reminder === undefined || item.reminder === clean.reminder, 'unscheduled reminder');
      check(
        item.timeZone === undefined || item.timeZone === clean.timeZone,
        'unused reminder time zone',
      );
      return clean;
    });

    checkLinks(tasks);
    let size = 0;
    for (const item of tasks) for (const file of item.files) size += file.size;
    if (size > plannerFileLimit)
      throw new Error('Attachments exceed 1.5 MB. Remove a file and try again.');
    const { settings = {} } = state;
    check(record(settings), 'settings');
    const preferences = {};
    for (const [key, value] of Object.entries(settings)) {
      check(
        /^[a-zA-Z][a-zA-Z0-9_-]{0,127}$/.test(key) && !['prototype', 'constructor'].includes(key),
        'setting name',
      );
      check(
        typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value),
        'setting value',
      );
      preferences[key] = value;
    }
    return { version: 1, projects, tasks, settings: preferences };
  }

  function active(item) {
    return !item.deleted && !item.completed;
  }

  function list({ tasks }, view, date = today()) {
    check(isDate(date), 'view date');
    switch (view) {
      case 'trash':
        return tasks.filter((t) => t.deleted);
      case 'logbook':
        return tasks.filter((t) => !t.deleted && t.completed);
      case 'all':
        return tasks.filter(active);
      case 'inbox':
      case 'someday':
        return tasks.filter((t) => active(t) && t.when === view);
      case 'anytime':
        return tasks.filter(
          (t) => active(t) && (t.when === 'anytime' || (t.when <= date && isDate(t.when))),
        );
      case 'today':
        return tasks.filter(
          (t) => active(t) && ((t.deadline && t.deadline <= date) || (t.when <= date && isDate(t.when))),
        );
      case 'upcoming':
        return tasks.filter(
          (t) =>
            active(t) &&
            (!t.deadline || t.deadline > date) &&
            (isDate(t.when) ? t.when > date : t.deadline),
        );
    }
    if (view.startsWith('project:')) {
      const projectId = view.slice(8);
      return tasks.filter((t) => active(t) && t.projectId === projectId);
    }
    if (view.startsWith('tag:')) {
      const tag = view.slice(4);
      return tasks.filter((t) => active(t) && t.tags.includes(tag));
    }
    return [];
  }

  // Skip missed periods arithmetically, preserving the original cadence.
  // Selected weekdays belong to a Monday-first week. Completion-relative
  // intervals instead count from the day the user actually finished.
  function nextDate(item, date) {
    if (item.repeat === 'none') return '';
    const { every = 1, days = [], after = false, until = '' } = item.cycle || {};
    const start = after ? date : item.when;
    const cutoff = start > date ? start : date;
    if (until && cutoff >= until) return '';
    const elapsed = (Date.parse(cutoff) - Date.parse(start)) / DAY;
    const weekday = (d) => (new Date(d).getUTCDay() + 6) % 7;
    let when;
    if (item.repeat === 'monthly' || item.repeat === 'yearly') {
      const step = every * (item.repeat === 'yearly' ? 12 : 1);
      const months = (d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
      const anchor = (!after && item.monthDay) || Number(start.slice(8));
      const count = Math.max(1, Math.floor((months(cutoff) - months(start)) / step));
      const candidate = (n) => {
        const d = new Date(start);
        d.setUTCMonth(d.getUTCMonth() + step * n + 1, 0);
        d.setUTCDate(Math.min(anchor, d.getUTCDate()));
        if (d.getUTCFullYear() > 9999)
          throw new RangeError('No later month in the supported date range.');
        return d.toISOString().slice(0, 10);
      };
      when = candidate(count);
      if (when <= cutoff) when = candidate(count + 1);
    } else if (item.repeat === 'weekly' && days.length) {
      const week = 7 * every;
      const pos = (weekday(start) + elapsed) % week;
      const offsets = days.map((d) => (((d + 6) % 7) - pos + week) % week || week);
      when = addDays(cutoff, Math.min(...offsets));
    } else if (item.repeat === 'weekdays') {
      const first = weekday(start);
      const businessDays = (n) => 5 * Math.floor(n / 7) + Math.min(n % 7, 5);
      const passed = businessDays(first + 1 + elapsed) - businessDays(first + 1);
      let left = every - (passed % every);
      let shift = 0;
      while (left) if ((first + elapsed + ++shift) % 7 < 5) left--;
      when = addDays(cutoff, shift);
    } else {
      const step = every * (item.repeat === 'weekly' ? 7 : 1);
      when = addDays(cutoff, step - (elapsed % step));
    }
    return until && when > until ? '' : when;
  }

  function successor(item, date) {
    const when = nextDate(item, date);
    if (!when) return null;
    const monthDay = item.cycle?.after ? 0 : item.monthDay || Number(item.when.slice(8));
    const offset = (Date.parse(when) - Date.parse(item.when)) / DAY;
    return task({
      ...item,
      id: newId(),
      when,
      monthDay,
      completed: '',
      nextId: '',
      spent: 0,
      stage: 'todo',
      files: [],
      depends: [],
      deadline: item.deadline ? addDays(item.deadline, offset) : '',
      checklist: item.checklist.map((entry) => ({ ...entry, done: false })),
    });
  }

  function toggle(state, taskId, date = today()) {
    check(isDate(date), 'completion date');
    const index = state.tasks.findIndex((item) => item.id === taskId);
    if (index < 0 || state.tasks[index].deleted) return state;
    const tasks = state.tasks.slice();
    const current = tasks[index];
    if (!current.completed && blocked(tasks, current))
      throw new Error('Complete the prerequisites first.');
    const updated = { ...current, completed: current.completed ? '' : date };
    // Keep this marker even after reopening or deleting the next task. It is
    // a history marker, not a live reference. Edits to later tasks survive.
    if (updated.completed && updated.repeat !== 'none' && !updated.nextId) {
      const next = successor(current, date);
      if (next) {
        updated.nextId = next.id;
        tasks.splice(index + 1, 0, next);
      }
    }
    tasks[index] = updated;
    return { ...state, tasks };
  }

  const api = Object.freeze({
    newId,
    blocked,
    unlinkMissing,
    checkLinks,
    fileLimit,
    plannerFileLimit,
    today,
    isDate,
    addDays,
    task,
    validate,
    list,
    toggle,
    nextDate,
    reminderMinutes,
    isTimeZone,
  });
  globalThis.DayModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
