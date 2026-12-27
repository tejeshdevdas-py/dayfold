/* Workspace commands, reusable plans and the extended task editor. */
(() => {
  'use strict';
  const M = globalThis.DayModel;
  const labels = { auto: 'Automatic', high: 'High', normal: 'Normal', low: 'Low' };
  const stageLabels = { todo: 'To do', doing: 'In progress', waiting: 'Waiting' };
  const areas = {
    '': 'Automatic',
    do: 'Do first',
    plan: 'Schedule',
    delegate: 'Delegate',
    defer: 'Defer',
  };
  function markdown(raw, escape) {
    // Emit a small set of known elements. Never interpret raw HTML or remote images.
    const text = (line) => {
      let result = '',
        start = 0;
      const tokens =
        /\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)<>]{1,2048})\)/g;
      for (const m of line.matchAll(tokens)) {
        result += escape(line.slice(start, m.index));
        if (m[1]) result += '<code>' + escape(m[1]) + '</code>';
        if (m[2]) result += '<strong>' + escape(m[2]) + '</strong>';
        if (m[3]) result += '<em>' + escape(m[3]) + '</em>';
        if (m[4])
          result +=
            '<a rel="noopener noreferrer" target="_blank" href="' +
            escape(m[5]) +
            '">' +
            escape(m[4]) +
            '</a>';
        start = m.index + m[0].length;
      }
      return result + escape(line.slice(start));
    };
    let code = false,
      list = false,
      out = '';
    for (const line of raw.split(/\r?\n/)) {
      const bullet = !code && /^[-*] /.test(line);
      if (list && !bullet) {
        out += '</ul>';
        list = false;
      }
      if (line.startsWith('```')) {
        out += code ? '</code></pre>' : '<pre><code>';
        code = !code;
        continue;
      }
      if (code) {
        out += escape(line) + '\n';
        continue;
      }
      if (bullet) {
        if (!list) out += '<ul>';
        list = true;
        out += '<li>' + text(line.slice(2)) + '</li>';
        continue;
      }
      if (/^#{1,3} /.test(line)) out += '<h3>' + text(line.replace(/^#+ /, '')) + '</h3>';
      else out += '<div>' + (text(line) || '<br>') + '</div>';
    }
    return out + (list ? '</ul>' : '') + (code ? '</code></pre>' : '');
  }
  function matchesSmart(task, rule, date, priority, blocked) {
    if (task.deleted || task.completed) return false;
    const { query, tag, project, rank, period, stage } = rule;
    if (
      query &&
      ![task.title, task.notes, ...task.tags].some((field) =>
        field.toLowerCase().includes(query.toLowerCase()),
      )
    )
      return false;
    if (
      (tag && !task.tags.includes(tag)) ||
      (project && task.projectId !== project) ||
      (rank && priority(task, date) !== rank) ||
      (stage && task.stage !== stage)
    )
      return false;
    const event = [task.when, task.deadline].filter(M.isDate).sort()[0];
    switch (period) {
      case 'today':
        return !!event && event <= date;
      case 'soon':
        return !!event && event >= date && event <= M.addDays(date, 6);
      case 'overdue':
        return !!event && event < date;
      case 'unscheduled':
        return !event;
      case 'blocked':
        return blocked(task);
      case 'ready':
        return !blocked(task);
      default:
        return true;
    }
  }
  function makeProject(series, title, date) {
    if (!Array.isArray(series.tasks) || !series.tasks.length || series.tasks.length > 1000)
      throw new Error('Invalid template.');
    const project = { id: M.newId(), name: title, color: series.color, sample: false };
    const ids = new Map(series.tasks.map((t) => [t.id, M.newId()]));
    const tasks = series.tasks.map((t) => {
      const shift = (value) => (Number.isSafeInteger(value) ? M.addDays(date, value) : '');
      const when = shift(t.start) || 'anytime';
      return M.task({
        id: ids.get(t.id),
        title: t.title,
        notes: t.notes,
        tags: t.tags,
        projectId: project.id,
        estimate: t.estimate,
        priority: t.priority,
        checklist: t.checklist.map((text) => ({ text, done: false })),
        depends: (t.depends || []).filter((key) => ids.has(key)).map((key) => ids.get(key)),
        when,
        deadline: shift(t.due),
        time: t.time || '',
        evening: !!t.evening,
        repeat: t.repeat || 'none',
        cycle: t.cycle ? { ...t.cycle, until: shift(t.cycle.until) } : null,
      });
    });
    return { project, tasks };
  }
  function templateFrom(state, p, name) {
    const projectTasks = new Map(
      state.tasks.filter((t) => t.projectId === p.id && !t.deleted).map((t) => [t.id, t]),
    );
    // One template entry per active recurrence chain. Historical completions
    // must not restart parallel series, or move the template's start date.
    const source = [...projectTasks.values()].filter((t) => !t.nextId);
    function latest(key) {
      const seen = new Set();
      while (projectTasks.get(key)?.nextId && !seen.has(key)) {
        seen.add(key);
        key = projectTasks.get(key).nextId;
      }
      return key;
    }
    if (!source.length || source.length > 1000)
      throw new Error('Choose a project with 1 to 1,000 tasks.');
    const first = source
      .flatMap((t) => [t.when, t.deadline])
      .filter(M.isDate)
      .sort()[0];
    const offset = (d) => (M.isDate(d) ? (Date.parse(d) - Date.parse(first)) / 86400000 : null);
    return {
      id: M.newId(),
      name,
      color: p.color,
      tasks: source.map((t) => ({
        id: t.id,
        title: t.title,
        notes: t.notes,
        tags: t.tags,
        estimate: t.estimate,
        priority: t.priority,
        checklist: t.checklist.map((c) => c.text),
        depends: t.depends.map(latest).filter((id) => id !== t.id && projectTasks.has(id)),
        start: offset(t.when),
        due: offset(t.deadline),
        time: t.time,
        evening: t.evening,
        repeat: t.repeat,
        cycle: t.cycle ? { ...t.cycle, until: offset(t.cycle.until) } : null,
      })),
    };
  }
  const examples = [
    [
      'launch',
      'Product launch',
      '#7658d6',
      [
        ['Set the launch goal', 'Identify the audience', 'Choose a success measure'],
        ['Prepare the release', 'Check the build', 'Write release notes'],
        ['Launch and review', 'Publish the release', 'Collect feedback'],
      ],
    ],
    [
      'trip',
      'Weekend getaway',
      '#148869',
      [
        ['Plan the trip', 'Check transport', 'Book a stay'],
        ['Pack a bag', 'Weather check', 'Tickets and ID'],
        ['Leave for the weekend', 'Lock up', 'Check the route'],
      ],
    ],
    [
      'review',
      'Weekly reset',
      '#3773df',
      [
        ['Clear the inbox', 'File loose notes', 'Schedule replies'],
        ['Review the week', 'Log wins', 'Move unfinished work'],
        ['Choose three priorities', 'Block focus time', 'Share the plan'],
      ],
    ],
  ].map(([id, name, color, rows]) => ({
    id,
    name,
    color,
    builtin: true,
    tasks: rows.map(([title, ...checklist], i) => ({
      id: String(i),
      title,
      checklist,
      start: i,
      estimate: 30,
    })),
  }));
  function create(api) {
    const {
      main,
      modal,
      h,
      button,
      ib,
      checked,
      option,
      state,
      view,
      date,
      openDialog,
      closeDialog,
      notify,
      update,
      put,
      remove,
      records,
    } = api;
    const $ = (s) => modal.querySelector(s);
    const mini = (act, text, art = '', cls = 'secondary', args = '') =>
      button('st-' + act, text, art, cls, args);
    const pick = (name, title, options, selected) =>
      '<label>' +
      h(title) +
      '<select name="' +
      name +
      '">' +
      Object.entries(options)
        .map(([v, n]) => option(v, n, selected))
        .join('') +
      '</select></label>';
    const projectOptions = (label, selected) =>
      option('', label, selected) +
      state()
        .projects.map((p) => option(p.id, p.name, selected))
        .join('');
    const footer = (submit, other = '') =>
      `<div class="footer">${other}<span class="space"></span>${button('close', 'Cancel', '', 'secondary')}<button type="submit" class="primary">${h(submit)}</button></div>`;
    const form = (id, title, body, save, focus, other = '') =>
      openDialog(
        'st-form',
        title,
        `<form data-module="st" id="${id}" autocomplete="off">${body}${footer(save, other)}</form>`,
        focus,
      );
    const finish = async (action, after) => {
      const prev = $('form');
      if ((await action) && prev?.isConnected) {
        closeDialog(true);
        after?.();
      }
    };
    const info = (text) => '<p class="st-tip">' + h(text) + '</p>';
    const score = (t) => ({ high: 1, normal: 2, low: 3 })[DayAssistant.priority(t, date())] || 2;
    const smartLists = () =>
      records('smart_')
        .filter(
          (r) =>
            typeof r.name === 'string' &&
            ['tag', 'project', 'query', 'rank', 'period', 'stage'].every(
              (k) => typeof r[k] === 'string',
            ),
        )
        .sort((a, b) => a.name.localeCompare(b.name));
    function matches(id) {
      const rule = smartLists().find((r) => r.id === id);
      return rule
        ? state().tasks.filter((t) => matchesSmart(t, rule, date(), DayAssistant.priority, api.blocked))
        : [];
    }
    function smart(id) {
      const chosen = smartLists().find((q) => q.id === id) || {
        project: view().startsWith('project:') ? view().slice(8) : '',
        tag: view().startsWith('tag:') ? view().slice(4) : api.filter?.() || '',
      };
      form(
        'st-smart',
        id ? 'Edit smart list' : 'New smart list',
        `
      <input type="hidden" name="key" value="${h(id || '')}">
      <label>List name<input name="label" maxlength="64" required value="${h(chosen.name)}" placeholder="Urgent errands"></label>
      <label>Search task, notes or tags<input name="query" maxlength="180" value="${h(chosen.query)}"></label>
      <div class="st-grid">
        <label>Project<select name="project">${projectOptions('Any project', chosen.project)}</select></label>
        <label>Tag<select name="tag">${
          option('', 'Any tag', chosen.tag) +
          api
            .tags()
            .map((t) => option(t, t, chosen.tag))
            .join('')
        }</select></label>
        ${pick('rank', 'Priority', { '': 'Any', high: 'High', normal: 'Normal', low: 'Low' }, chosen.rank)}
        ${pick('stage', 'Stage', { '': 'Any', ...stageLabels }, chosen.stage)}
      </div>
      ${pick('period', 'Availability', { '': 'All open tasks', today: 'Today and overdue', soon: 'Next seven days', overdue: 'Overdue', unscheduled: 'Unscheduled', blocked: 'Blocked', ready: 'No open prerequisites' }, chosen.period)}
      ${info('The list updates as tasks change. Each task must match every filter.')}`,
        'Save list',
        '[name=label]',
        id ? ib('st-delete-smart', 'Delete smart list', 'trash', 'data-id="' + h(id) + '"') : '',
      );
    }
    const media = matchMedia('(prefers-color-scheme: dark)');
    const options = { auto: 'Use system setting', light: 'Light', dark: 'Dark' };
    const accents = {
      blue: 'Ocean blue',
      iris: 'Iris purple',
      teal: 'Evergreen',
      rose: 'Wild rose',
      amber: 'Terracotta',
    };
    function theme() {
      const settings = state()?.settings || {};
      const dark = settings.theme === 'dark' || (settings.theme !== 'light' && media.matches);
      const root = document.documentElement;
      root.dataset.theme = dark ? 'dark' : 'light';
      root.dataset.accent = Object.hasOwn(accents, settings.accent) ? settings.accent : 'blue';
      document.querySelector('meta[name=theme-color]').content = dark ? '#191c24' : '#ffffff';
    }
    media.addEventListener('change', theme);
    const visibleKeys = Object.keys(api.labels).filter((k) => !['today', 'inbox', 'trash'].includes(k));
    const hidden = (key) => visibleKeys.includes(key) && state().settings['hide_' + key] === true;
    function appearance() {
      const settings = state().settings;
      form(
        'st-appearance',
        'Customize Dayfold',
        '<div class="st-grid">' +
          pick('theme', 'Appearance', options, settings.theme || 'auto') +
          pick('accent', 'Accent', accents, settings.accent || 'blue') +
          '</div>' +
          '<fieldset><legend>Show in sidebar</legend><div class="st-grid sidebar-choices">' +
          visibleKeys
            .map(
              (k) =>
                `<label><input type="checkbox" name="visible" value="${k}"${checked(!hidden(k))}>${h(api.labels[k])}</label>`,
            )
            .join('') +
          '</div></fieldset>' +
          info('You can still open hidden views from the command palette.'),
        'Apply',
        '[name=theme]',
      );
    }
    function capture() {
      form(
        'st-capture',
        'Quick capture',
        `<label>What needs doing?<input type="text" name="line" maxlength="500" required placeholder="Call John tomorrow at 5pm"></label>
    ${api.scheduling.voice()}
    <div id="st-parsed" aria-live="polite"></div>${info('Try “Review every other Monday at 9am”, #tag, !high or ~30m. Use Review for notes and other options.')}`,
        'Add task',
        '[name=line]',
        mini('review', 'Review', '', 'link'),
      );
      previewCapture();
    }
    function parsed() {
      const input = $('[name=line]').value.trim();
      const item = DayAssistant.parse(input, date());
      const fields = { when: 'inbox', ...item };
      if (!item.when && view().startsWith('project:')) fields.when = 'anytime';
      if (view().startsWith('project:')) fields.projectId = view().slice(8);
      return M.task(fields);
    }
    function previewCapture() {
      const preview = $('#st-parsed');
      if (!$('[name=line]').value.trim()) {
        preview.innerHTML = '';
        return;
      }
      try {
        const t = parsed();
        const specs = [
          DayLanguage.t(api.labels[t.when] || t.when),
          t.time,
          t.deadline && 'Due ' + t.deadline,
          t.repeat !== 'none' && DayAssistant.repeatLabel(t),
          t.estimate && t.estimate + ' min',
          t.priority !== 'auto' && t.priority,
          t.evening && 'Evening',
          ...t.tags.map((s) => '#' + s),
        ];
        preview.innerHTML =
          '<strong>' +
          h(t.title || 'Enter a title') +
          '</strong><div>' +
          specs
            .filter(Boolean)
            .map((s) => '<span>' + h(s) + '</span>')
            .join('') +
          '</div>';
      } catch (e) {
        preview.textContent = e.message;
      }
    }
    // Ordinary task titles stay literal. Offer a one-click interpretation when
    // the user has entered a schedule, and never apply it without a click.
    function suggest(input) {
      const region = $('#st-suggestion');
      if (!region) return;
      const t = DayAssistant.parse(input.value, date());
      const summary = [
        t.when,
        t.time,
        t.deadline && 'due ' + t.deadline,
        t.repeat && DayAssistant.repeatLabel(t),
        t.estimate && t.estimate + ' min',
        t.priority,
        ...(t.tags || []).map((x) => '#' + x),
      ].filter(Boolean);
      region.innerHTML = summary.length
        ? mini('parse-title', 'Apply ' + h(summary.join(' · ')), 'spark', 'link')
        : '';
    }
    function applyTitle() {
      const form = $('#task-form'),
        f = form.elements,
        t = DayAssistant.parse(f.title.value, date());
      f.title.value = t.title;
      if (t.when) {
        f.day.value = t.when;
        f.when.value =
          t.when === date() ? 'today' : t.when === M.addDays(date(), 1) ? 'tomorrow' : 'date';
        f.evening.checked = !!t.evening;
      }
      for (const key of ['priority', 'time', 'estimate', 'repeat', 'deadline'])
        if (t[key] != null) f.namedItem(key).value = String(t[key]);
      if (t.repeat) api.scheduling.applyCycle(t);
      if (t.tags)
        f.tags.value = [
          ...new Set([
            ...f.tags.value
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            ...t.tags,
          ]),
        ].join(', ');
      f.when.dispatchEvent(new Event('change', { bubbles: true }));
      $('#st-suggestion').replaceChildren();
      f.title.focus();
    }
    let commandSet = [];
    function commands() {
      openDialog(
        'commands',
        'Command palette',
        `<input type="search" aria-label="Find a command" id="st-command" placeholder="Type a command or view…" autocomplete="off"><div id="st-results"></div>`,
        '#st-command',
      );
      commandResults('');
    }
    function commandResults(value) {
      const list = [
        ['Quick capture', 'bolt', 'st-capture', 'Q'],
        ['Location reminders', 'bell', 'sc-devices'],
        ['New task', 'plus', 'new', 'N'],
        ['Search tasks', 'search', 'search', 'Ctrl K'],
        ...Object.keys(api.labels).map((key) => [
          api.labels[key],
          api.tools[key]?.[1] || 'list',
          'go',
          '',
          { view: key },
        ]),
        ['New project', 'project', 'project'],
        ['New smart list', 'sliders', 'st-smart'],
        ['Customize Dayfold', 'gear', 'st-appearance'],
        ['Settings and backups', 'gear', 'settings'],
        ['Keyboard shortcuts', 'help', 'help', '?'],
        ...state().projects.map((p) => [
          p.name,
          'project',
          'go',
          'Project',
          { view: 'project:' + p.id },
        ]),
        ...smartLists().map((r) => [r.name, 'sliders', 'go', 'Smart list', { view: 'smart:' + r.id }]),
      ];
      const query = value.trim().toLocaleLowerCase();
      commandSet = list.flatMap((row) => {
        const label = row[4]?.view?.includes(':') ? row[0] : DayLanguage.t(row[0]);
        return [label, row[0]].some((text) => text.toLocaleLowerCase().includes(query))
          ? [[label, ...row.slice(1)]]
          : [];
      });
      $('#st-results').innerHTML =
        commandSet
          .map(([label, art, action, key], i) =>
            mini(
              'execute',
              '<span class="truncate">' +
                h(label) +
                '</span>' +
                (key ? '<kbd>' + h(key) + '</kbd>' : ''),
              art,
              'menu-item',
              'data-index="' + i + '"',
            ),
          )
          .join('') || info('No matching command.');
    }

    let editFiles = [],
      originalFiles,
      reading = false;
    function beginEdit(task) {
      editFiles = originalFiles = task.files;
      reading = false;
    }
    function notesBar(t) {
      return `<div class="st-markdown" hidden></div><div class="st-notes-bar">
      ${mini('preview', 'Preview Markdown', 'note', 'link')}<input type="file" id="st-file" multiple hidden>
      ${mini('attach', 'Attach file', 'clip', 'link', 'title="Up to 12 files per task · 512 KB per file · 1.5 MB per planner"')}</div><div id="st-files">${fileRows()}</div>`;
    }
    function fileRows() {
      return editFiles
        .map(
          (file, i) => `<div class="st-file">
      ${mini('download', '<span class="truncate">' + h(file.name) + '</span>', 'download', 'link', 'data-index="' + i + '"')}
      <small>${Math.ceil(file.size / 1024)} KB</small>
      ${ib('st-detach', 'Remove ' + file.name, 'close', 'data-index="' + i + '"')}</div>`,
        )
        .join('');
    }
    const fileSize = (files) => files.reduce((n, f) => n + f.size, 0);
    async function attach(input) {
      const files = [...input.files];
      input.value = '';
      if (!files.length || reading) return;
      if (editFiles.length + files.length > 12 || files.some((f) => f.size > M.fileLimit))
        throw new Error('Use up to 12 files, each 512 KB or smaller.');
      if (fileSize(editFiles) + fileSize(files) > M.plannerFileLimit)
        throw new Error('The planner holds up to 1.5 MB of attachments.');
      reading = true;
      try {
        const data = await Promise.all(
          files.map(async (file) => {
            const bytes = new Uint8Array(await file.arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.length; i += 8192)
              binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            return { name: file.name, size: file.size, data: btoa(binary) };
          }),
        );
        if (!input.isConnected) return;
        editFiles = editFiles.concat(data);
        $('#st-files').innerHTML = fileRows();
      } finally {
        if (input.isConnected) reading = false;
      }
    }
    function downloadFile(file) {
      const raw = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([raw], { type: 'application/octet-stream' }));
      a.download = file.name.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e]/g, '_');
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    function advanced(t) {
      const depends = t.depends.map((id) => state().tasks.find((x) => x.id === id)).filter(Boolean);
      return `<details class="st-details"><summary>Priority, time & prerequisites${t.depends.length ? ' (' + t.depends.length + ')' : ''}</summary>
    <div class="st-grid">
    ${pick('priority', 'Priority', labels, t.priority)}
    ${pick('stage', 'Board stage', stageLabels, t.stage)}
    <label>Estimate (min)<input type="number" min="0" max="1440" name="estimate" value="${t.estimate || ''}" placeholder="30"></label>
    <label>Tracked (min)<input type="number" step="any" min="0" name="tracked" value="${Math.round((t.spent / 60) * 100) / 100}"></label>
    </div>
    ${pick('quadrant', 'Priority matrix', areas, t.quadrant)}
    <fieldset><legend>Complete these tasks first</legend>
     <div id="st-before">${depends.map(beforeRow).join('')}</div>
     <input id="st-find-dep" aria-label="Find a prerequisite" type="search" placeholder="Find another task…">
     <div id="st-deps"></div>
    </fieldset></details>`;
    }
    const beforeRow = (
      t,
    ) => `<div class="st-before"><input type="hidden" name="depends" value="${h(t.id)}">
      ${icon(t.completed ? 'done' : 'chain', 16)}<span class="truncate">${h(t.title)}${t.deleted ? ' (in Trash)' : ''}</span>
      ${ib('st-unlink', 'Remove prerequisite ' + t.title, 'close')}</div>`;
    function findDeps() {
      const query = $('#st-find-dep').value.toLowerCase();
      const picked = new Set(new FormData($('#task-form')).getAll('depends'));
      const available = state()
        .tasks.filter(
          (t) =>
            !t.deleted &&
            t.id !== $('#task-form').dataset.editId &&
            !picked.has(t.id) &&
            t.title.toLowerCase().includes(query),
        )
        .slice(0, 8);
      $('#st-deps').innerHTML =
        available
          .map((t) =>
            mini(
              'link',
              '<span class="truncate">' + h(t.title) + '</span>',
              t.completed ? 'done' : 'plus',
              'menu-item',
              'data-id="' + h(t.id) + '"',
            ),
          )
          .join('') || info('No matching task.');
    }
    function readExtras(form) {
      if (reading) throw new Error('Please wait for the files to finish loading.');
      const f = form.elements;
      return {
        priority: f.priority.value,
        stage: f.stage.value,
        quadrant: f.quadrant.value,
        estimate: Number(f.estimate.value),
        spent: Math.round(Number(f.tracked.value) * 60),
        files: editFiles,
        depends: new FormData(form).getAll('depends'),
      };
    }
    function templates() {
      return [
        ...examples,
        ...records('template_')
          .filter(
            (s) =>
              typeof s.name === 'string' &&
              Array.isArray(s.tasks) &&
              s.tasks.length &&
              s.tasks.every((t) => typeof t?.title === 'string'),
          )
          .map((s) => ({ ...s, builtin: false })),
      ];
    }
    function render() {
      return `<div class="st-shelf">${templates()
        .map(
          (s) => `<article>
       <div class="st-card-header">${icon('project', 20)}<span>${s.builtin ? 'Starter' : 'Saved'} · ${s.tasks.length} tasks</span>
       ${!s.builtin ? ib('st-delete-template', 'Delete ' + s.name, 'trash', 'data-id="' + s.id + '"') : ''}</div>
       <h2>${h(s.name)}</h2><ul>${s.tasks
         .slice(0, 4)
         .map((t) => '<li>' + h(t.title) + '</li>')
         .join('')}</ul>
       ${mini('use-template', 'Use template', 'plus', 'secondary', 'data-id="' + s.id + '"')}</article>`,
        )
        .join('')}</div>
       <div class="st-new-template">${mini('save-template', 'Save a project as a template', 'duplicate')}</div>`;
    }
    function saveTemplate(key) {
      if (!state().projects.length) throw new Error('Create a project with tasks first.');
      const project = state().projects.find((p) => p.id === key) || state().projects[0];
      form(
        'st-save-template',
        'Save a template',
        `<label>Project<select name="project">${state()
          .projects.map((p) => option(p.id, p.name, project.id))
          .join('')}</select></label>
    <label>Template name<input name="label" maxlength="100" required value="${h(project.name)}"></label>${info('Includes project tasks, notes, checklists and relative dates. Progress, attachments and reminders stay with the original project.')}`,
        'Save template',
        '[name=label]',
      );
    }
    function useTemplate(id) {
      const s = templates().find((x) => x.id === id);
      const exists = state().projects.some((p) => p.name.toLowerCase() === s.name.toLowerCase());
      form(
        'st-use-template',
        'Create from template',
        `<input type="hidden" name="key" value="${h(id)}">
    <label>Project name<input name="label" required maxlength="100" value="${h(exists ? s.name.slice(0, 94) + ' copy' : s.name)}"></label>
    <label>Start date<input type="date" name="start" min="0001-01-01" max="9999-12-31" required value="${date()}"></label>
    ${info('Create ' + s.tasks.length + ' tasks with fresh checklists and relative dates.')}`,
        'Create project',
        '[name=label]',
      );
    }
    function selectRow(t, marked, markup) {
      return `<div class="row selecting" data-id="${h(t.id)}"><button type="button" class="task" data-action="select-row" data-id="${h(t.id)}" role="checkbox" aria-checked="${marked}"><span class="st-selectbox">${marked ? icon('check', 16) : ''}</span><span class="st-selected-copy">${markup}</span></button></div>`;
    }
    function bulkBar(n, total) {
      return `<div class="toolbar st-bulk">${button('select-all', n === total ? 'Clear selection' : 'Select all', '', 'link')}<span>${n} selected</span>${mini('bulk-edit', 'Edit', 'edit', 'primary', n ? '' : 'disabled')}${ib('exit-bulk', 'Exit selection', 'close')}</div>`;
    }
    function bulkEdit() {
      const count = api.selection().length;
      form(
        'st-bulk',
        'Edit ' + count + ' selected',
        `
      ${pick('mode', 'Action', { change: 'Update fields', complete: 'Complete tasks', trash: 'Move to trash' }, 'change')}
      <div id="st-bulk-fields">
        <label>Schedule<input name="start" type="date" min="0001-01-01" max="9999-12-31"></label>
        <label>Project<select name="project">${
          option('', 'Keep project', '') +
          option('-', 'No project', '') +
          state()
            .projects.map((p) => option(p.id, p.name, ''))
            .join('')
        }</select></label>
        <div class="st-grid">
        ${pick('rank', 'Priority', { '': 'Keep priority', ...labels }, '')}
        ${pick('stage', 'Stage', { '': 'Keep stage', ...stageLabels }, '')}</div>
        <label>Add tags<input name="tags" placeholder="Work, errands" maxlength="500"></label>
      </div>`,
        'Apply changes',
        '[name=mode]',
      );
    }
    function applyBulk(s, values, keys) {
      if (values.mode === 'complete') {
        let next = s,
          remaining = keys;
        // Respect prerequisites regardless of the order the user selected rows.
        while (remaining.length) {
          const blocked = [];
          for (const key of remaining) {
            const t = next.tasks.find((t) => t.id === key);
            if (!t || t.deleted || t.completed) continue;
            if (M.blocked(next.tasks, t)) blocked.push(key);
            else next = M.toggle(next, key, date());
          }
          if (blocked.length === remaining.length)
            throw new Error('Complete the prerequisites first or add them to the selection.');
          remaining = blocked;
        }
        return next;
      }
      const selected = new Set(keys),
        tags =
          values.tags
            ?.split(',')
            .map((s) => s.trim())
            .filter(Boolean) || [];
      if (
        values.mode !== 'trash' &&
        !values.start &&
        !values.project &&
        !values.rank &&
        !values.stage &&
        !tags.length
      )
        throw new Error('Choose at least one change.');
      return {
        ...s,
        tasks: s.tasks.map((t) => {
          if (!selected.has(t.id) || t.completed || t.deleted) return t;
          if (values.mode === 'trash') return { ...t, deleted: date() };
          const next = { ...t, sample: false, tags: [...new Set([...t.tags, ...tags])] };
          if (values.start) {
            next.when = values.start;
            next.monthDay = 0;
          }
          if (values.project) next.projectId = values.project === '-' ? '' : values.project;
          if (values.rank) next.priority = values.rank;
          if (values.stage) next.stage = values.stage;
          return M.task(next);
        }),
      };
    }

    async function submit(form) {
      const data = new FormData(form),
        v = Object.fromEntries(data),
        label = v.label?.trim();
      if (v.label != null && !label) throw new Error('Enter a name.');
      switch (form.id) {
        case 'st-capture': {
          const t = parsed();
          if (!t.title) throw new Error('Enter a title as well as a schedule.');
          return finish(update((s) => ({ ...s, tasks: [t, ...s.tasks] }), 'Task captured'));
        }
        case 'st-appearance': {
          const visible = new Set(data.getAll('visible'));
          return finish(
            update((s) => {
              const settings = { ...s.settings, theme: v.theme, accent: v.accent };
              for (const k of visibleKeys) {
                if (visible.has(k)) delete settings['hide_' + k];
                else settings['hide_' + k] = true;
              }
              return { ...s, settings };
            }, 'Appearance updated'),
          );
        }
        case 'st-smart': {
          const id = v.key || api.id();
          if (smartLists().some((x) => x.id !== id && x.name.toLowerCase() === label.toLowerCase()))
            throw new Error('That list name is already in use.');
          return finish(
            put(
              'smart_',
              {
                id,
                name: label,
                query: v.query.trim(),
                tag: v.tag,
                project: v.project,
                period: v.period,
                rank: v.rank,
                stage: v.stage,
              },
              'Smart list saved',
            ),
            () => api.go('smart:' + id),
          );
        }
        case 'st-save-template': {
          const project = state().projects.find((p) => p.id === v.project);
          return finish(
            put('template_', templateFrom(state(), project, label), 'Project template saved'),
            () => api.go('templates'),
          );
        }
        case 'st-use-template': {
          if (state().projects.some((p) => p.name.toLowerCase() === label.toLowerCase()))
            throw new Error('Choose a different project name.');
          const { project, tasks } = makeProject(
            templates().find((x) => x.id === v.key),
            label,
            v.start,
          );
          return finish(
            update(
              (s) => ({ ...s, projects: [...s.projects, project], tasks: [...tasks, ...s.tasks] }),
              'Project created',
            ),
            () => api.go('project:' + project.id),
          );
        }
        case 'st-bulk': {
          const keys = api.selection();
          return finish(
            update((s) => applyBulk(s, v, keys), 'Selected tasks updated'),
            () => {
              api.endBulk();
              api.render();
            },
          );
        }
      }
    }
    async function action(el) {
      const { action: a, id, index } = el.dataset;
      switch (a) {
        case 'st-appearance':
          return appearance();
        case 'st-smart':
          return smart(id);
        case 'st-delete-smart':
          if (confirm('Delete this list? All tasks will stay in the planner.'))
            return finish(remove('smart_', id, 'List deleted'), () => api.go('today'));
          break;
        case 'st-capture':
          return capture();
        case 'st-parse-title':
          return applyTitle();
        case 'st-review': {
          const t = parsed();
          closeDialog(true);
          return api.add(t);
        }
        case 'st-commands':
          return commands();
        case 'st-execute': {
          const cmd = commandSet[Number(index)];
          if (cmd) {
            closeDialog(true);
            api.run(cmd[2], cmd[4]);
          }
          break;
        }
        case 'st-attach':
          $('#st-file').click();
          break;
        case 'st-download':
          downloadFile(editFiles[index]);
          break;
        case 'st-detach':
          editFiles = editFiles.filter((_, i) => i !== Number(index));
          $('#st-files').innerHTML = fileRows();
          break;
        case 'st-preview': {
          const notes = $('[name=notes]'),
            preview = $('.st-markdown');
          preview.hidden = !preview.hidden;
          notes.hidden = !preview.hidden;
          if (!preview.hidden)
            preview.innerHTML =
              markdown(notes.value, h) || info('Write Markdown in the notes field to see a preview.');
          else notes.focus();
          el.textContent = preview.hidden ? 'Preview Markdown' : 'Edit notes';
          break;
        }
        case 'st-link': {
          const t = state().tasks.find((item) => item.id === id);
          if (t && !new FormData($('#task-form')).getAll('depends').includes(t.id))
            $('#st-before').insertAdjacentHTML('beforeend', beforeRow(t));
          $('#st-find-dep').value = '';
          $('#st-deps').innerHTML = '';
          break;
        }
        case 'st-unlink':
          el.closest('.st-before').remove();
          break;
        case 'st-use-template':
          return useTemplate(id);
        case 'st-save-template':
          return saveTemplate(id);
        case 'st-delete-template':
          if (confirm('Delete this template? Existing projects will stay.'))
            return remove('template_', id, 'Template deleted');
          break;
        case 'st-bulk-edit':
          return bulkEdit();
      }
    }
    modal.addEventListener('change', (e) => {
      if (e.target.id === 'st-file') attach(e.target).catch(api.report);
      if (e.target.form?.id === 'st-bulk' && e.target.name === 'mode')
        $('#st-bulk-fields').hidden = e.target.value !== 'change';
      if (e.target.form?.id === 'st-save-template' && e.target.name === 'project')
        $('[name=label]').value = e.target.selectedOptions[0].textContent;
    });
    modal.addEventListener('input', (e) => {
      if (e.target.id === 'task-title') suggest(e.target);
      if (e.target.id === 'st-find-dep') findDeps();
      if (e.target.id === 'st-command') commandResults(e.target.value);
      if (e.target.form?.id === 'st-capture') previewCapture();
    });
    modal.addEventListener('focusin', (e) => {
      if (e.target.id === 'st-find-dep') findDeps();
    });
    modal.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.target.id === 'st-find-dep' && e.key === 'Enter') {
        e.preventDefault();
        $('#st-deps button')?.click();
        return;
      }
      if (!$('#st-command')) return;
      if (e.target.id === 'st-command' && e.key === 'Enter') {
        e.preventDefault();
        $('#st-results button')?.click();
      }
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const items = [$('#st-command'), ...modal.querySelectorAll('#st-results button')];
        const i = items.indexOf(e.target);
        items[(i + items.length + (e.key === 'ArrowDown' ? 1 : -1)) % items.length].focus();
      }
    });
    // Only horizontal single-finger swipes on the task text act on a row.
    let touch,
      suppressUntil = 0;
    main.addEventListener(
      'touchstart',
      (e) => {
        const row = e.target.closest('.row:not(.selecting) .task[data-action=edit]')?.closest('.row');
        const p = e.touches[0];
        touch =
          row && e.touches.length === 1 ? { row, x: p.clientX, y: p.clientY, id: p.identifier } : null;
      },
      { passive: true },
    );
    main.addEventListener('touchcancel', () => {
      touch = null;
    });
    main.addEventListener(
      'touchend',
      (e) => {
        const start = touch;
        touch = null;
        const p = e.changedTouches[0];
        if (!start || !start.row.isConnected || p.identifier !== start.id) return;
        const dx = p.clientX - start.x,
          dy = p.clientY - start.y;
        if (Math.abs(dx) < 76 || Math.abs(dy) > 36) return;
        suppressUntil = performance.now() + 400;
        if (dx > 0) api.toggle(start.row.dataset.id);
        else start.row.querySelector('[data-action=taskmenu]').click();
      },
      { passive: true },
    );
    main.addEventListener(
      'click',
      (e) => {
        if (e.detail && performance.now() < suppressUntil) {
          e.stopImmediatePropagation();
          e.preventDefault();
        }
      },
      true,
    );
    function reset() {
      editFiles = originalFiles = [];
      reading = false;
      commandSet = [];
      touch = null;
    }
    return {
      render,
      reset,
      submit,
      action,
      score,
      smartLists,
      matches,
      theme,
      hidden,
      selectRow,
      bulkBar,
      commands,
      capture,
      notesBar,
      beginEdit,
      advanced,
      readExtras,
      filesDirty: () => reading || editFiles !== originalFiles,
    };
  }
  globalThis.DayStudio = { create, markdown, matchesSmart, templateFrom, makeProject };
  if (typeof module !== 'undefined') module.exports = globalThis.DayStudio;
})();
