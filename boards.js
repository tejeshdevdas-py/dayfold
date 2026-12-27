// Calendar, Kanban and matrix share tasks, not copies of planner data.
(() => {
  'use strict';
  const M = globalThis.DayModel || require('./model.js');
  const stages = { todo: 'To do', doing: 'In progress', waiting: 'Waiting', done: 'Done' };
  const quadrants = { do: 'Do first', plan: 'Schedule', delegate: 'Delegate', defer: 'Set aside' };
  const axes = {
    do: 'Important and urgent',
    plan: 'Important, not urgent',
    delegate: 'Urgent, less important',
    defer: 'Less important, not urgent',
  };
  const modes = { day: 'Day', week: 'Week', month: 'Month' };
  const minute = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const two = (n) => String(n).padStart(2, '0');
  const hhmm = (n) => two(Math.floor(n / 60) % 24) + ':' + two(n % 60);
  const clock = (n) =>
    (Math.floor(n / 60) % 12 || 12) + ':' + two(n % 60) + (n % 1440 < 720 ? ' AM' : ' PM');
  const duration = (n) =>
    [n >= 60 ? Math.floor(n / 60) + 'h' : '', n % 60 ? (n % 60) + 'm' : ''].filter(Boolean).join(' ');
  const formats = new Map();
  function fmt(date, options) {
    const key = JSON.stringify(options);
    if (!formats.has(key))
      formats.set(key, new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }));
    return formats.get(key).format(new Date(date));
  }

  function shift(date, amount) {
    const result = new Date(Date.parse(date) + amount * 86400000).toISOString().slice(0, 10);
    return M.isDate(result) ? result : '';
  }

  function step(date, mode, delta) {
    if (mode !== 'month') return shift(date, delta * (mode === 'week' ? 7 : 1));
    const last = new Date(date);
    last.setUTCMonth(last.getUTCMonth() + delta + 1, 0);
    last.setUTCDate(Math.min(Number(date.slice(8)), last.getUTCDate()));
    const result = last.toISOString().slice(0, 10);
    return M.isDate(result) ? result : '';
  }

  // Monday-first. Empty cells at the year 9999 boundary stay inert.
  function visibleDates(date, mode) {
    if (mode === 'day') return [date];
    const start = mode === 'month' ? date.slice(0, 8) + '01' : date;
    const offset = (new Date(start).getUTCDay() + 6) % 7;
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    const weeks = mode === 'week' ? 1 : Math.ceil((offset + end.getUTCDate()) / 7);
    return Array.from({ length: weeks * 7 }, (_, i) => shift(start, i - offset));
  }

  function boardOrder(value) {
    const order = typeof value === 'string' ? value.split(',') : [];
    const keys = Object.keys(stages);
    return order.length === keys.length && keys.every((k) => order.includes(k)) ? order : keys;
  }

  function quadrant(t, date, priority) {
    const urgent = (t.deadline && t.deadline <= date) || (M.isDate(t.when) && t.when <= date);
    const important = priority !== 'low';
    return urgent ? (important ? 'do' : 'delegate') : important ? 'plan' : 'defer';
  }

  // Split overnight blocks at midnight. A short block receives a minimum
  // click target. Lane assignment uses the painted range to avoid overlaps.
  function layout(day, tasks, previous = []) {
    const blocks = [];
    function place(task, offset) {
      if (!task.time) return;
      const start = minute(task.time) + offset;
      const end = start + (task.estimate || 30);
      if (end <= 0) return;
      const top = Math.min(1416, Math.max(0, start));
      const bottom = Math.max(top + 24, Math.min(1440, end));
      blocks.push({ task, day, start, end, top, bottom });
    }
    for (const t of previous) place(t, -1440);
    for (const t of tasks) place(t, 0);
    blocks.sort((a, b) => a.top - b.top || a.start - b.start || b.end - a.end);
    let ends = [],
      clusterEnd = 0,
      first = 0;
    function finish(last) {
      for (let i = first; i < last; i++) blocks[i].columns = ends.length;
      first = last;
      ends = [];
    }
    blocks.forEach((block, i) => {
      if (block.top >= clusterEnd) finish(i);
      const open = ends.findIndex((end) => end <= block.top);
      block.column = open < 0 ? ends.length : open;
      ends[block.column] = block.bottom;
      clusterEnd = Math.max(clusterEnd, block.bottom);
    });
    finish(blocks.length);
    return blocks;
  }

  function schedule(t, when, time, estimate) {
    if (!M.isDate(when) || !Number.isInteger(estimate) || estimate < 0 || estimate > 1440)
      throw new Error('Choose a date and a duration of up to 24 hours.');
    return M.task({
      ...t,
      when,
      time,
      estimate,
      sample: false,
      monthDay: t.when === when ? t.monthDay : 0,
      evening: time ? minute(time) >= 18 * 60 : t.evening,
    });
  }

  function create(api) {
    const { h, button, main, modal } = api;
    const btn = (action, text, glyph = '', css = '', extra = '') =>
      button('bd-' + action, text, glyph, css, extra, 16);
    const label = (text) => 'aria-label="' + h(text) + '" title="' + h(text) + '"';
    const value = (v) => ' data-value="' + h(v) + '"';
    const taskId = (t) => ' data-id="' + h(t.id) + '"';
    const drag = (t) => ' draggable="true" data-bd-source="task"' + taskId(t);
    const dateAttrs = (day) => 'data-bd-drop="date" data-day="' + day + '"';
    const today = () => api.date();
    const priority = (t) => globalThis.DayAssistant.priority(t, today());
    const automatic = (t) => quadrant(t, today(), priority(t));
    const findTask = (id) => api.state().tasks.find((t) => t.id === id && !t.deleted);
    let mode, anchor, project, dragged, limits, projects;
    function reset() {
      mode = 'week';
      anchor = '';
      project = '';
      dragged = null;
      limits = new Map();
      projects = new Map();
    }
    reset();

    function filter(t) {
      return !t.deleted && (!project || t.projectId === project || (project === '~' && !t.projectId));
    }
    function projectMenu() {
      const option = (id, name) =>
        '<option value="' + h(id) + '"' + (project === id ? ' selected' : '') + '>' + h(name) + '</option>';
      return (
        '<select aria-label="Filter by project" data-bd-filter>' +
        option('', 'All projects') +
        option('~', 'No project') +
        [...projects.values()].map((p) => option(p.id, p.name)).join('') +
        '</select>'
      );
    }
    function taskColor(t) {
      return '--bd-accent:' + (projects.get(t.projectId)?.color || 'var(--blue)');
    }
    function taskChip(t) {
      const time = t.time && M.isDate(t.when) ? clock(minute(t.time)) : '';
      return btn(
        'edit',
        '<span class="truncate">' + h(t.title) + '</span>',
        '',
        'bd-chip',
        drag(t) + ' style="' + taskColor(t) + '" ' + label([time, t.title].filter(Boolean).join(' · ')),
      );
    }

    function period(days) {
      if (mode === 'day')
        return fmt(anchor, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      if (mode === 'month') return fmt(anchor, { month: 'long', year: 'numeric' });
      const a = days[0],
        b = days.filter(Boolean).at(-1);
      if (a.slice(0, 7) === b.slice(0, 7))
        return (
          fmt(a, { month: 'short', day: 'numeric' }) + ' – ' + Number(b.slice(8)) + ', ' + b.slice(0, 4)
        );
      return (
        fmt(a, {
          month: 'short',
          day: 'numeric',
          year: a.slice(0, 4) !== b.slice(0, 4) ? 'numeric' : undefined,
        }) +
        ' – ' +
        fmt(b, { month: 'short', day: 'numeric', year: 'numeric' })
      );
    }

    function calendar(tasks) {
      if (!anchor) anchor = today();
      const days = visibleDates(anchor, mode);
      const byDay = new Map(),
        unscheduled = [];
      for (const task of tasks) {
        if (task.completed) continue;
        if (!M.isDate(task.when)) unscheduled.push(task);
        else {
          if (!byDay.has(task.when)) byDay.set(task.when, []);
          byDay.get(task.when).push(task);
        }
      }
      const change = (delta, glyph, text) =>
        btn(
          'step',
          '',
          glyph,
          'ib',
          label(text + ' ' + mode) + value(delta) + (step(anchor, mode, delta) ? '' : ' disabled'),
        );
      const segmented = Object.entries(modes)
        .map(([v, name]) => btn('mode', name, '', '', value(v) + ' aria-pressed="' + (v === mode) + '"'))
        .join('');
      const controls =
        '<div class="bd-tools"><div class="bd-period">' +
        change(-1, 'back', 'Previous') +
        '<label class="bd-jump">' +
        h(period(days)) +
        '<input aria-label="Jump to date" data-bd-jump type="date" value="' +
        anchor +
        '" min="0001-01-01" max="9999-12-31"></label>' +
        change(1, 'forward', 'Next') +
        btn('today', 'Today', '', 'secondary') +
        '</div>' +
        '<div class="bd-modes" role="group" aria-label="Calendar range">' +
        segmented +
        '</div>' +
        projectMenu() +
        '</div>';
      const limit = limits.get('tray') || 40;
      const tray =
        '<div class="bd-tray"><span class="bd-name">Unscheduled <span class="count">' +
        unscheduled.length +
        '</span></span><div class="bd-strip">' +
        (unscheduled.length
          ? unscheduled.slice(0, limit).map(taskChip).join('')
          : '<span class="bd-note">No unscheduled tasks</span>') +
        (unscheduled.length > limit ? btn('more', 'Show more', '', 'link', value('tray')) : '') +
        '</div>' +
        btn(
          'plan',
          'Schedule task',
          'clock',
          'secondary',
          tasks.some((t) => !t.completed) ? '' : 'disabled',
        ) +
        '</div>';
      return controls + tray + (mode === 'month' ? month(days, byDay) : timeline(days, byDay));
    }

    function dayButton(day, content, css, extra = '') {
      const full = fmt(day, { dateStyle: 'full' });
      const caption = css === 'bd-date-number' ? Number(day.slice(8)) + extra : content;
      return btn(
        'day',
        content,
        '',
        css,
        value(day) + label(caption + ' · View ' + full) + (day === today() ? ' aria-current="date"' : ''),
      );
    }
    function month(days, byDay) {
      const labels = days
        .slice(0, 7)
        .map((day) => '<span>' + fmt(day, { weekday: 'short' }) + '</span>')
        .join('');
      const cells = days
        .map((day) => {
          if (!day) return '<div></div>';
          const items = (byDay.get(day) || []).sort((a, b) => a.time.localeCompare(b.time));
          const count = items.length ? '<span class="bd-mobile-count">' + items.length + '</span>' : '';
          const date = dayButton(
            day,
            '<span>' + Number(day.slice(8)) + '</span>' + count,
            'bd-date-number',
            ' · ' + items.length + (items.length === 1 ? ' task' : ' tasks'),
          );
          const more = items.length > 3 ? dayButton(day, '+' + (items.length - 3) + ' more', 'link') : '';
          return (
            '<div class="bd-cell' +
            (day.slice(0, 7) !== anchor.slice(0, 7) ? ' bd-other' : '') +
            '" ' +
            dateAttrs(day) +
            '>' +
            date +
            '<div class="bd-month-tasks">' +
            items.slice(0, 3).map(taskChip).join('') +
            more +
            '</div></div>'
          );
        })
        .join('');
      return '<div class="bd-month">' + labels + cells + '</div>';
    }

    function block(b) {
      const { task: t, top, bottom, column, columns, start, end } = b;
      const range =
        (start < 0 ? 'From previous day' : clock(start)) +
        ' – ' +
        clock(end) +
        (end >= 1440 ? ' next day' : '');
      const summary = columns > 1 && start >= 0 ? clock(start) : range;
      const css =
        taskColor(t) +
        ';top:' +
        top / 14.4 +
        '%;height:' +
        (bottom - top) / 14.4 +
        '%;left:' +
        (column * 100) / columns +
        '%;width:' +
        100 / columns +
        '%';
      const content =
        '<span class="truncate">' +
        h(t.title) +
        '</span>' +
        (bottom - top >= 44 ? '<small class="truncate">' + summary + '</small>' : '');
      return btn(
        'edit',
        content,
        '',
        'bd-block' + (bottom - top >= 60 ? ' bd-long' : ''),
        drag(t) +
          ' style="' +
          css +
          '" ' +
          label(t.title + ' · ' + range + ' · ' + duration(t.estimate || 30)),
      );
    }

    function timeline(days, byDay) {
      const hours = Array.from(
        { length: 24 },
        (_, i) => '<div>' + (i % 12 || 12) + (i < 12 ? ' AM' : ' PM') + '</div>',
      ).join('');
      let firstTime = 1440;
      const labels = [],
        columns = [];
      days.forEach((day, i) => {
        if (!day) {
          labels.push('<div></div>');
          columns.push('<div></div>');
          return;
        }
        const tasks = byDay.get(day) || [];
        const blocks = layout(day, tasks, byDay.get(shift(day, -1)));
        if (blocks.length) firstTime = Math.min(firstTime, blocks[0].top);
        const allDay = tasks.filter((t) => !t.time);
        const short =
          mode === 'day'
            ? fmt(day, { weekday: 'short', month: 'short', day: 'numeric' })
            : fmt(day, { weekday: 'short' }) + ' ' + Number(day.slice(8));
        const title = dayButton(day, short, 'bd-day-name');
        labels.push(
          '<div class="bd-day-top" ' +
            dateAttrs(day) +
            '>' +
            title +
            '<div class="bd-all-day">' +
            allDay.map(taskChip).join('') +
            '</div></div>',
        );
        const slots = Array.from({ length: 48 }, (_, slot) => {
          const n = slot * 30;
          return btn(
            'slot',
            '',
            '',
            'bd-slot',
            'data-bd-drop="slot" data-day="' +
              day +
              '" data-time="' +
              hhmm(n) +
              '" data-col="' +
              i +
              '" data-index="' +
              slot +
              '" tabindex="' +
              (day === anchor && slot === 18 ? 0 : -1) +
              '" aria-label="New task on ' +
              h(short) +
              ' at ' +
              clock(n) +
              '"',
          );
        }).join('');
        columns.push(
          '<div class="bd-day-column' +
            (day === today() ? ' bd-today' : '') +
            '">' +
            slots +
            blocks.map(block).join('') +
            '</div>',
        );
      });
      const start =
        firstTime === 1440 ? 480 : Math.max(0, Math.min(firstTime - 60, Math.max(480, firstTime - 180)));
      return (
        '<div class="bd-scroll" role="region" aria-label="Calendar time slots" tabindex="0" data-mode="' +
        mode +
        '" data-start="' +
        start +
        '" data-anchor="' +
        days.indexOf(anchor) +
        '">' +
        '<div class="bd-grid bd-' +
        mode +
        '"><div class="bd-day-labels"><div class="bd-key">All day</div>' +
        labels.join('') +
        '</div><div class="bd-times"><div class="bd-hours">' +
        hours +
        '</div>' +
        columns.join('') +
        '</div></div></div>'
      );
    }

    function card(t) {
      const p = projects.get(t.projectId),
        blocked = !t.completed && api.blocked(t);
      const date = t.completed || t.deadline || (M.isDate(t.when) ? t.when : '');
      const dateLabel =
        date && (date === today() ? 'Today' : fmt(date, { month: 'short', day: 'numeric' }));
      const tag = (name, text, css = '') =>
        '<span class="' + css + '">' + icon(name, 13) + h(text) + '</span>';
      const info = [
        blocked ? tag('lock', 'Blocked') : '',
        date
          ? tag(
              t.completed ? 'done' : t.deadline ? 'flag' : 'calendar',
              dateLabel,
              !t.completed && t.deadline && t.deadline <= today() ? 'bd-urgent' : '',
            )
          : '',
        t.estimate ? tag('clock', duration(t.estimate)) : '',
        t.checklist.length
          ? tag('list', t.checklist.filter((i) => i.done).length + '/' + t.checklist.length)
          : '',
      ].join('');
      const projectName = p && !project ? '<span class="bd-project truncate">' + h(p.name) + '</span>' : '';
      const checkbox = btn(
        'toggle',
        t.completed ? icon('check', 14) : '',
        '',
        'toggle',
        taskId(t) + ' role="checkbox" aria-checked="' + Boolean(t.completed) + '" ' + label(t.title),
      );
      const body =
        '<span class="bd-title">' +
        h(t.title) +
        '</span>' +
        projectName +
        (info ? '<span class="bd-info">' + info + '</span>' : '');
      return (
        '<article class="bd-card' +
        (t.completed ? ' complete' : '') +
        '" ' +
        drag(t) +
        ' style="' +
        taskColor(t) +
        '">' +
        checkbox +
        btn('edit', body, '', 'bd-open', taskId(t)) +
        btn('move', '', 'more', 'ib', taskId(t) + ' ' + label('Move ' + t.title)) +
        '</article>'
      );
    }

    function board(tasks, matrix) {
      const order = matrix ? Object.keys(quadrants) : boardOrder(api.state().settings.boardOrder);
      const titles = matrix ? quadrants : stages;
      const buckets = new Map(order.map((key) => [key, []]));
      for (const t of tasks) {
        if (matrix && t.completed) continue;
        const key = matrix ? t.quadrant || automatic(t) : t.completed ? 'done' : t.stage || 'todo';
        buckets.get(key).push(t);
      }
      const lanes = order.map((key) => {
        const items = buckets.get(key),
          limit = limits.get(key) || 40;
        const head =
          '<span class="bd-status"></span>' +
          h(titles[key]) +
          ' <span class="count">' +
          items.length +
          '</span>';
        const heading = matrix
          ? '<h2>' + head + '</h2>'
          : '<h2>' +
            btn(
              'column',
              icon('grip', 14) + head,
              '',
              'bd-column',
              value(key) +
                ' draggable="true" data-bd-source="column" ' +
                label(titles[key] + ' ' + items.length + ' · Move column'),
            ) +
            '</h2>';
        const add =
          key !== 'done'
            ? btn('add', '', 'plus', 'ib', value(key) + ' ' + label('Add task to ' + titles[key]))
            : '';
        const more = items.length > limit ? btn('more', 'Show more', '', 'link', value(key)) : '';
        const empty = items.length
          ? ''
          : '<div class="bd-empty">' +
            (key === 'done' ? 'Completed tasks appear here' : 'Drop a task here') +
            '</div>';
        return (
          '<section class="bd-lane bd-' +
          key +
          '" data-bd-drop="lane" data-lane="' +
          key +
          '">' +
          '<div class="bd-head">' +
          heading +
          add +
          '</div>' +
          (matrix ? '<p class="bd-note">' + axes[key] + '</p>' : '') +
          '<div class="bd-cards">' +
          items.slice(0, limit).map(card).join('') +
          more +
          empty +
          '</div></section>'
        );
      });
      const note = matrix
        ? 'Tasks due or scheduled by today are urgent. Drag a task to change its quadrant.'
        : 'Drag tasks between columns. Select a column heading to change the order.';
      return (
        '<div class="bd-tools"><p class="bd-note">' +
        note +
        '</p>' +
        projectMenu() +
        '</div>' +
        '<div class="bd-lanes' +
        (matrix ? ' bd-matrix' : '') +
        '">' +
        lanes.join('') +
        '</div>'
      );
    }

    function planDialog() {
      const tasks = api.state().tasks.filter((t) => filter(t) && !t.completed);
      tasks.sort((a, b) => Number(M.isDate(a.when)) - Number(M.isDate(b.when)));
      const first = tasks[0];
      if (!first) return;
      const options = tasks
        .map((t) => '<option value="' + h(t.id) + '">' + h(t.title) + '</option>')
        .join('');
      const form =
        '<form data-module="bd" class="bd-schedule">' +
        '<label>Task<select name="blockTask">' +
        options +
        '</select></label>' +
        '<label>Date<input type="date" name="blockDay" min="0001-01-01" max="9999-12-31" required value="' +
        anchor +
        '"></label>' +
        '<label>Start time<input type="time" name="blockTime" required value="' +
        (first.time || '09:00') +
        '"></label>' +
        '<label>Duration in minutes<input type="number" min="1" max="1440" name="blockLength" required value="' +
        (first.estimate || 30) +
        '"></label>' +
        '<div class="footer"><span class="space"></span>' +
        button('close', 'Cancel', '', 'secondary') +
        '<button type="submit" class="primary">Schedule</button></div></form>';
      api.openDialog('bd-dialog', 'Schedule task', form, '[name=blockTask]');
    }

    modal.addEventListener('change', (e) => {
      if (!e.target.matches('.bd-schedule [name=blockTask]')) return;
      const task = findTask(e.target.value);
      if (!task) return;
      const f = e.target.form.elements;
      f.blockTime.value = task.time || '09:00';
      f.blockLength.value = task.estimate || 30;
    });

    function moveDialog(t) {
      const matrix = api.view() === 'matrix';
      const current = matrix ? t.quadrant : t.completed ? 'done' : t.stage;
      const names = matrix ? { '': 'Automatic · ' + quadrants[automatic(t)], ...quadrants } : stages;
      const choices = Object.entries(names)
        .map(([v, name]) =>
          btn(
            'place',
            h(name),
            v === current ? 'check' : '',
            'menu-item choice' + (v === current ? ' active' : ''),
            taskId(t) + value(v) + (v === current ? ' disabled' : ''),
          ),
        )
        .join('');
      api.openDialog(
        'bd-dialog',
        'Move task',
        '<p class="bd-dialog-title">' + h(t.title) + '</p>' + choices,
        '[data-action=bd-place]:enabled',
      );
    }

    function columnDialog(key) {
      const order = boardOrder(api.state().settings.boardOrder);
      const choices = order
        .map((k, i) =>
          btn(
            'place-column',
            i + 1 + '. ' + h(stages[k]),
            k === key ? 'check' : '',
            'menu-item choice' + (k === key ? ' active' : ''),
            value(k) + ' data-column="' + key + '"' + (k === key ? ' disabled' : ''),
          ),
        )
        .join('');
      api.openDialog(
        'bd-dialog',
        'Move ' + stages[key],
        '<p class="bd-dialog-title">Choose a new position</p>' + choices,
        '[data-action=bd-place-column]:enabled',
      );
    }

    async function moveColumn(key, target) {
      if (key === target) return;
      const saved = await api.update((state) => {
        const order = boardOrder(state.settings.boardOrder);
        const i = order.indexOf(key),
          j = order.indexOf(target);
        if (i < 0 || j < 0) throw new Error('Choose a board column.');
        order.splice(i, 1);
        order.splice(j, 0, key);
        return { ...state, settings: { ...state.settings, boardOrder: order.join(',') } };
      }, 'Column moved');
      if (saved) {
        if (modal.open) api.closeDialog(true);
        main.querySelector('[data-action=bd-column][data-value="' + key + '"]')?.focus();
      }
    }

    async function move(id, key, target, below) {
      const matrix = api.view() === 'matrix';
      const saved = await api.update((state) => {
        const task = state.tasks.find((t) => t.id === id && !t.deleted);
        if (!task || (matrix && task.completed)) throw new Error('This task is no longer available.');
        if (matrix ? key !== '' && !Object.hasOwn(quadrants, key) : !Object.hasOwn(stages, key))
          throw new Error('Choose a valid destination.');
        if (!matrix && key === 'done' && !task.completed && api.blocked(task))
          throw new Error('Finish this task’s dependencies first.');
        const next =
          !matrix && Boolean(task.completed) !== (key === 'done') ? M.toggle(state, id, today()) : state;
        const tasks = next.tasks.map((t) => {
          if (t.id !== id) return t;
          if (matrix) return { ...t, quadrant: key, sample: false };
          return key === 'done' ? t : { ...t, stage: key, sample: false };
        });
        if (target && target !== id && tasks.some((t) => t.id === target)) {
          const [item] = tasks.splice(
            tasks.findIndex((t) => t.id === id),
            1,
          );
          tasks.splice(tasks.findIndex((t) => t.id === target) + Number(below), 0, item);
        }
        return { ...next, tasks };
      }, 'Task moved');
      if (saved) {
        if (modal.open) api.closeDialog(true);
        main.querySelector('[data-action=bd-move][data-id="' + id + '"]')?.focus();
      }
    }

    async function setBlock(id, day, time, estimate) {
      const previous = anchor;
      anchor = day;
      const saved = await api.update((state) => {
        const task = state.tasks.find((t) => t.id === id && !t.completed && !t.deleted);
        if (!task) throw new Error('This task is no longer available.');
        const updated = schedule(
          task,
          day,
          time ?? task.time,
          estimate ?? (time ? task.estimate || 30 : task.estimate),
        );
        return { ...state, tasks: state.tasks.map((t) => (t.id === id ? updated : t)) };
      }, 'Task scheduled');
      if (!saved) {
        anchor = previous;
        return;
      }
      if (modal.open) api.closeDialog(true);
      const block = main.querySelector('.bd-block[data-id="' + id + '"]');
      block?.scrollIntoView({ block: 'center', inline: 'nearest' });
      block?.focus({ preventScroll: true });
    }
    function submit(form) {
      const f = form.elements;
      return setBlock(f.blockTask.value, f.blockDay.value, f.blockTime.value, f.blockLength.valueAsNumber);
    }

    function action(el) {
      const { action, value, id, column, day, time } = el.dataset;
      switch (action) {
        case 'bd-mode':
          mode = value;
          break;
        case 'bd-step':
          anchor = step(anchor, mode, Number(value));
          break;
        case 'bd-today':
          anchor = today();
          break;
        case 'bd-day':
          mode = 'day';
          anchor = value;
          break;
        case 'bd-more':
          limits.set(value, (limits.get(value) || 40) + 40);
          break;
        case 'bd-plan':
          return planDialog();
        case 'bd-slot':
          return api.add({
            when: day,
            time,
            estimate: 30,
            evening: minute(time) >= 1080,
            projectId: project === '~' ? '' : project,
          });
        case 'bd-edit':
          return api.edit(id);
        case 'bd-toggle':
          return api.toggle(id);
        case 'bd-move':
          return moveDialog(findTask(id));
        case 'bd-place':
          return move(id, value).catch(api.report);
        case 'bd-column':
          return columnDialog(value);
        case 'bd-place-column':
          return moveColumn(column, value).catch(api.report);
        case 'bd-add':
          return api.add({
            when: 'anytime',
            projectId: project === '~' ? '' : project,
            ...(api.view() === 'matrix' ? { quadrant: value } : { stage: value }),
          });
        default:
          return;
      }
      api.render();
    }

    main.addEventListener('change', (e) => {
      if (e.target.matches('[data-bd-filter]')) project = e.target.value;
      else if (e.target.matches('[data-bd-jump]') && M.isDate(e.target.value)) anchor = e.target.value;
      else return;
      const selector = e.target.matches('[data-bd-filter]') ? '[data-bd-filter]' : '[data-bd-jump]';
      api.render();
      main.querySelector(selector)?.focus({ preventScroll: true });
    });

    // Roving focus avoids hundreds of tab stops on a weekly grid.
    main.addEventListener('keydown', (e) => {
      if (!e.target.matches('.bd-slot')) return;
      const key = e.key;
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
      e.preventDefault();
      let { col, index } = e.target.dataset;
      col = Number(col);
      index = Number(index);
      if (key === 'ArrowLeft') col--;
      if (key === 'ArrowRight') col++;
      if (key === 'ArrowDown') index++;
      if (key === 'ArrowUp') index--;
      if (key === 'Home') index = 0;
      if (key === 'End') index = 47;
      const next = main.querySelector('.bd-slot[data-col="' + col + '"][data-index="' + index + '"]');
      if (!next) return;
      main.querySelector('.bd-slot[tabindex="0"]')?.setAttribute('tabindex', '-1');
      next.tabIndex = 0;
      next.focus();
    });

    function clearDrop() {
      for (const el of main.querySelectorAll('.bd-to,.bd-above,.bd-below'))
        el.classList.remove('bd-to', 'bd-above', 'bd-below');
    }
    function finishDrag() {
      clearDrop();
      dragged?.classList.remove('bd-dragging');
      dragged = null;
    }
    main.addEventListener('dragstart', (e) => {
      const source = e.target.closest('[data-bd-source]');
      if (!source) return;
      dragged = source;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', source.dataset.id || source.dataset.value);
      // The class exposes slots under calendar blocks via pointer-events: none.
      // WebKit cancels the drag if its source stops receiving events during dragstart.
      requestAnimationFrame(() => {
        if (dragged === source) source.classList.add('bd-dragging');
      });
    });
    function dragTarget(e) {
      if (!dragged?.isConnected) return;
      const target = e.target.closest('[data-bd-drop]');
      clearDrop();
      if (!target) return;
      const { id, value, bdSource } = dragged.dataset;
      const { lane, day, time } = target.dataset;
      if (bdSource === 'column' && !lane) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const card = bdSource === 'task' && e.target.closest('.bd-card');
      const rect = card && card.getBoundingClientRect();
      const below = rect && e.clientY > rect.y + rect.height / 2;
      if (e.type === 'dragover') {
        target.classList.add('bd-to');
        if (card && card !== dragged) card.classList.add(below ? 'bd-below' : 'bd-above');
        return;
      }
      finishDrag();
      if (card?.dataset?.id === id && bdSource === 'task') return;
      const operation =
        bdSource === 'column'
          ? moveColumn(value, lane)
          : lane
            ? move(id, lane, card?.dataset.id, below)
            : setBlock(id, day, time);
      operation.catch(api.report);
    }
    main.addEventListener('dragover', dragTarget);
    main.addEventListener('drop', dragTarget);
    main.addEventListener('dragleave', (e) => {
      if (dragged && !main.contains(e.relatedTarget)) clearDrop();
    });
    main.addEventListener('dragend', finishDrag);

    let scroll;
    function render(view) {
      const old = main.querySelector('.bd-scroll');
      scroll =
        old?.dataset.mode === mode && old.querySelector('.bd-slot[data-day="' + anchor + '"]')
          ? { top: old.scrollTop, left: old.scrollLeft, col: old.dataset.anchor }
          : null;
      projects = new Map(api.state().projects.map((p) => [p.id, p]));
      if (project !== '~' && !projects.has(project)) project = '';
      const tasks = api.state().tasks.filter(filter);
      return (
        '<div class="bd-shell">' +
        (view === 'calendar' ? calendar(tasks) : board(tasks, view === 'matrix')) +
        '</div>'
      );
    }
    function refresh() {
      const grid = main.querySelector('.bd-scroll');
      if (!grid) return;
      const times = grid.querySelector('.bd-times');
      grid.scrollTop = scroll?.top ?? (Number(grid.dataset.start) * times.offsetHeight) / 1440;
      const current = grid.querySelectorAll('.bd-day-column')[Number(grid.dataset.anchor)];
      if (current)
        grid.scrollLeft =
          scroll?.col === grid.dataset.anchor
            ? scroll.left
            : current.offsetLeft - (grid.clientWidth - current.offsetWidth) / 2;
    }
    return { render, refresh, reset, action, submit };
  }

  globalThis.DayBoards = Object.freeze({ create });
  if (typeof module !== 'undefined' && module.exports)
    module.exports = { create, step, visibleDates, layout, boardOrder, quadrant, schedule };
})();
