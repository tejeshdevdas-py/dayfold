// Focus, Habits, Goals and Insights share the planner's validated settings.
// Live timers belong to one device. Only measured work intervals sync.
(() => {
  'use strict';
  const M = globalThis.DayModel || require('./model.js');
  const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
  const title = (s, limit = 120) => typeof s === 'string' && s.trim() && s.length <= limit;
  const pad = (x) => String(x).padStart(2, '0');
  const week = (d) => M.addDays(d, -((new Date(d).getUTCDay() + 6) % 7));
  const month = (d) => d.slice(0, 7) + '-01';
  const shift = (d, n, monthly) => {
    if (!monthly) return M.addDays(week(d), n * 7);
    const first = new Date(month(d));
    first.setUTCMonth(first.getUTCMonth() + n);
    return first.toISOString().slice(0, 10);
  };
  function period(d, monthly) {
    const start = shift(d, 0, monthly),
      end = shift(start, 1, monthly);
    const days = [];
    for (let day = start; day < end; day = M.addDays(day, 1)) days.push(day);
    return days;
  }
  function streak(dates, today) {
    const sorted = [...new Set(dates)].filter((d) => M.isDate(d) && d <= today).sort();
    let run = 0,
      best = 0,
      prior;
    for (const date of sorted) {
      run = prior && M.addDays(prior, 1) === date ? run + 1 : 1;
      best = Math.max(run, best);
      prior = date;
    }
    return { current: prior && prior >= M.addDays(today, -1) ? run : 0, best };
  }
  function records(kind, rows) {
    const result = [];
    for (const item of rows) {
      if (!validId(item?.id)) continue;
      if (kind === 'focuslog') {
        if (
          typeof item.taskId === 'string' &&
          /^[a-zA-Z0-9_-]{0,128}$/.test(item.taskId) &&
          M.isDate(item.date) &&
          Number.isInteger(item.seconds) &&
          item.seconds > 0 &&
          item.seconds <= 86400
        )
          result.push(item);
        continue;
      }
      if (!title(item.title)) continue;
      if (kind === 'habit' && Array.isArray(item.days)) {
        result.push({
          id: item.id,
          title: item.title,
          days: [...new Set(item.days.filter(M.isDate))].sort(),
        });
      } else if (
        kind === 'goal' &&
        Array.isArray(item.steps) &&
        item.steps.length <= 100 &&
        item.steps.every((s) => title(s?.text, 200) && typeof s.done === 'boolean')
      ) {
        result.push({
          id: item.id,
          title: item.title,
          target: M.isDate(item.target) ? item.target : '',
          steps: item.steps,
          done: item.steps.length ? item.steps.every((s) => s.done) : item.done === true,
        });
      }
    }
    return result;
  }

  // Use local calendar boundaries, including 23- and 25-hour days.
  function splitTime(start, seconds) {
    const parts = [];
    for (let at = start; seconds > 0;) {
      const current = new Date(at);
      const date = [
        current.getFullYear().toString().padStart(4, '0'),
        pad(current.getMonth() + 1),
        pad(current.getDate()),
      ].join('-');
      const midnight = current.setHours(24, 0, 0, 0);
      const count = Math.min(seconds, Math.ceil((midnight - at) / 1000));
      parts.push({ date, seconds: count });
      seconds -= count;
      at += count * 1000;
    }
    return parts;
  }
  const modes = { work: 'Pomodoro', short: 'Short break', long: 'Long break', watch: 'Stopwatch' };
  const working = (mode) => mode === 'work' || mode === 'watch';
  const limit = (timer) => ({ work: timer.minutes * 60, short: 300, long: 900, watch: 86400 })[timer.mode];
  function elapsed(timer, now) {
    const running = timer.started ? Math.max(0, Math.floor((now - timer.started) / 1000)) : 0;
    return Math.min(limit(timer), running + timer.saved);
  }
  function logTime(state, timer, seconds) {
    if (!working(timer.mode) || !seconds) return state;
    const settings = { ...state.settings };
    let added = 0;
    for (const [index, part] of splitTime(timer.started, seconds).entries()) {
      // A repeated callback or a second tab must not credit the same interval twice.
      const id = timer.token + '_' + index,
        key = 'focuslog_' + id;
      if (Object.hasOwn(settings, key)) continue;
      settings[key] = JSON.stringify({ id, taskId: timer.taskId, ...part });
      added += part.seconds;
    }
    if (!added) return state;
    const tasks = state.tasks.map((t) =>
      t.id !== timer.taskId ? t : { ...t, spent: (t.spent || 0) + added, sample: false },
    );
    return { ...state, tasks, settings };
  }
  function aggregate(tasks, habits, logs) {
    const days = new Map();
    function entry(date) {
      if (!days.has(date)) days.set(date, { tasks: 0, habits: 0, seconds: 0 });
      return days.get(date);
    }
    for (const t of tasks) if (!t.deleted && M.isDate(t.completed)) entry(t.completed).tasks++;
    for (const habit of habits) for (const d of habit.days) entry(d).habits++;
    for (const item of logs) entry(item.date).seconds += item.seconds;
    return days;
  }
  function totals(data, dates) {
    const total = { tasks: 0, seconds: 0, habits: 0 };
    for (const date of dates) {
      const row = data.get(date);
      if (row) for (const k of Object.keys(total)) total[k] += row[k];
    }
    return total;
  }
  function duration(n) {
    if (!n) return '0m';
    if (n < 60) return n + 's';
    const hours = Math.floor(n / 3600),
      mins = Math.floor(n / 60) % 60;
    return ((hours ? hours + 'h ' : '') + (mins || !hours ? mins + 'm' : '')).trim();
  }
  const digital = (n) =>
    (n >= 3600 ? pad(Math.floor(n / 3600)) + ':' : '') + pad(Math.floor(n / 60) % 60) + ':' + pad(n % 60);
  const formatters = new Map();
  function fmt(date, mode = 'short') {
    if (!formatters.has(mode))
      formatters.set(
        mode,
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'UTC',
          ...{
            short: { month: 'short', day: 'numeric' },
            long: { month: 'short', day: 'numeric', year: 'numeric' },
            weekday: { weekday: 'short' },
            month: { month: 'long', year: 'numeric' },
            single: { month: 'short' },
          }[mode],
        }),
      );
    return formatters.get(mode).format(new Date(date));
  }
  const names = { tasks: 'Tasks completed', seconds: 'Focus time', habits: 'Habit check-ins' };
  const range = (days) =>
    fmt(days[0], days[0].slice(0, 4) === days.at(-1).slice(0, 4) ? 'short' : 'long') +
    ' – ' +
    fmt(days.at(-1), 'long');
  const plural = (n, label) => n + ' ' + label + (n === 1 ? '' : 's');

  function create(api) {
    const { h, button, main, modal } = api;
    const all = (kind) => records(kind, api.records(kind + '_'));
    const task = (id) => api.state().tasks.find((t) => t.id === id);
    const btn = (act, text, glyph = '', style = 'secondary', attrs = '') =>
      button('rh-' + act, text, glyph, style, attrs);
    const idAttr = (id) => 'data-id="' + h(id) + '"';
    const val = (x) => 'data-value="' + h(x) + '"';
    const disabled = (off) => (off ? ' disabled' : '');
    const small = (act, label, glyph, attrs = '') =>
      btn(act, '', glyph, 'ib', `aria-label="${h(label)}" title="${h(label)}" ${attrs}`);
    const choice = (act, k, label, current) =>
      btn(act, label, '', 'rh-segment', `${val(k)} aria-pressed="${current === k}"`);
    let habitAnchor,
      reportAnchor,
      monthly = false,
      metric = 'tasks',
      selected;
    const section = (name, body, extra = '') =>
      `<section class="rh-card"><div class="rh-header"><h2>${name}</h2>${extra}</div>${body}</section>`;
    const stat = (name, value, note = '') =>
      `<div class="rh-stat"><span>${name}</span><strong>${value}</strong>${note ? '<small>' + note + '</small>' : ''}</div>`;
    function navigation(days, act, monthView = false) {
      const label = monthView ? fmt(days[0], 'month') : range(days);
      const unit = monthView ? 'month' : 'week';
      return `<div class="rh-nav">${small(act, 'Previous ' + unit, 'back', val(-1) + disabled(days[0] < '0002-01-01'))}<strong>${label}</strong>
      ${small(act, 'Next ' + unit, 'forward', val(1) + disabled(days.at(-1) >= api.date()))}
      ${days.at(-1) < api.date() ? btn(act, 'Today', '', 'link', val(0)) : ''}</div>`;
    }
    const empty = (iconName, heading, body) =>
      `<div class="rh-empty">${icon(iconName, 30)}<h2>${heading}</h2><p>${body}</p></div>`;

    function habits() {
      const today = api.date(),
        days = period(habitAnchor || today, false),
        items = all('habit');
      const weekly = items.reduce(
        (sum, item) => sum + days.filter((day) => day <= today && item.days.includes(day)).length,
        0,
      );
      return `<div class="rh-wrap"><div class="rh-tools">${navigation(days, 'habit-date')}
        ${btn('habit-edit', 'New habit', 'plus', 'primary')}</div>
        ${section(
          'Daily habits',
          items.length
            ? items
                .map((item) => {
                  const chain = streak(item.days, today);
                  return `<article class="rh-habit"><div><h3>${h(item.title)}</h3>
            <p>${plural(chain.current, 'day')} in a row · Best ${chain.best} · ${item.days.length} total</p></div>
            <div class="rh-days">${days
              .map((day) => {
                const checked = item.days.includes(day);
                return btn(
                  'checkin',
                  `<span>${fmt(day, 'weekday')}</span> <b>${checked ? icon('check', 18) : Number(day.slice(8))}</b><span class="rh-sr"> · ${h(item.title)} · ${fmt(day, 'long')}</span>`,
                  '',
                  'rh-day',
                  `${idAttr(item.id)} ${val(day)} aria-pressed="${checked}" ${day === today ? 'aria-current="date"' : ''}${disabled(day > today)}`,
                );
              })
              .join('')}</div>
            ${small('habit-edit', 'Edit ' + item.title, 'edit', idAttr(item.id))}</article>`;
                })
                .join('')
            : empty(
                'repeat',
                'Build your first habit',
                'Add something to repeat each day, then check it off here.',
              ),
          `<span class="rh-meta">${plural(weekly, 'check-in')} this week</span>`,
        )}
        </div>`;
    }
    function goals() {
      const items = all('goal').sort((a, b) => Number(a.done) - Number(b.done)),
        complete = items.filter((g) => g.done).length;
      return `<div class="rh-wrap"><div class="rh-tools"><span class="rh-meta">${complete} of ${items.length} goals reached</span>
      ${btn('goal-edit', 'New goal', 'plus', 'primary')}</div>
      ${
        !items.length
          ? empty('flag', 'Choose a goal', 'Add a goal and break it into milestones you can check off.')
          : `<div class="rh-goals">${items
              .map((item) => {
                const { steps, id, done, target } = item;
                const n = steps.filter((s) => s.done).length,
                  percent = steps.length ? Math.round((100 * n) / steps.length) : done ? 100 : 0;
                const label = done
                  ? 'Reached'
                  : target
                    ? (target < api.date() ? 'Past target · ' : 'Target · ') + fmt(target, 'long')
                    : 'In progress';
                return section(
                  h(item.title),
                  `<p class="rh-meta">${label}</p>
          <div class="rh-progress"><progress value="${percent}" max="100" aria-label="Goal progress"></progress><b>${percent}%</b></div>
          ${
            steps.length
              ? `<p class="rh-meta">${n} of ${steps.length} milestones</p>` +
                steps
                  .map((s, i) =>
                    btn(
                      'step',
                      `<b>${s.done ? icon('check', 15) : ''}</b><span>${h(s.text)}</span>`,
                      '',
                      'rh-step',
                      `${idAttr(id)} ${val(i)} role="checkbox" aria-checked="${s.done}"`,
                    ),
                  )
                  .join('')
              : btn(
                  'step',
                  done ? 'Reopen goal' : 'Mark goal complete',
                  done ? 'undo' : 'check',
                  'secondary',
                  idAttr(id),
                )
          }`,
                  small('goal-edit', 'Edit ' + item.title, 'edit', idAttr(id)),
                );
              })
              .join('')}</div>`
      }
      </div>`;
    }
    let editing;
    function editor(kind, id) {
      const item = all(kind).find((row) => row.id === id);
      if (id && !item) return;
      editing = item;
      const isGoal = kind === 'goal',
        noun = isGoal ? 'goal' : 'habit';
      api.openDialog(
        'rh-edit',
        (item ? 'Edit ' : 'New ') + noun,
        `<form data-module="rh" data-kind="${kind}" ${idAttr(id || '')}>
        <label>${isGoal ? 'Goal' : 'Habit'} name<input name="title" value="${h(item?.title || '')}" required maxlength="120" pattern=".*\\S.*" placeholder="${isGoal ? 'Run a half marathon' : 'Take a walk'}"></label>
        ${
          isGoal
            ? `<label>Target date <span class="rh-inline">Optional</span><input name="target" type="date" min="0001-01-01" max="9999-12-31" value="${item?.target || ''}"></label>
        <label>Milestones <span class="rh-inline">One per line</span><textarea rows="5" name="steps" maxlength="20100" placeholder="Run 5 km&#10;Run 10 km&#10;Finish the race">${h(item?.steps.map((s) => s.text).join('\n') || '')}</textarea></label>`
            : ''
        }
        <div class="footer">${item ? btn('delete', 'Delete', 'trash', 'link danger', idAttr(item.id) + ' ' + val(kind)) : ''}<span class="space"></span>
        ${button('close', 'Cancel', '', 'secondary')}<button type="submit" class="primary">${item ? 'Save changes' : 'Add ' + noun}</button></div>
      </form>`,
        '[name=title]',
      );
    }
    async function submit(form) {
      const { kind, id } = form.dataset;
      const data = new FormData(form),
        name = data.get('title').trim();
      if (!name || !['goal', 'habit'].includes(kind)) return;
      if (id && JSON.stringify(all(kind).find((r) => r.id === id)) !== JSON.stringify(editing))
        throw new Error('This item changed. Close it and reopen to edit.');
      const item = { id: id || api.id(), title: name };
      if (kind === 'habit') item.days = editing?.days || [];
      else {
        const lines = data
          .get('steps')
          .split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean);
        if (lines.length > 100 || lines.some((x) => x.length > 200))
          throw new Error('Use up to 100 milestones, each 200 characters or fewer.');
        if (new Set(lines).size !== lines.length) throw new Error('Give each milestone a distinct name.');
        item.target = data.get('target');
        if (item.target && !M.isDate(item.target)) throw new Error('Choose a valid date.');
        item.steps = lines.map((text) => ({
          text,
          done: editing?.steps.find((s) => s.text === text)?.done || false,
        }));
        item.done = item.steps.length ? item.steps.every((s) => s.done) : editing?.done || false;
      }
      if (await api.put(kind + '_', item, kind === 'habit' ? 'Habit saved' : 'Goal saved'))
        api.closeDialog(true);
    }

    const measure = (value, k = metric) => (k === 'seconds' ? duration(value) : String(value));
    function summary(day, data) {
      const tasks = api.state().tasks.filter((t) => !t.deleted && t.completed === day);
      const values = totals(data, [day]);
      return `<div class="rh-summary"><h3>${fmt(day, 'long')}</h3>
        <p>${plural(values.tasks, 'task')} completed · ${duration(values.seconds)} focused · ${plural(values.habits, 'habit check-in')}</p></div>
        ${
          tasks.length
            ? `<ul class="rh-completions">${tasks
                .slice(0, 20)
                .map((t) => `<li>${icon('check', 15)}${h(t.title)}</li>`)
                .join('')}</ul>`
            : ''
        }
        ${tasks.length > 20 ? `<p class="rh-meta">Showing the first 20 completions.</p>` : ''}`;
    }
    function heatmap(data, today) {
      const first = M.addDays(week(today), -364);
      const dates = Array.from({ length: 53 * 7 }, (_, i) => M.addDays(first, i));
      const monthLabels = dates
        .map((d, i) =>
          i % 7 === 0 && Number(d.slice(8)) <= 7 && i < 357
            ? `<span style="grid-column:${i / 7 + 1}">${fmt(d, 'single')}</span>`
            : '',
        )
        .join('');
      const label = (d) => fmt(d, 'long') + ' · ' + plural(data.get(d)?.tasks || 0, 'task') + ' completed';
      const target = selected >= first && selected <= today ? selected : today;
      return `<div class="rh-mapview"><div class="rh-map">
        <div class="rh-months" aria-hidden="true">${monthLabels}</div>
        <div class="rh-weekdays" aria-hidden="true"><span>Mon</span><span>Wed</span><span>Fri</span><span>Sun</span></div>
        <div class="rh-grid" role="group" aria-label="Task completions over 53 weeks. Use arrow keys to explore days.">
          ${dates
            .map((d) =>
              d > today
                ? '<span></span>'
                : btn(
                    'heat',
                    '',
                    '',
                    'rh-square',
                    `${val(d)} data-level="${Math.min(4, data.get(d)?.tasks || 0)}" tabindex="${d === target ? '0' : '-1'}"
          aria-pressed="${d === selected}" aria-label="${label(d)}" title="${label(d)}"`,
                  ),
            )
            .join('')}
        </div></div></div>
        <div class="rh-legend" aria-hidden="true">0 tasks ${[0, 1, 2, 3, 4].map((level) => `<span class="rh-square" data-level="${level}"></span>`).join('')} 4+</div>`;
    }
    function insights() {
      const today = api.date(),
        anchor = reportAnchor || today;
      const days = period(anchor, monthly),
        previous = period(shift(anchor, -1, monthly), monthly);
      const logs = all('focuslog'),
        tasks = api.state().tasks,
        data = aggregate(tasks, all('habit'), logs);
      const chain = streak(
        [...data].filter(([, v]) => v.tasks).map(([d]) => d),
        today,
      );
      const total = totals(data, days),
        prior = totals(data, previous);
      const unit = monthly ? 'month' : 'week';
      const comparison = (k) => {
        const diff = total[k] - prior[k];
        return (
          (diff === 0 ? 'Same as' : (diff > 0 ? '+' : '−') + measure(Math.abs(diff), k) + ' vs') +
          ' previous ' +
          unit
        );
      };
      const maximum = Math.max(1, ...days.map((d) => data.get(d)?.[metric] || 0));
      const sessions = new Map();
      for (const row of logs)
        if (row.date >= days[0] && row.date <= days.at(-1))
          sessions.set(row.taskId, (sessions.get(row.taskId) || 0) + row.seconds);
      const lookup = new Map(tasks.map((t) => [t.id, t]));
      const detailDay = selected || (days.includes(today) ? today : days.at(-1));
      const reports = `<div class="rh-period"><div class="rh-switch">${choice('period', 'week', 'Weekly', unit)}${choice('period', 'month', 'Monthly', unit)}</div>
       ${navigation(days, 'report-date', monthly)}</div>`;
      const stats = `<div class="rh-stats">${Object.keys(names)
        .map((k) => stat(names[k], measure(total[k], k), comparison(k)))
        .join('')}
        ${stat('Current task streak', plural(chain.current, 'day'), 'All-time best · ' + plural(chain.best, 'day'))}</div>`;
      const bars = `<div class="rh-bars ${monthly ? 'rh-many' : ''}">${days
        .map((d, i) => {
          const count = data.get(d)?.[metric] || 0;
          const label = fmt(d, 'long') + ' · ' + names[metric] + ' · ' + measure(count);
          return btn(
            'bar',
            `<span class="rh-value">${count ? measure(count) : ''}</span><b style="height:${count ? Math.max(3, Math.round((100 * count) / maximum)) : 0}%"></b>
        <span class="rh-tick">${monthly ? i + 1 : fmt(d, 'weekday')}</span>`,
            '',
            'rh-bar',
            `${val(d)} aria-pressed="${d === detailDay}" title="${label}" aria-label="${monthly ? i + 1 : (count ? measure(count) + ' ' : '') + fmt(d, 'weekday')} · ${label}" ${disabled(d > today)}`,
          );
        })
        .join('')}</div>`;
      const metrics = `<label class="rh-metric"><select aria-label="Report metric" data-rh-metric>${Object.entries(
        names,
      )
        .map(([k, name]) => `<option value="${k}" ${k === metric ? 'selected' : ''}>${name}</option>`)
        .join('')}</select></label>`;
      return `<div class="rh-wrap"><div class="rh-tools">${reports}${btn('csv', 'Export CSV', 'download')}</div>
      ${stats}
      ${section(monthly ? 'Monthly report' : 'Weekly report', bars + `<div id="rh-summary">${summary(detailDay, data)}</div>`, metrics)}
      ${section('Completion history', heatmap(data, today), '<span class="rh-meta">53 weeks</span>')}
      ${
        sessions.size
          ? section(
              'Focus by task',
              [...sessions]
                .sort((a, b) => b[1] - a[1])
                .map(
                  ([
                    id,
                    seconds,
                  ]) => `<div class="rh-allocation"><span>${h(id ? lookup.get(id)?.title || 'Removed task' : 'Unassigned focus')}</span>
        <progress aria-label="Share of focus time" max="${total.seconds}" value="${seconds}"></progress><b>${duration(seconds)}</b></div>`,
                )
                .join(''),
            )
          : ''
      }
      </div>`;
    }
    function exportReport() {
      const days = period(reportAnchor || api.date(), monthly);
      const data = aggregate(api.state().tasks, all('habit'), all('focuslog'));
      const lines = ['Date,Tasks completed,Focus seconds,Habit check-ins'];
      for (const date of days) {
        const { tasks, seconds, habits } = totals(data, [date]);
        lines.push([date, tasks, seconds, habits].join(','));
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }),
      );
      a.download = 'dayfold-' + (monthly ? 'month' : 'week') + '-' + days[0] + '.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }

    let timer,
      key,
      interval,
      busy = false,
      retryAfter = 0,
      ownsScreen = false,
      quiet = false;
    const fresh = () => ({
      taskId: '',
      mode: 'work',
      minutes: 25,
      started: 0,
      saved: 0,
      token: '',
      rounds: 0,
    });
    function readTimer() {
      let value;
      try {
        value = JSON.parse(localStorage.getItem(key));
      } catch {
        return fresh();
      }
      if (
        !value ||
        typeof value.mode !== 'string' ||
        !Object.hasOwn(modes, value.mode) ||
        !Number.isInteger(value.minutes) ||
        value.minutes < 1 ||
        value.minutes > 180 ||
        typeof value.taskId !== 'string' ||
        !/^[a-zA-Z0-9_-]{0,128}$/.test(value.taskId) ||
        !Number.isSafeInteger(value.saved) ||
        value.saved < 0 ||
        value.saved >= limit(value) ||
        !Number.isSafeInteger(value.started) ||
        value.started < 0 ||
        value.started > Date.now() + 60000 ||
        (value.started && !validId(value.token)) ||
        !Number.isSafeInteger(value.rounds) ||
        value.rounds < 0
      )
        return fresh();
      return value;
    }
    function syncScope() {
      const current = api.scope() + '.focus.v1';
      if (key === current) return;
      key = current;
      timer = readTimer();
    }
    function store(next) {
      localStorage.setItem(key, JSON.stringify(next));
      timer = next;
      retryAfter = 0;
      if (api.view() === 'focus') api.render();
      else refresh();
      if (modal.open && modal.classList.contains('rh-full')) expand();
    }
    function reset() {
      clearInterval(interval);
      interval = key = timer = editing = habitAnchor = reportAnchor = selected = null;
      busy = monthly = false;
      quiet = false;
      metric = 'tasks';
      retryAfter = 0;
    }
    function timeText(t, n) {
      return digital(t.mode === 'watch' ? n : limit(t) - n);
    }
    function paintClock(clock, text) {
      clock.textContent = text;
      clock.classList.toggle('rh-hours', text.length > 5);
    }
    function tick() {
      if (!timer || busy || !timer.started || !api.state() || key !== api.scope() + '.focus.v1') return;
      const n = elapsed(timer, Date.now());
      for (const clock of document.querySelectorAll('[data-rh-count]'))
        paintClock(clock, timeText(timer, n));
      for (const ring of document.querySelectorAll('[data-rh-ring]'))
        ring.setAttribute('stroke-dasharray', sweep(timer, n) + ' 100');
      const current = timer.taskId && task(timer.taskId);
      const noLongerActive = timer.taskId && (!current || current.completed || current.deleted);
      if ((n >= limit(timer) || noLongerActive) && Date.now() >= retryAfter) {
        retryAfter = Date.now() + 60000;
        settle(noLongerActive ? 'clear' : 'finish').catch(api.report);
      }
    }
    function refresh() {
      if (!api.state()) return;
      syncScope();
      if (!timer.started && timer.taskId) {
        const current = task(timer.taskId);
        if (!current || current.deleted || current.completed) {
          timer = { ...timer, taskId: '', saved: 0 };
          try {
            localStorage.setItem(key, JSON.stringify(timer));
          } catch (error) {
            api.report(error);
          }
        }
      }
      if (timer.started && !interval) interval = setInterval(tick, 500);
      if (!timer.started && interval) {
        clearInterval(interval);
        interval = null;
      }
      const map = main.querySelector('.rh-mapview');
      if (map) {
        const cell = map.querySelector('[tabindex="0"]');
        map.scrollLeft = cell
          ? cell.getBoundingClientRect().left - map.getBoundingClientRect().left - map.clientWidth / 2
          : map.scrollWidth;
      }
    }
    window.addEventListener('storage', (e) => {
      if (!key || e.key !== key || !api.state()) return;
      timer = readTimer();
      refresh();
      if (api.view() === 'focus') api.render();
      if (modal.open && modal.classList.contains('rh-full')) expand();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) tick();
    });

    // started is a wall-clock timestamp. Reopening a sleeping tab never extends
    // a Pomodoro. Pauses and finishes commit only the unrecorded portion.
    async function settle(reason) {
      if (busy) return false;
      const current = timer,
        scope = key,
        n = elapsed(current, Date.now()),
        delta = n - current.saved;
      busy = true;
      try {
        if (working(current.mode) && delta > 0) {
          const saved = await api.update((state) =>
            scope === api.scope() + '.focus.v1' ? logTime(state, current, delta) : state,
          );
          if (timer !== current || key !== scope) return false;
          if (!saved && !Object.hasOwn(api.state()?.settings || {}, 'focuslog_' + current.token + '_0'))
            return false;
        }
        let next = { ...current, started: 0, token: '', saved: n };
        const finished = n >= limit(current);
        if (reason === 'clear' || reason === 'reset' || reason === 'finish' || finished) next.saved = 0;
        if (reason === 'clear') next.taskId = '';
        if (finished && reason !== 'reset' && reason !== 'clear') {
          if (current.mode === 'work') {
            next.rounds = (current.rounds + 1) % 4;
            next.mode = next.rounds ? 'short' : 'long';
          } else next.mode = 'work';
        }
        store(next);
        if (finished) api.notify(working(current.mode) ? 'Focus session complete' : 'Break complete');
        else if (delta > 0 && working(current.mode)) api.notify(duration(delta) + ' of focus saved');
        return true;
      } finally {
        busy = false;
      }
    }
    function sweep(t, n) {
      return t.mode === 'watch' ? (n % 3600) / 36 : 100 - (100 * n) / limit(t);
    }
    function clockMarkup(full) {
      const n = elapsed(timer, Date.now()),
        running = !!timer.started,
        locked = running || timer.saved > 0;
      const active = timer.taskId && task(timer.taskId);
      const work = working(timer.mode),
        params = disabled(locked);
      const select = !full
        ? `<label class="rh-picker">Task
        <select data-rh-task${params}><option value="">Unassigned focus</option>
         ${api
           .state()
           .tasks.filter((t) => !t.deleted && !t.completed)
           .map(
             (t) =>
               `<option value="${h(t.id)}" ${active?.id === t.id ? 'selected' : ''}>${h(t.title)}</option>`,
           )
           .join('')}</select>
        </label>`
        : '';
      const options = !full
        ? `<div class="rh-modes">${Object.entries(modes)
            .map(([k, name]) =>
              btn('mode', name, '', 'rh-segment', `${val(k)} aria-pressed="${timer.mode === k}"${params}`),
            )
            .join('')}</div>`
        : '';
      const single = !!(active && full && quiet);
      return `<section class="rh-focus ${work ? '' : 'rh-break'}${single ? ' rh-single' : ''}">
      ${!full ? `<div class="rh-tools">${select}${btn('full', 'Full screen', '', 'secondary')}</div>` : ''}
      <div class="rh-center">${options}
      ${active && full ? btn('quiet', single ? 'Show timer' : 'Hide timer', 'clock', 'quiet', 'aria-pressed="' + single + '"') : ''}
      ${active && full ? `<h2>${h(active.title)}</h2>` : ''}
      ${single && active.notes ? `<p class="rh-notes">${h(active.notes)}</p>` : ''}
      <div class="rh-clock">
        <svg aria-hidden="true" viewBox="0 0 220 220"><circle cx="110" cy="110" r="103" />
          <circle cx="110" cy="110" r="103" data-rh-ring pathLength="100" stroke-dasharray="${sweep(timer, n)} 100" transform="rotate(-90 110 110)" /></svg>
        <span class="rh-phase">${modes[timer.mode]}</span>
        <strong role="timer" class="${timeText(timer, n).length > 5 ? 'rh-hours' : ''}" data-rh-count>${timeText(timer, n)}</strong>
        <span class="rh-status" role="status">${running ? 'Running' : timer.saved ? 'Paused' : work ? 'Ready to focus' : 'Ready to rest'}</span>
      </div>
      <div class="rh-actions">
      ${btn('start', running ? 'Pause' : timer.saved ? 'Resume' : 'Start', '', 'primary')}
      ${btn('finish', work ? 'Finish' : 'End break', '', 'secondary', disabled(!locked && work))}
      ${small('reset', 'Reset timer', 'undo', disabled(!locked))}
      </div>
      ${!full && timer.mode === 'work' ? `<label class="rh-minutes">Focus length <input type="number" data-rh-minutes min="1" max="180" step="1" value="${timer.minutes}"${params}> min</label>` : ''}
      ${timer.mode === 'watch' ? '<p class="rh-meta">Stops after 24 hours</p>' : ''}
      ${timer.mode !== 'watch' ? `<div class="rh-rounds" aria-label="${timer.rounds} of 4 Pomodoros complete">${[0, 1, 2, 3].map((i) => `<i class="${i < timer.rounds ? 'rh-done' : ''}"></i>`).join('')}<span>${timer.rounds} of 4 before a long break</span></div>` : ''}
      ${
        active && !active.completed && !active.deleted
          ? `<div class="rh-current">
        ${!full ? `<h2>${h(active.title)}</h2>` : ''}
        ${!single ? `<p class="rh-meta">${duration(active.spent || 0)} logged${active.estimate ? ' · ' + duration(active.estimate * 60) + ' estimated' : ''}</p>` : ''}
        ${active.checklist
          .map((line, i) =>
            btn(
              'subtask',
              `<b>${line.done ? icon('check', 15) : ''}</b><span>${h(line.text)}</span>`,
              '',
              'rh-step',
              `${idAttr(active.id)} ${val(i)} role="checkbox" aria-checked="${line.done}"`,
            ),
          )
          .join('')}
        ${btn('complete', 'Complete task', 'check', 'link', idAttr(active.id))}
      </div>`
          : ''
      }
      </div></section>`;
    }
    function expand() {
      api.openDialog(
        'rh-full',
        'Focus',
        clockMarkup(true),
        quiet ? '[data-action=rh-quiet]' : '[data-action=rh-start]',
      );
    }
    let enteringScreen = false;
    async function fullscreen() {
      if (enteringScreen) return;
      const scope = api.scope();
      const root = document.documentElement;
      if (!document.fullscreenElement && root.requestFullscreen) {
        enteringScreen = true;
        try {
          // WebKit can place the fullscreen root above an already open dialog.
          // Add the dialog to the top layer after the transition finishes.
          await root.requestFullscreen();
          ownsScreen = document.fullscreenElement === root;
        } catch {
          // The dialog still fills the viewport when fullscreen is unavailable.
        } finally {
          enteringScreen = false;
        }
      }
      if (api.scope() !== scope || api.view() !== 'focus' || !timer || modal.open) {
        exitScreen();
        return;
      }
      quiet = false;
      expand();
    }
    function exitScreen() {
      if (!ownsScreen) return;
      ownsScreen = false;
      if (document.fullscreenElement === document.documentElement)
        document.exitFullscreen().catch(() => {});
    }
    modal.addEventListener('close', exitScreen);
    document.addEventListener('fullscreenchange', () => {
      if (ownsScreen && !document.fullscreenElement) {
        ownsScreen = false;
        if (modal.open && modal.classList.contains('rh-full')) api.closeDialog(true);
      }
    });
    async function focus(id) {
      syncScope();
      if (!task(id) || task(id).deleted || task(id).completed) return;
      if (timer.taskId !== id || !working(timer.mode)) {
        if (timer.started || timer.saved) {
          if (!confirm('End the current session and switch tasks? Elapsed work will be saved.')) return;
          if (!(await settle('reset'))) return;
        }
        store({ ...timer, taskId: id, mode: 'work' });
      }
      api.go('focus');
      fullscreen();
    }
    function focusView() {
      syncScope();
      const tracked = all('focuslog').filter((row) => row.date === api.date());
      const seconds = tracked.reduce((sum, row) => sum + row.seconds, 0);
      const byId = new Map();
      for (const row of tracked) byId.set(row.taskId, (byId.get(row.taskId) || 0) + row.seconds);
      const summary = section(
        'Today’s focus',
        [...byId]
          .sort((a, b) => b[1] - a[1])
          .map(
            ([id, n]) =>
              `<div class="rh-tracked"><span>${id ? h(task(id)?.title || 'Removed task') : 'Unassigned focus'}</span><b>${duration(n)}</b></div>`,
          )
          .join('') ||
          '<p class="rh-meta">Your time is logged when you pause or finish. Breaks don’t count.</p>',
        `<strong class="rh-total">${duration(seconds)}</strong>`,
      );
      return `<div class="rh-wrap rh-focus-layout">${clockMarkup(false)}${summary}</div>`;
    }

    main.addEventListener('change', (e) => {
      const el = e.target;
      try {
        if (el.matches('[data-rh-task]') && !timer.started && !timer.saved)
          store({ ...timer, taskId: el.value });
        if (el.matches('[data-rh-minutes]') && !timer.started && !timer.saved) {
          const minutes = Number(el.value);
          if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
            el.value = timer.minutes;
            api.notify('Choose between 1 and 180 whole minutes.');
          } else {
            // Keep the Start button mounted while the numeric field loses focus.
            timer = { ...timer, minutes };
            localStorage.setItem(key, JSON.stringify(timer));
            paintClock(main.querySelector('[data-rh-count]'), digital(limit(timer)));
          }
        }
        if (el.matches('[data-rh-metric]') && Object.hasOwn(names, el.value)) {
          metric = el.value;
          api.render();
          main.querySelector('[data-rh-metric]')?.focus({ preventScroll: true });
        }
      } catch (error) {
        api.report(error);
      }
    });
    main.addEventListener('keydown', (e) => {
      if (!e.target.matches('[data-action=rh-heat]')) return;
      const offset = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!offset) return;
      e.preventDefault();
      const day = M.addDays(e.target.dataset.value, offset);
      const next = main.querySelector(`[data-action=rh-heat][data-value="${day}"]`);
      if (next) {
        e.target.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
      }
    });
    async function action(el) {
      const { id, value } = el.dataset,
        act = el.dataset.action.slice(3);
      if (act === 'habit-date' || act === 'report-date') {
        const report = act === 'report-date',
          anchor = report ? reportAnchor : habitAnchor;
        const next = value === '0' ? null : shift(anchor || api.date(), Number(value), report && monthly);
        if (report) {
          reportAnchor = next;
          selected = null;
        } else habitAnchor = next;
        api.render();
      } else if (act === 'period') {
        monthly = value === 'month';
        reportAnchor = null;
        selected = null;
        api.render();
      } else if (act === 'csv') exportReport();
      else if (act === 'heat' || act === 'bar') {
        selected = value;
        reportAnchor = value;
        api.render();
        const active = main.querySelector(`[data-action="rh-${act}"][data-value="${value}"]`);
        active?.focus({ preventScroll: true });
      } else if (act === 'habit-edit' || act === 'goal-edit') editor(act.split('-')[0], id);
      else if (act === 'delete' && ['goal', 'habit'].includes(value)) {
        if (
          confirm('Delete this ' + value + ' and its history?') &&
          (await api.remove(value + '_', id, 'Removed ' + value))
        )
          api.closeDialog(true);
      } else if (act === 'checkin') {
        const item = all('habit').find((h) => h.id === id);
        if (!item || !M.isDate(value) || value > api.date()) return;
        const done = item.days.includes(value);
        item.days = done ? item.days.filter((d) => d !== value) : [...item.days, value].sort();
        await api.put('habit_', item, done ? 'Check-in removed' : 'Habit checked in');
      } else if (act === 'step') {
        const item = all('goal').find((g) => g.id === id);
        if (!item) return;
        if (item.steps.length) {
          const step = item.steps[Number(value)];
          if (!step) return;
          step.done = !step.done;
          item.done = item.steps.every((s) => s.done);
        } else item.done = !item.done;
        await api.put('goal_', item, item.done ? 'Goal reached' : 'Progress updated');
      } else if (!busy && timer) {
        if (act === 'mode' && !timer.started && !timer.saved && Object.hasOwn(modes, value))
          store({ ...timer, mode: value });
        if (act === 'full') fullscreen();
        if (act === 'quiet' && modal.open && modal.classList.contains('rh-full')) {
          quiet = !quiet;
          expand();
        }
        if (act === 'start') {
          if (timer.started) await settle('pause');
          else store({ ...timer, token: api.id(), started: Date.now() });
        }
        if (act === 'reset') {
          if (
            working(timer.mode) &&
            elapsed(timer, Date.now()) > timer.saved &&
            !confirm(
              'Reset the timer and discard work since you last started it? Previously logged time will stay.',
            )
          )
            return;
          store({ ...timer, saved: 0, started: 0, token: '' });
        }
        if (act === 'finish') {
          if (!working(timer.mode)) store({ ...timer, mode: 'work', saved: 0, started: 0, token: '' });
          else await settle(act);
        }
        if (act === 'subtask' && task(id)?.checklist[Number(value)]) {
          await api.update((state) => ({
            ...state,
            tasks: state.tasks.map((t) =>
              t.id === id
                ? {
                    ...t,
                    sample: false,
                    checklist: t.checklist.map((line, i) =>
                      i === Number(value) ? { ...line, done: !line.done } : line,
                    ),
                  }
                : t,
            ),
          }));
          if (modal.open && modal.classList.contains('rh-full')) expand();
        }
        if (act === 'complete' && task(id) && !task(id).completed && !task(id).deleted) {
          if (api.blocked(task(id))) return api.notify('Complete the prerequisites first.');
          if (!(await settle('clear'))) return;
          if (modal.open) api.closeDialog(true);
          await api.toggle(id);
        }
      }
    }
    function render(view) {
      return { habits, goals, insights, focus: focusView }[view]?.() || '';
    }
    return { action, render, refresh, reset, focus, submit };
  }
  const api = Object.freeze({
    create,
    week,
    period,
    shift,
    streak,
    records,
    splitTime,
    elapsed,
    logTime,
    aggregate,
    totals,
    duration,
    digital,
  });
  globalThis.DayRhythm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
