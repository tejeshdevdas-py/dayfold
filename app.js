// Dayfold. The planner state is validated and persisted as a single snapshot.
// Transient UI state (dialogs, filters, undo) belongs only to the current tab.
(() => {
  'use strict';
  const M = DayModel,
    L = DayLanguage,
    $ = (s) => document.querySelector(s),
    $all = (s) => [...document.querySelectorAll(s)];
  const side = $('#side'),
    main = $('#main'),
    pop = $('#pop'),
    modal = $('#modal'),
    toast = $('#toast');
  const mobile = matchMedia('(max-width: 760px)');
  let cloud,
    preferences,
    unwatch,
    toastTask,
    historyScope,
    pendingTask = location.hash.match(/^#task=([a-zA-Z0-9_-]{1,128})$/)?.[1];
  let loadingAccount = true, pendingNotice = DayReminders.fromHash(location.hash);
  const reminders = DayReminders.create({
    source: () => modules.sc?.source() || '',
    background: () => {
      const account = cloud?.current();
      return account?.premium && account?.pushEnabled && account?.status.state === 'synced';
    },
    onDue: (item) => {
      toastTask = item;
      notify(L.t('Reminder · {title}', item), 'open-reminder', 'Open');
    },
    onOpen: (id, notice) => {
      pendingNotice = notice;
      pendingTask = id;
      openReminder();
    },
  });
  function openReminder() {
    if (loadingAccount || modal.open || !state) return;
    if (pendingNotice) {
      const notice = pendingNotice;
      pendingTask = pendingNotice = null;
      if (location.hash.startsWith('#remind='))
        history.replaceState(history.state, '', location.pathname + location.search);
      modules.sc.openNotice(notice).catch(report);
      return;
    }
    if (!pendingTask) return;
    const task = byId(pendingTask);
    if (!task || task.deleted) return;
    pendingTask = null;
    if (location.hash.startsWith('#task='))
      history.replaceState(history.state, '', location.pathname + location.search);
    editTask(task);
  }
  const labels = {
    today: 'Today',
    inbox: 'Inbox',
    upcoming: 'Upcoming',
    anytime: 'Anytime',
    someday: 'Someday',
    logbook: 'Logbook',
    trash: 'Trash',
  };
  const views = {
    inbox: ['tray', '#508dfa'],
    today: ['today', '#ffb11a'],
    upcoming: ['upcoming', '#fa686d'],
    anytime: ['layers', '#26b5ad'],
    someday: ['box', '#c4996a'],
    logbook: ['book', '#41b67f'],
    trash: ['trash', '#818a9c'],
  };
  const colors = ['#8365e8', '#21ac8f', '#f19840', '#e36990', '#4285ea', '#ed6553', '#29b4d2', '#818997'];
  const initial = () => ({ version: 1, tasks: [], projects: [], settings: {} });
  // Limit first paint and append rows on demand. See tools/tune.cjs.
  const batch = { first: 16, next: 16, results: 24 };
  let db,
    state,
    view = 'today',
    date = M.today(),
    filter = '',
    sort = 'manual',
    collapsed = new Set(['Completed']);
  let undo = [],
    redo = [],
    lastMessage,
    timer,
    changed = false,
    damaged,
    dragged,
    anchor,
    dialogKind = '',
    baseline = '',
    draft;
  const h = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const button = (action, text, iconName = '', cls = '', args = '', size = 18) =>
    `<button type="button" class="${cls}" data-action="${action}" ${args}>${iconName ? icon(iconName, size) : ''}${text}</button>`;
  const ib = (action, label, name, extra = '', size = 18) =>
    button(action, '', name, 'ib', `aria-label="${h(L.t(label))}" title="${h(L.t(label))}" ${extra}`, size);
  const data = (id) => `data-id="${h(id)}"`;
  // Only retain indexes for the current immutable snapshot. The day is part of
  // the cache key so overdue tasks and relative dates change at local midnight.
  let indexed, indexedDate, byTask, byProject, projectCounts, smartLists, tagList, searchIndex;

  const tools = {
    calendar: ['Calendar', 'calendar', '#3976de', 'Day, week and month'],
    plan: ['Plan my day', 'spark', '#855cd8', 'Priority and scheduling suggestions'],
    board: ['Board', 'board', '#139575', 'Move tasks through each stage'],
    matrix: ['Priority matrix', 'grid', '#cf7028', 'Sort by urgency and importance'],
    focus: ['Focus', 'timer', '#625ad2', 'One task at a time'],
    habits: ['Habits', 'repeat', '#109273', 'Build a routine'],
    goals: ['Goals', 'target', '#d06948', 'Track milestones'],
    insights: ['Insights', 'chart', '#367ccc', 'Activity and reports'],
    templates: ['Templates', 'duplicate', '#9362ca', 'Reusable projects and checklists'],
  };
  for (const [k, [label, art, color]] of Object.entries(tools)) {
    labels[k] = label;
    views[k] = [art, color];
  }
  let studio,
    boards,
    rhythm,
    assistant,
    modules = {},
    bulk = false,
    selected = new Set();
  const editing = () =>
    ['editor', 'project-form', 'search', 'capture', 'commands'].includes(dialogKind) ||
    !!modal.querySelector('form[data-module]');
  const blockedTask = (t) =>
    t?.depends?.some((key) => {
      const before = byId(key);
      return before && !before.completed && !before.deleted;
    }) || false;
  function resetBulk() {
    bulk = false;
    selected.clear();
  }
  function records(prefix) {
    const found = [];
    for (const [key, value] of Object.entries(state?.settings || {})) {
      if (!key.startsWith(prefix) || typeof value !== 'string') continue;
      try {
        const item = JSON.parse(value);
        if (typeof item?.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(item.id) && key === prefix + item.id)
          found.push(item);
      } catch {
        /* Leave unfamiliar optional settings untouched. */
      }
    }
    return found;
  }
  async function update(change, message) {
    let saved = false;
    await write(() => {
      if (changed) throw new Error('Your planner changed in another tab. Close this window and try again.');
      const next = change(state);
      if (next && next !== state) saved = save(next, message);
    });
    return saved;
  }
  function setupTools() {
    const api = {
      cloud,
      rpc: (name,args) => cloud.rpc(name,args),
      download,
      main,
      modal,
      h,
      button,
      ib,
      option,
      checked,
      tools,
      labels,
      openDialog,
      closeDialog,
      notify,
      report,
      go,
      render,
      state: () => state,
      date: () => date,
      view: () => view,
      scope: () => db?.key,
      edit: (id) => {
        const item = byId(id);
        if (item && !item.deleted) editTask(item);
      },
      add: (fields = {}) => editTask(M.task(fields), true),
      toggle: (id) =>
        update((s) => M.toggle(s, id, date), byId(id)?.completed ? 'Task reopened' : 'Task completed'),
      blocked: blockedTask,
      update,
      records,
      id: M.newId,
      put: (prefix, item, message) =>
        update(
          (s) => ({ ...s, settings: { ...s.settings, [prefix + item.id]: JSON.stringify(item) } }),
          message,
        ),
      remove: (prefix, id, message) =>
        update((s) => {
          const settings = { ...s.settings };
          delete settings[prefix + id];
          return { ...s, settings };
        }, message),
      run: (actionName, attrs = {}) => action({ dataset: { action: actionName, ...attrs } }),
      endBulk: resetBulk,
      selection: () => [...selected],
      filter: () => filter,
      tags,
      settings,
    };
    api.scheduling = DayScheduling.create(api, reminders, () => !loadingAccount);
    studio = DayStudio.create(api);
    boards = DayBoards.create(api);
    rhythm = DayRhythm.create(api);
    assistant = DayAssistant.create(api);
    modules = { st: studio, bd: boards, rh: rhythm, ai: assistant };
    modules.sc = api.scheduling;
    modules.cn = DayConnections.create(api);
    modules.mb = DayMembership.create(api);
    modules.v4 = DayControls.create(api);
  }
  function moduleFor(key) {
    if (['calendar', 'board', 'matrix'].includes(key)) return boards;
    if (['focus', 'habits', 'goals', 'insights'].includes(key)) return rhythm;
    if (key === 'plan') return assistant;
    if (key === 'templates') return studio;
  }
  function submitTool(e) {
    if (!e.target.dataset.module) return false;
    e.preventDefault();
    const module = modules[e.target.dataset.module];
    Promise.resolve()
      .then(() => module?.submit?.(e.target))
      .catch(report);
    return true;
  }
  function indexSnapshot() {
    if (indexed === state && indexedDate === date) return;
    indexed = state;
    indexedDate = date;
    byTask = new Map();
    byProject = new Map();
    projectCounts = new Map();
    smartLists = new Map();
    searchIndex = null;
    const unique = new Set();
    for (const p of state.projects) {
      byProject.set(p.id, p);
      projectCounts.set(p.id, { total: 0, completed: 0 });
    }
    for (const t of state.tasks) {
      byTask.set(t.id, t);
      if (t.deleted) continue;
      const counts = projectCounts.get(t.projectId);
      if (counts) {
        counts.total++;
        if (t.completed) counts.completed++;
      }
      if (!t.completed) for (const tag of t.tags) unique.add(tag);
    }
    tagList = Array.from(unique).sort((a, b) => a.localeCompare(b));
  }
  const byId = (id) => byTask.get(id);
  const proj = (id) => byProject.get(id);
  function list(v) {
    if (!smartLists.has(v))
      smartLists.set(v, v.startsWith('smart:') ? studio.matches(v.slice(6)) : M.list(state, v, date));
    return smartLists.get(v);
  }
  const tags = () => tagList;
  const calendars = new Map();
  function fmt(d, options) {
    const key = JSON.stringify(options);
    if (!calendars.has(key))
      calendars.set(key, new Intl.DateTimeFormat(L.locale(), { ...options, timeZone: 'UTC' }));
    return calendars.get(key).format(new Date(d));
  }
  const shortDate = (d) =>
    fmt(d, {
      month: 'short',
      day: 'numeric',
      year: d.slice(0, 4) !== date.slice(0, 4) ? 'numeric' : undefined,
    });
  const pretty = (d) =>
    d === date
      ? L.t('Today')
      : d === M.addDays(date, 1)
        ? L.t('Tomorrow')
        : d === M.addDays(date, -1)
          ? L.t('Yesterday')
          : shortDate(d);
  const clock = L.time;
  const eventDate = (t) => (M.isDate(t.when) && (!t.deadline || t.when < t.deadline) ? t.when : t.deadline);
  const checked = (value) => (value ? ' checked' : '');
  const option = (value, label, current) =>
    `<option value="${h(value)}"${value === current ? ' selected' : ''}>${h(label)}</option>`;
  const count = (n) => (n ? `<span class="count">${n}</span>` : '');
  const plural = (n) => L.t(n === 1 ? '{n} task' : '{n} tasks', {n});
  const styleIcon = (name, color, size = 20) =>
    `<span class="glyph" style="color:${color}">${icon(name, size)}</span>`;

  function notify(message, action, label) {
    clearTimeout(timer);
    toast.innerHTML = `<span>${h(L.t(message))}</span>` + (action ? button(action, h(L.t(label))) : '');
    toast.classList.add('show');
    lastMessage = () => toast.classList.remove('show');
    timer = setTimeout(lastMessage, 5500);
  }
  function report(error) {
    const text = error.message || 'Something went wrong. Please try again.';
    if (modal.open) {
      let alert = modal.querySelector('.error');
      if (!alert) {
        alert = document.createElement('p');
        alert.className = 'error';
        alert.setAttribute('role', 'alert');
        modal.append(alert);
      }
      alert.textContent = text;
      alert.scrollIntoView({ block: 'nearest' });
    } else notify(text);
  }
  // Serialize writers where Web Locks are available. The snapshot check in the
  // store still rejects a late editor even when another tab has already exited.
  function write(operation) {
    const expected = state;
    const guarded = () => {
      if (expected !== state) {
        notify('Planner changed. Please try that action again.');
        return;
      }
      try {
        operation();
      } catch (e) {
        report(e);
      }
    };
    if (navigator.locks && location.protocol !== 'file:') {
      return navigator.locks.request('dayfold.v1', guarded).catch(report);
    }
    guarded();
  }
  function save(next, message, record = true) {
    try {
      if (cloud?.current().signingOut) throw new Error('Wait for sign-out to finish before making edits.');
      const fresh = db.save(next);
      if (record) {
        undo.push(state);
        if (undo.length > 25) undo.shift();
        redo = [];
      }
      state = fresh;
      render();
      cloud?.afterEdit();
      if (message) notify(message, record ? 'undo' : null, 'Undo');
      return true;
    } catch (e) {
      if (e.code === 'stale') {
        if (modal.open) changed = true;
        else refresh();
      }
      report(e);
      return false;
    }
  }
  function historyStep(back) {
    const source = back ? undo : redo,
      target = back ? redo : undo;
    if (!source.length) return;
    const old = state;
    if (save(source.at(-1), null, false)) {
      source.pop();
      target.push(old);
      notify(back ? 'Change undone' : 'Change restored', back ? 'redo' : 'undo', back ? 'Redo' : 'Undo');
    }
  }
  function changeTask(id, patch, message) {
    const tasks = state.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t));
    return save({ ...state, tasks }, message);
  }
  function refresh() {
    try {
      const fresh = db.load();
      state = fresh || initial();
      undo = [];
      redo = [];
      changed = false;
      render();
      notify('Planner updated from another tab');
    } catch (e) {
      blocked(e);
    }
  }
  function useSource(key) {
    const switching = db?.key !== (key || 'dayfold.v1');
    if (!switching) {
      state = db.load() || initial();
      undo = [];
      redo = [];
      changed = false;
      render();
      openReminder();
      return;
    }
    if (db) {
      lastMessage?.();
      toastTask = null;
      if (!location.hash.startsWith('#remind=')) pendingNotice = null;
      if (!location.hash.startsWith('#task=')) pendingTask = null;
    }
    historyScope = M.task().id;
    if (modal.open && !modal.classList.contains('account') && dialogKind !== 'settings') closeDialog(true);
    resetBulk();
    for (const m of Object.values(modules)) m.reset?.();
    unwatch?.();
    reminders.update(null);
    try {
      db = DayStore.create(window.localStorage, M.validate, key || undefined);
      state = db.load() || (key ? initial() : db.save(examplePlanner(date)));
    } catch (e) {
      blocked(e);
      return;
    }
    undo = [];
    redo = [];
    changed = false;
    filter = '';
    sort = 'manual';
    view = 'today';
    visibleRows = batch.first;
    unwatch = db.watch(window, () => {
      if (editing()) {
        changed = true;
        report(
          new Error('Changes in another tab. Copy any unsaved text, then close this window to reload.'),
        );
      } else refresh();
    });
    render();
    openReminder();
  }
  function launchAction() {
    if (!state || loadingAccount) return;
    const hash=location.hash;
    const id=hash.match(/^#task=([a-zA-Z0-9_-]{1,128})$/)?.[1];
    if (hash!=='#capture'&&hash!=='#widget'&&!id)return;
    if(modal.open && !closeDialog())return;
    history.replaceState(history.state,'',location.pathname+location.search);
    if(id){pendingTask=id;openReminder()}
    else if(hash==='#capture')studio.capture();
    else modules.v4.compact();
  }
  globalThis.DayfoldWidgetSnapshot=()=>{
    if(!state||loadingAccount||cloud?.current().signingOut)return null;
    return list('today').filter(t=>!t.sample&&!t.completed&&!t.deleted).slice(0,5)
      .map(({id,title,time})=>({id,title,time}));
  };
  window.addEventListener('hashchange',launchAction);
  function start() {
    let activeIdentity;
    cloud = DayCloud.create({
      source: useSource,
      busy: editing,
      onUpdate: (info) => {
        if(activeIdentity!==info.userId){
          modules.cn?.reset();
          modules.mb?.reset();
          modules.v4?.reset();
          activeIdentity=info.userId;
          if (modal.open && modal.matches('.mb-panel, .connections, .v4')) closeDialog(true);
        }
        preferences.update(info);
        modules.v4?.observe(info);
      },
      onNotice: (message) => {
        if (!modal.open) notify(message, 'account', 'Review');
      },
    });
    setupTools();
    preferences = DayPreferences.create({
      cloud,
      modal,
      openDialog,
      closeDialog,
      notify,
      report,
      download,
      settings,
      button,
      h,
      read: () => state,
    });
    useSource(null);
    if (state)
      cloud
        .start()
        .catch(report)
        .finally(() => {
          loadingAccount = false;
          modules.sc.refresh();
          if (['#capture','#widget'].includes(location.hash)) launchAction();
          openReminder();
        });
  }
  function blocked(error) {
    damaged = error.raw;
    pop.hidePopover();
    modal.close();
    reminders.update(null);
    modules.sc?.reset();
    state = null;
    document.body.classList.add('blocked');
    main.innerHTML = `<section class="recovery"><img src="./mark.svg" alt="" width="44"><h1>Dayfold</h1><p>${h(error.code ? error.message : 'Allow site storage to open your planner.')}</p>
 ${damaged !== undefined ? button('raw', 'Download saved data', 'download', 'secondary') + button('recover', 'Reset planner', '', 'danger') : ''}
 ${button('reload', 'Try again', '', 'primary')}</section>`;
  }
  function progress(value, color, size = 18) {
    const part = Math.max(0, Math.min(1, value)) * 100;
    return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" style="color:${color}"><circle cx="12" cy="12" r="9.5" stroke="currentColor" fill="none" stroke-width="2.1"/><circle cx="12" cy="12" r="3.6" fill="none" stroke="currentColor" stroke-width="7.2" stroke-dasharray="${part} 100" pathLength="100" transform="rotate(-90 12 12)"/></svg>`;
  }
  function projectRing(p, size) {
    const items = projectCounts.get(p.id);
    return progress(items.completed / (items.total || 1), p.color, size);
  }
  function nav(id, name, art, n) {
    return `<button class="nav" data-action="go" data-view="${h(id)}" ${view === id ? 'aria-current="page"' : ''}>${art}<span class="truncate">${h(name)}</span>${count(n)}</button>`;
  }
  function navigation() {
    const page = (k) =>
      studio.hidden(k)
        ? ''
        : nav(k, L.t(labels[k]), styleIcon(...views[k]), ['inbox', 'today'].includes(k) ? list(k).length : 0);
    const heading = (name, action) =>
      `<div class="side-heading">${button('section', h(name) + icon(collapsed.has(name) ? 'forward' : 'down', 13), '', '', 'data-value="' + name + '" aria-expanded="' + !collapsed.has(name) + '"')}${action ? ib(action, 'New project', 'plus', '', 17) : ''}</div>`;
    const saved = studio.smartLists();
    const toolsNav = Object.keys(tools)
      .slice(2)
      .filter((key) => !studio.hidden(key));
    const scroll = side.querySelector('.side-scroll')?.scrollTop || 0;
    side.innerHTML = `<div class="brand"><img src="./mark.svg" width="32" height="32" alt="">Dayfold${ib('panel', 'Close sidebar', 'panel', '', 19)}</div>
 <div class="side-search">${button('search', 'Search <kbd>' + (navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K') + '</kbd>', 'search', 'search-button')}${ib('st-commands', 'Command palette', 'commands', 'title="Commands (Ctrl Shift K)"')}</div>
 <nav class="side-scroll" aria-label="Lists">
 ${Object.keys(views).slice(0, 6).map(page).join('')}
 ${page('calendar')}${page('plan')}
 ${saved.length ? `<section>${heading('Smart lists')}${collapsed.has('Smart lists') ? '' : saved.map((x) => nav('smart:' + x.id, x.name, icon('sliders', 17))).join('')}</section>` : ''}
 ${toolsNav.length ? `<section>${heading('Workspace')}${collapsed.has('Workspace') ? '' : toolsNav.map(page).join('')}</section>` : ''}
 <section>${heading('Projects', 'project')}${collapsed.has('Projects') ? '' : state.projects.map((p) => nav('project:' + p.id, p.name, projectRing(p, 19))).join('') || button('project', 'New project', 'plus', 'quiet')}</section>
 ${
   tags().length
     ? `<section>${heading('Tags')}${
         collapsed.has('Tags')
           ? ''
           : tags()
               .map((t) => nav('tag:' + t, t, icon('hash', 17)))
               .join('')
       }</section>`
     : ''
 }</nav>
 <div class="side-foot"><div id="account-indicator">${preferences.indicator()}</div>${page('trash')}<div>${button('settings', 'Settings', 'gear', 'nav')}${ib('help', 'Keyboard shortcuts', 'help', '', 19)}</div></div>`;
    L.decorate(side);
    side.querySelector('.side-scroll').scrollTop = scroll;
    syncPanel();
  }
  function syncPanel() {
    const hidden = mobile.matches
      ? !document.body.classList.contains('expanded')
      : document.body.classList.contains('compact');
    side.inert = hidden;
    main.inert = mobile.matches && !hidden;
  }
  function go(next, addHistory = true) {
    if (modal.open && !closeDialog()) return;
    if (!state) return;
    resetBulk();
    visibleRows = batch.first;
    pop.hidePopover();
    document.body.classList.remove('expanded');
    if (view !== next && addHistory) history.pushState({ dayfold: next, historyScope }, '');
    view = next;
    filter = '';
    sort = 'manual';
    collapsed = new Set(
      [...collapsed]
        .filter((k) => ['Tags', 'Projects', 'Workspace', 'Smart lists'].includes(k))
        .concat('Completed'),
    );
    render();
    main.scrollTop = 0;
    main.focus({ preventScroll: true });
  }
  function metadata(t) {
    const p = proj(t.projectId),
      done = t.checklist.filter((i) => i.done).length;
    const detail = (name, label, cls = '') =>
      `<span class="detail ${cls}">${icon(name, 15)}${h(label)}</span>`;
    const flags = [
      blockedTask(t) ? detail('chain', L.t('Blocked'), 'dependency') : '',
      t.files.length ? detail('clip', t.files.length) : '',
      t.priority === 'high'
        ? '<span title="High priority" class="due">' + icon('flag', 15) + '</span>'
        : '',
      t.reminder != null
        ? '<span class="reminder-flag" title="Reminder set">' + icon('bell', 15) + '</span>'
        : '',
      t.notes ? '<span class="has-note" title="Notes">' + icon('note', 15) + '</span>' : '',
      t.checklist.length ? detail('list', done + '/' + t.checklist.length) : '',
      t.repeat !== 'none' ? '<span title="Repeats ' + t.repeat + '">' + icon('repeat', 15) + '</span>' : '',
    ].join('');
    const right = [];
    if (!t.completed && !t.deleted) {
      if (t.time) right.push(detail('clock', clock(t.time)));
      if (
        M.isDate(t.when) &&
        view !== 'upcoming' &&
        view !== 'today' &&
        t.when >= date &&
        t.when !== t.deadline
      )
        right.push(detail('calendar', pretty(t.when)));
      if (t.deadline) right.push(detail('flag', pretty(t.deadline), t.deadline <= date ? 'due' : ''));
      else if (M.isDate(t.when) && t.when < date) right.push(detail('calendar', pretty(t.when), 'due'));
    }
    if (p && view !== 'project:' + p.id)
      right.push(
        `<span class="project-label"><i style="background:${p.color}"></i><span class="truncate">${h(p.name)}</span></span>`,
      );
    return `<span class="task-copy"><span class="task-title">${h(t.title)}</span>${flags}</span>${right.length ? '<span class="task-meta">' + right.join('') + '</span>' : ''}`;
  }
  function row(t, movable) {
    const complete = !!t.completed;
    if (bulk && !t.deleted && !complete) return studio.selectRow(t, selected.has(t.id), metadata(t));
    return `<div class="row${complete ? ' complete' : ''}" ${data(t.id)}${movable ? ' draggable="true"' : ''}>
 ${movable ? '<span class="grip">' + icon('grip', 14) + '</span>' : ''}
 ${t.deleted ? ib('restore', L.t('Restore {title}', t), 'undo', data(t.id)) : button('toggle', complete ? icon('check', 15) : '', '', 'toggle', `${data(t.id)} role="checkbox" aria-checked="${complete}" aria-label="${h(t.title)}"`)}
 <button class="task" data-action="${t.deleted ? 'restore' : 'edit'}" ${data(t.id)} ${t.deleted ? 'title="Restore task"' : ''}>${metadata(t)}</button>
 ${ib('taskmenu', L.t('Actions for {title}', t), 'more', data(t.id))}</div>`;
  }
  // A single budget spans every date and section. Expanding one long section
  // must not eagerly build thousands of hidden buttons further down the page.
  let visibleRows = batch.first,
    available = 0,
    pending = [],
    nextIndex = 0;
  const observer =
    'IntersectionObserver' in window
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting && entry.target.isConnected) appendRows(entry.target, false);
            }
          },
          { root: main, rootMargin: '0px 0px 400px' },
        )
      : null;
  function sectionHeader({ key, title, art, tasks, add }) {
    const open = !collapsed.has(key),
      extra = add ? ib('new', L.t('Add task to {title}', {title:L.t(title)}), 'plus', 'data-value="' + h(add) + '"', 17) : '';
    return `<div class="group-top"><h2>
 <button data-action="section" data-value="${h(key)}" aria-expanded="${open}">${art}${h(title)}${count(tasks.length)}${icon(open ? 'down' : 'forward', 15)}</button></h2>${extra}</div>`;
  }
  function takeRows(block) {
    const start = block.offset,
      end = Math.min(start + available, block.tasks.length);
    if (collapsed.has(block.key)) {
      block.offset = block.tasks.length;
      available--;
      return '';
    }
    block.offset = end;
    available -= end - start;
    return block.tasks
      .slice(start, end)
      .map((t) => row(t, block.movable && sort === 'manual'))
      .join('');
  }
  function section(block) {
    return `<section class="group" data-group="${h(block.key)}">${sectionHeader(block)}${takeRows(block)}</section>`;
  }
  function group(key, title, art, tasks, add = '', movable = false) {
    if (!tasks.length) return '';
    const block = { key, title, art, tasks, add, movable, offset: 0 };
    const html = available > 0 ? section(block) : '';
    if (block.offset < tasks.length) pending.push(block);
    return html;
  }
  function appendRows(more, focus) {
    observer?.disconnect();
    const container = more.parentElement;
    const previous = container.querySelector('.group:last-of-type .row:last-child');
    visibleRows += batch.next;
    available = batch.next;
    let html = '';
    while (available > 0 && nextIndex < pending.length) {
      const block = pending[nextIndex];
      if (block.offset) more.previousElementSibling.insertAdjacentHTML('beforeend', takeRows(block));
      else html += section(block);
      if (block.offset >= block.tasks.length) nextIndex++;
    }
    more.insertAdjacentHTML('beforebegin', html);
    if (nextIndex === pending.length) more.remove();
    else observer?.observe(more);
    if (focus)
      (
        previous?.nextElementSibling?.querySelector('button') ||
        previous?.parentElement.nextElementSibling?.querySelector('button') ||
        container.querySelector('button')
      )?.focus();
  }
  function groups(tasks, completed) {
    observer?.disconnect();
    pending = [];
    available = visibleRows;
    nextIndex = 0;
    let html = '';
    if (view === 'today') {
      html += group(
        'Daytime',
        'Daytime',
        styleIcon('sun', '#efa425', 19),
        tasks.filter((t) => !t.evening),
        'day',
        true,
      );
      html += group(
        'This Evening',
        'This Evening',
        styleIcon('moon', '#7864e8', 18),
        tasks.filter((t) => t.evening),
        'evening',
        true,
      );
      if (completed.length)
        html += group('Completed', 'Completed', styleIcon('done', '#30a277', 18), completed);
    } else if (['upcoming', 'logbook', 'trash'].includes(view)) {
      const grouped = new Map();
      for (const t of tasks) {
        const day = t.deleted || t.completed || eventDate(t);
        if (!grouped.has(day)) grouped.set(day, []);
        grouped.get(day).push(t);
      }
      const days = [...grouped.keys()].sort();
      if (view !== 'upcoming') days.reverse();
      for (const day of days) {
        const title = pretty(day);
        html += group(
          day,
          (title === shortDate(day) ? fmt(day, { weekday: 'long' }) : title) + ' · ' + shortDate(day),
          '',
          grouped.get(day),
          view === 'upcoming' ? day : '',
        );
      }
    } else {
      html += group('Tasks', 'Tasks', '', tasks, 'day', true);
    }
    if (!tasks.length) {
      const empty = {
        today: 'All clear for today',
        inbox: 'Your inbox is empty',
        logbook: 'No completed tasks yet',
        trash: 'Trash is empty',
        upcoming: 'Nothing scheduled ahead',
        someday: 'No ideas saved for later',
      };
      html =
        `<div class="empty">${styleIcon(filter ? 'sliders' : views[view]?.[0] || 'list', views[view]?.[1] || '#76839b', 34)}<h2>${filter ? 'No tasks match this tag' : empty[view] || 'No tasks here yet'}</h2>${filter ? button('reset-filter', 'Clear filter', '', 'link') : ''}</div>` +
        html;
    }
    return html + (pending.length ? button('load-more', 'Show more tasks', 'down', 'link') : '');
  }
  function render() {
    if (!state) return;
    indexSnapshot();
    pop.hidePopover();
    const project = view.startsWith('project:') ? proj(view.slice(8)) : null,
      tag = view.startsWith('tag:') ? view.slice(4) : '';
    studio.theme();
    const smart = view.startsWith('smart:') && studio.smartLists().find((x) => x.id === view.slice(6));
    if (!project && !tag && !smart && !Object.hasOwn(labels, view)) view = 'today';
    const module = moduleFor(view);
    if (module) {
      observer?.disconnect();
      pending = [];
    }
    const title = smart?.name || project?.name || (tag ? '#' + tag : L.t(labels[view])),
      today = view === 'today';
    navigation();
    document.title = title + ' · Dayfold';
    const match = (t) => !filter || t.tags.includes(filter);
    const tasks = list(view).filter(match);
    const completed = today ? list('logbook').filter((t) => t.completed === date && match(t)) : [];
    if (sort === 'title') tasks.sort((a, b) => a.title.localeCompare(b.title));
    if (sort === 'time') tasks.sort((a, b) => (a.time || 'z').localeCompare(b.time || 'z'));
    if (sort === 'deadline') tasks.sort((a, b) => (a.deadline || 'z').localeCompare(b.deadline || 'z'));
    if (sort === 'priority') tasks.sort((a, b) => studio.score(a) - studio.score(b));
    let sub = module ? L.t(tools[view][3]) : plural(tasks.length);
    if (today) {
      const total = tasks.length + completed.length;
      sub =
        progress(completed.length / (total || 1), '#477cf0', 17) +
        L.t('{done} of {total} completed', {done:completed.length,total});
    }
    const art = today
      ? ''
      : project
        ? projectRing(project, 31)
        : tag
          ? icon('hash', 29)
          : smart
            ? icon('sliders', 29)
            : styleIcon(...views[view], 33);
    const add =
      view === 'trash'
        ? button('empty-trash', 'Empty trash', 'trash', 'secondary danger', tasks.length ? '' : 'disabled')
        : view === 'logbook'
          ? button('go', 'Today', 'today', 'secondary', 'data-view="today"')
          : button('new', 'New task', 'plus', 'primary', 'title="New task (N)"', 19);
    main.innerHTML = `<div class="content${module ? ' studio' : ''}">
 <div class="topline">${ib('panel', 'Open sidebar', mobile.matches ? 'menu' : 'panel', '', 21)}<span><img src="./mark.svg" width="23" height="23" alt="">Dayfold</span>${ib('search', 'Search', 'search', '', 21)}</div>
 <header class="hero${today ? ' today' : ''}">${today ? '<img class="landscape" alt="" src="./landscape.svg">' : ''}
 <div class="intro">${today ? '<div class="date">' + fmt(date, { weekday: 'long', month: 'long', day: 'numeric' }) + '</div>' : ''}
 <h1>${art}<span>${h(title)}</span></h1><div class="sub">${sub}</div></div></header>
 ${
   bulk
     ? studio.bulkBar(selected.size, tasks.length)
     : `<div class="toolbar"><div class="tool-pair">${add}${ib('st-capture', 'Quick capture', 'bolt', 'title="Quick capture (Q)"')}</div>
 <div class="options">${filter ? button('reset-filter', h(filter), 'close', 'chip', 'title="Clear filter"') : ''}
 ${module ? ib('st-commands', 'Command palette', 'commands') : button('view', 'View' + icon('down', 14), 'sliders', 'secondary' + (sort !== 'manual' || filter ? ' active' : ''), 'aria-label="View options" aria-haspopup="true"', 16)}
 ${ib('more', 'More options', 'more', 'aria-haspopup="true"', 21)}</div></div>
`
 }
 <div id="groups">${module ? module.render(view) : groups(tasks, completed)}</div>
 </div>`;
    L.decorate(main);
    for (const m of Object.values(modules)) m.refresh?.();
    const more = main.querySelector('[data-action=load-more]');
    if (more) observer?.observe(more);
  }

  let menuScroll = 0;
  function menuAt(el, html) {
    pop.hidePopover();
    anchor = el;
    menuScroll = main.scrollTop;
    pop.innerHTML = html;
    L.decorate(pop);
    pop.showPopover();
    const r = el.getBoundingClientRect(),
      width = pop.offsetWidth;
    pop.style.left = Math.max(8, Math.min(innerWidth - width - 8, r.right - width)) + 'px';
    const y =
      r.bottom + 5 + pop.offsetHeight <= innerHeight - 8
        ? r.bottom + 5
        : Math.max(8, r.top - pop.offsetHeight - 5);
    pop.style.top = y + 'px';
    pop.querySelector('button')?.focus({ preventScroll: true });
  }
  const menuItem = (action, label, name = '', args = '', cls = '') =>
    button(action, h(label), name, 'menu-item ' + cls, args, 16);
  const choice = (action, key, label, active) =>
    menuItem(
      action,
      label,
      active ? 'check' : '',
      `data-value="${h(key)}"`,
      'choice' + (active ? ' active' : ''),
    );
  function viewMenu(el) {
    const available = [...new Set(list(view).flatMap((t) => t.tags))].sort();
    menuAt(
      el,
      `<div class="caption">Sort by</div>` +
        Object.entries({
          manual: 'Manual order',
          title: 'Task name',
          time: 'Time',
          deadline: 'Deadline',
          priority: 'Smart priority',
        })
          .map(([v, label]) => choice('sort', v, label, sort === v))
          .join('') +
        '<hr>' +
        menuItem('st-smart', 'Save a smart list', 'sliders') +
        (available.length
          ? '<hr><div class="caption">Filter by tag</div>' +
            choice('filter', '', 'All tags', !filter) +
            available.map((t) => choice('filter', t, t, t === filter)).join('')
          : ''),
    );
  }
  function moreMenu(el) {
    const id = view.startsWith('project:') ? view.slice(8) : '';
    menuAt(
      el,
      (id
        ? menuItem('project', 'Edit project', 'edit', data(id)) +
          menuItem('delete-project', 'Delete project', 'trash', data(id), 'danger') +
          '<hr>'
        : '') +
        (view.startsWith('smart:')
          ? menuItem('st-smart', 'Edit smart list', 'edit', data(view.slice(6)))
          : '') +
        (id ? menuItem('st-save-template', 'Save as template', 'duplicate', data(id)) : '') +
        (!moduleFor(view) && !['logbook', 'trash'].includes(view)
          ? menuItem('bulk', 'Select tasks', 'done')
          : '') +
        menuItem('st-capture', 'Quick capture', 'bolt') +
        menuItem('st-commands', 'Command palette', 'commands') +
        menuItem('go', 'Templates', 'duplicate', 'data-view="templates"') +
        (view === 'calendar' ? menuItem('st-export-schedule', 'Export schedule (.ics)', 'download') : '') +
        menuItem('search', 'Search tasks', 'search') +
        menuItem('project', 'New project', 'project') +
        menuItem('expand', 'Expand all lists', 'list') +
        '<hr>' +
        menuItem('undo', 'Undo', 'undo', undo.length ? '' : 'disabled') +
        menuItem('help', 'Keyboard shortcuts', 'help') +
        menuItem('settings', 'Settings & backups', 'gear'),
    );
  }
  function taskMenu(el, id) {
    const t = byId(id);
    const item = (act, label, name = '', cls = '', args = '') =>
      menuItem(act, label, name, data(id) + ' ' + args, cls);
    let html = '';
    if (t.deleted)
      html = item('restore', 'Restore', 'undo') + item('permanent', 'Delete forever', 'trash', 'danger');
    else {
      html = item('edit', 'Edit task', 'edit');
      if (!t.completed) {
        html +=
          '<hr>' +
          item('start-focus', 'Focus on task', 'timer') +
          item('breakdown', 'Break into steps', 'spark') +
          '<hr>' +
          item('schedule', 'Today', 'sun', '', 'data-value="day"') +
          item('schedule', 'This evening', 'moon', '', 'data-value="evening"') +
          item('schedule', 'Tomorrow', 'calendar', '', 'data-value="tomorrow"');
        if (sort === 'manual' && el.closest('.row').draggable) {
          const row = el.closest('.row');
          if (row.previousElementSibling.matches('.row'))
            html += item('move', 'Move up', 'up', '', 'data-value="up"');
          if (row.nextElementSibling) html += item('move', 'Move down', 'below', '', 'data-value="down"');
        }
      }
      html +=
        '<hr>' +
        item('duplicate', 'Duplicate', 'duplicate') +
        item('trash', 'Move to trash', 'trash', 'danger');
    }
    menuAt(el, html);
  }
  function openDialog(kind, title, html, focus) {
    pop.hidePopover();
    lastMessage?.();
    dialogKind = kind;
    modal.className = kind;
    modal.innerHTML =
      `<div class="modal-head"><h2 id="modal-title">${h(title)}</h2>${ib('close', 'Close', 'close')}</div>` +
      html;
    L.decorate(modal);
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    modal.querySelector(focus || 'button')?.focus({ preventScroll: true });
    baseline = signature();
  }
  function signature() {
    const form = modal.querySelector('#task-form, #project-form, form[data-module]');
    return form ? JSON.stringify([...new FormData(form)]) : '';
  }
  function dirty() {
    return modal.open && (baseline !== signature() || (dialogKind === 'editor' && studio.filesDirty()));
  }
  function closeDialog(force = false) {
    if (!force && dirty() && !window.confirm(L.t('Discard your unsaved changes?'))) return false;
    matches = [];
    modal.close();
    modal.innerHTML = '';
    dialogKind = '';
    draft = null;
    if (changed) refresh();
    tick();
    cloud?.onClose();
    if (pendingTask || pendingNotice) queueMicrotask(openReminder);
    return true;
  }
  const footer = (label, actions = '') =>
    `<div class="footer">${actions}<span class="space"></span>${button('close', 'Cancel', '', 'secondary')}<button class="primary" type="submit">${label}</button></div>`;
  function newTask(value) {
    const fields = { when: 'inbox', tags: filter ? [filter] : [] };
    if (view === 'today') fields.when = date;
    else if (view === 'upcoming') fields.when = M.addDays(date, 1);
    else if (['someday', 'anytime'].includes(view)) fields.when = view;
    else if (view.startsWith('project:')) {
      fields.projectId = view.slice(8);
      fields.when = 'anytime';
    } else if (view.startsWith('tag:')) {
      fields.tags = [...new Set([...fields.tags, view.slice(4)])];
      fields.when = 'anytime';
    }
    if (value === 'evening') {
      fields.when = date;
      fields.evening = true;
    }
    if (M.isDate(value)) fields.when = value;
    editTask(M.task(fields), true);
  }
  function checkLine(item = { text: '', done: false }) {
    return `<div class="check-line"><input type="checkbox" name="done" aria-label="Checklist item completed"${checked(item.done)}><input name="checktext" aria-label="Checklist item" value="${h(item.text)}" placeholder="List item" maxlength="500">${ib('remove-check', 'Remove item', 'close', '', 16)}</div>`;
  }
  function editTask(t, create = false) {
    draft = t;
    studio.beginEdit(t);
    const kind = M.isDate(t.when)
      ? t.when === date
        ? 'today'
        : t.when === M.addDays(date, 1)
          ? 'tomorrow'
          : 'date'
      : t.when;
    const projectOptions = state.projects.map((p) => option(p.id, p.name, t.projectId)).join('');
    const whenOptions = Object.entries({
      today: 'Today',
      tomorrow: 'Tomorrow',
      date: 'Choose date…',
      inbox: 'Inbox',
      anytime: 'Anytime',
      someday: 'Someday',
    })
      .map(([v, label]) => option(v, label, kind))
      .join('');
    const repeats = Object.entries({
      none: 'Never',
      daily: 'Daily',
      weekdays: 'Weekdays',
      weekly: 'Weekly',
      monthly: 'Monthly',
      yearly: 'Yearly',
    })
      .map(([v, label]) => option(v, label, t.repeat))
      .join('');
    const dateInput = 'type="date" min="0001-01-01" max="9999-12-31"';
    openDialog(
      'editor',
      create ? 'New task' : 'Edit task',
      `
 <form id="task-form" data-edit-id="${h(t.id)}" autocomplete="off">
 <input id="task-title" name="title" type="text" aria-label="Task title" maxlength="500" required placeholder="What needs doing?" value="${h(t.title)}">
 ${create ? '<div id="st-suggestion" aria-live="polite"></div>' : ''}
 <textarea rows="2" name="notes" placeholder="Add notes…" aria-label="Notes" maxlength="50000">${h(t.notes)}</textarea>
 ${studio.notesBar(t)}
 <div id="checks">${t.checklist.map(checkLine).join('')}</div>
 ${button('add-check', 'Add checklist item', 'plus', 'link', '', 16)}
 <div class="fields">
 <label><span>${icon('calendar', 15)} When</span><select name="when">${whenOptions}</select></label>
 <label><span>${icon('project', 15)} Project</span><select name="projectId">${option('', 'No project', t.projectId)}${projectOptions}</select></label>
 <label class="chosen"><span>Date</span><input ${dateInput} name="day" value="${M.isDate(t.when) ? t.when : date}"></label>
 <label class="evening"><input type="checkbox" name="evening"${checked(t.evening)}>${icon('moon', 15)} Evening</label>
 <label><span>${icon('flag', 15)} Deadline</span><input ${dateInput} name="deadline" value="${t.deadline}"></label>
 <label><span>${icon('clock', 15)} Time</span><input type="time" name="time" value="${t.time}"></label>
 <label><span>${icon('repeat', 15)} Repeat</span><select name="repeat">${repeats}</select></label>
 <label><span>${icon('tag', 15)} Tags</span><input name="tags" type="text" list="tag-suggestions" value="${h(t.tags.join(', '))}" placeholder="Work, errands"></label>
 <div class="alert-config">
 <label><span>${icon('bell', 15)} Reminder</span>
 <select name="reminder" aria-describedby="reminder-hint">${option('', 'Off', t.reminder == null ? '' : String(t.reminder))}${M.reminderMinutes.map((n) => option(String(n), n === 0 ? 'At task time' : n === 1440 ? '1 day before' : n === 120 ? '2 hours before' : n === 60 ? '1 hour before' : n + ' min before', String(t.reminder))).join('')}</select></label>
 <p id="reminder-hint"></p></div>
 <datalist id="tag-suggestions">${tags()
   .map((t) => option(t, t))
   .join('')}</datalist>
 </div>
 ${modules.sc.fields(t)}
 ${studio.advanced(t)}
 ${footer(create ? 'Add task' : 'Save changes', create ? '' : ib('trash', 'Move to trash', 'trash', data(t.id)))}
 </form>`,
      '#task-title',
    );
    updateFields();
    baseline = signature();
  }
  function updateFields(from) {
    const f = $('#task-form').elements;
    if (from === 'projectId' && f.projectId.value && f.when.value === 'inbox') f.when.value = 'anytime';
    if (from === 'when' && f.when.value === 'inbox') f.projectId.value = '';
    const scheduled = ['today', 'tomorrow', 'date'].includes(f.when.value),
      chosen = f.when.value === 'date';
    f.day.closest('label').hidden = !chosen;
    f.day.disabled = !chosen;
    f.day.required = chosen;
    f.evening.closest('label').hidden = !scheduled;
    f.evening.disabled = !scheduled;
    const ready = scheduled && !!f.time.value;
    f.reminder.disabled = !ready;
    const timeZone = draft.timeZone || DayReminders.zone();
    $('#reminder-hint').textContent = !ready
      ? L.t('Set a date and time to enable reminders.')
      : timeZone +
        ' · ' +
        L.t(cloud.current().premium && cloud.current().pushEnabled
          ? 'Background alerts on this device.'
          : 'Open Dayfold for alerts. More options in Settings.');
    f.repeat.disabled = !scheduled || !!draft.nextId;
    f.repeat.title = L.t(!scheduled
      ? 'Choose a date to repeat this task'
      : draft.nextId
        ? 'Edit the next occurrence to change this schedule'
        : '');
    modules.sc.preview();
  }
  function saveTask(form) {
    const f = form.elements;
    if (!f.title.value.trim()) {
      f.title.focus();
      throw new Error('Enter a task title.');
    }
    const create = !byId(draft.id);
    const reference = create ? M.today() : date;
    const when =
      { today: reference, tomorrow: M.addDays(reference, 1), date: f.day.value }[f.when.value] ||
      f.when.value;
    const checklist = $all('#checks .check-line')
      .map((line) => ({
        text: line.querySelector('[name=checktext]').value.trim(),
        done: line.querySelector('[name=done]').checked,
      }))
      .filter((i) => i.text);
    const extras = studio.readExtras(form);
    const place = modules.sc.readPlace(form);
    // A focus session can finish while this draft is open. Retain its exact
    // seconds unless the user explicitly edited the tracked time.
    if (!create && f.tracked.value === f.tracked.defaultValue) extras.spent = byId(draft.id).spent;
    const task = M.task({
      ...draft,
      ...extras,
      title: f.title.value,
      notes: f.notes.value,
      checklist,
      when,
      time: f.time.value,
      reminder: f.reminder.disabled || !f.reminder.value ? null : Number(f.reminder.value),
      timeZone: f.reminder.disabled || !f.reminder.value ? '' : draft.timeZone || DayReminders.zone(),
      evening: M.isDate(when) && f.evening.checked,
      deadline: f.deadline.value,
      repeat: f.repeat.value,
      cycle: modules.sc.rule(form, when),
      monthDay: when === draft.when ? draft.monthDay : 0,
      projectId: f.projectId.value,
      tags: f.tags.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      sample: false,
    });
    const tasks = create ? [task, ...state.tasks] : state.tasks.map((t) => (t.id === task.id ? task : t));
    const next = { ...state, tasks };
    let message = create ? 'Task added' : 'Changes saved';
    if (!task.completed && !M.list(next, view, date).some((t) => t.id === task.id))
      message = L.t('Saved to {date}', {date:L.t(labels[task.when]) || pretty(task.when)});
    collapsed.delete(task.evening ? 'This Evening' : 'Daytime');
    collapsed.delete('Tasks');
    collapsed.delete(eventDate(task));
    if (save(next, message)) {
      modules.sc.savePlace(task, place);
      closeDialog(true);
      (
        main.querySelector('[data-action=edit][data-id="' + task.id + '"]') ||
        main.querySelector('[data-action=new]') ||
        main
      ).focus({ preventScroll: true });
    }
  }
  function editProject(id) {
    const p = proj(id) || { name: '', color: colors[state.projects.length % colors.length] };
    const palette = [...new Set(colors.concat(p.color))];
    openDialog(
      'project-form',
      id ? 'Edit project' : 'New project',
      `<form id="project-form" ${data(id || '')}>
 <label>Project name<input type="text" name="name" maxlength="100" required placeholder="Project name" value="${h(p.name)}"></label>
 <fieldset><legend>Color</legend><div class="colors">${palette.map((color, i) => `<label style="--swatch:${color}"><input type="radio" name="color" aria-label="${['Purple', 'Green', 'Orange', 'Pink', 'Blue', 'Red', 'Cyan', 'Gray'][i] || 'Current color'}" value="${color}"${checked(color === p.color)}>${icon('check', 16)}</label>`).join('')}</div></fieldset>
 ${footer(id ? 'Save changes' : 'Create project')}</form>`,
      '[name=name]',
    );
  }
  function saveProject(form) {
    const name = form.elements.namedItem('name').value.trim(),
      id = form.dataset.id || M.task().id;
    if (!name) throw new Error('Enter a project name.');
    if (state.projects.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase()))
      throw new Error('A project already has that name.');
    const project = { name, id, color: form.elements.color.value, sample: false };
    const projects = form.dataset.id
      ? state.projects.map((p) => (p.id === id ? project : p))
      : [...state.projects, project];
    if (save({ ...state, projects }, 'Project saved')) {
      closeDialog(true);
      collapsed.delete('Projects');
      go('project:' + id);
    }
  }
  function search() {
    openDialog(
      'search',
      'Search',
      `<div class="search-input">${icon('search', 20)}<input type="search" aria-label="Search tasks and projects" placeholder="Tasks, notes, projects or tags…" autocomplete="off" id="query"></div><div id="results"></div>`,
      '#query',
    );
    results('');
  }
  let matches = [],
    resultOffset = 0;
  function appendResults(focus) {
    const result = $('#results');
    result.querySelector('[data-action=more-results]')?.remove();
    const start = resultOffset;
    const page = matches.slice(start, start + batch.results);
    resultOffset += page.length;
    result.insertAdjacentHTML(
      'beforeend',
      page
        .map((t) =>
          button(
            'found',
            '<span>' + h(t.title) + '</span>' + (t.completed ? '<small>Logbook</small>' : ''),
            t.completed ? 'done' : 'list',
            'menu-item',
            data(t.id),
          ),
        )
        .join('') +
        (matches.length > resultOffset ? button('more-results', 'Show more results', 'down', 'link') : ''),
    );
    if (focus) result.querySelectorAll('[data-action=found]')[start]?.focus();
  }
  function results(query) {
    const q = query.toLowerCase().trim();
    const projects = state.projects.filter((p) => p.name.toLowerCase().includes(q));
    if (!searchIndex)
      searchIndex = state.tasks
        .filter((t) => !t.deleted)
        .map((t) => ({
          task: t,
          text: [
            t.title,
            t.notes,
            ...t.tags,
            proj(t.projectId)?.name || '',
            ...t.checklist.map((c) => c.text),
          ]
            .join('\n')
            .toLowerCase(),
        }));
    matches = [];
    for (const entry of searchIndex) if (!q || entry.text.includes(q)) matches.push(entry.task);
    resultOffset = 0;
    const result = $('#results');
    result.innerHTML =
      (projects.length
        ? '<div class="caption">Projects</div>' +
          projects
            .map((p) =>
              button(
                'go',
                projectRing(p, 16) + h(p.name),
                '',
                'menu-item',
                'data-view="project:' + p.id + '"',
              ),
            )
            .join('')
        : '') + (matches.length ? '<div class="caption">Tasks · ' + matches.length + '</div>' : '');
    appendResults(false);
    if (!result.children.length) result.innerHTML = '<p class="muted">No matching tasks or projects.</p>';
    L.decorate(result);
    result.scrollTop = 0;
  }
  window.addEventListener('dayfold:language', () => {
    calendars.clear();
    render();
    if (modal.querySelector('[data-day-language]')) {
      settings();
      modal.querySelector('[data-day-language]')?.focus();
    }
  });
  function settings() {
    const samples = state.tasks.some((t) => t.sample) || state.projects.some((p) => p.sample);
    openDialog(
      'settings',
      'Settings',
      `
 <section><h3>Appearance & sidebar</h3><label class="day-language">Language on this device<select data-day-language></select></label><div class="actions">${button('st-appearance', 'Customize', 'sliders', 'secondary')}${button('st-commands', 'Commands', 'commands', 'secondary')}</div></section>
 <section id="account-card">${preferences.accountCard()}</section>
 <section id="alerts-card">${preferences.alertsCard()}</section>
 <section><h3>Workspace</h3><div class="actions">${button('v4-privacy','Privacy & history','lock','secondary')}${button('v4-compact','Today widget','today','secondary')}</div></section>
 <section><h3>Connected services</h3><div class="actions">${button('connections', 'Calendars & sharing', 'calendar', 'secondary')}${button('membership', 'Membership', 'lock', 'secondary')}</div></section>
 <section><h3>Backups</h3><p>Export the entire planner, including attachments. Import replaces tasks, projects, habits, goals, reports and settings.</p>
 <div class="actions">${button('export', 'Export backup', 'download', 'secondary')}${button('import', 'Import backup', 'upload', 'secondary')}</div>
 <input id="import" type="file" accept=".json,application/json" hidden></section>
 ${samples ? `<section><h3>Sample planner</h3><p>Remove the example tasks and unused sample projects. Tasks you created or edited will stay.</p>${button('remove-samples', 'Clear sample data', 'trash', 'secondary danger')}</section>` : ''}
 <section><h3>Dayfold 4.0</h3><p>Open source · MIT license</p>${button('help', 'Keyboard shortcuts', 'help', 'link')}</section>`,
    );
  }
  function help() {
    const mod = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';
    openDialog(
      'help',
      'Keyboard shortcuts',
      Object.entries({
        'New task': 'N',
        'Quick capture': 'Q',
        'Command palette': mod + ' Shift K',

        Search: mod + ' K',
        Today: '1',
        Inbox: '2',
        Upcoming: '3',
        'Toggle sidebar': '[',
        'Save task': mod + ' Enter',
        Undo: mod + ' Z',
        Redo: mod + ' Shift Z',
        Close: 'Esc',
      })
        .map(([name, key]) => `<div class="shortcut">${name}<kbd>${key}</kbd></div>`)
        .join(''),
    );
  }
  function download(raw, name) {
    const link = document.createElement('a');
    const calendar = name === 'reminders' || name === 'schedule';
    link.href = URL.createObjectURL(
      new Blob([raw], { type: calendar ? 'text/calendar;charset=utf-8' : 'application/json' }),
    );
    link.download = 'dayfold-' + name + '-' + date + (calendar ? '.ics' : '.json');
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  async function loadBackup(file) {
    if (!file) return;
    const originalDB = db,
      originalState = state;
    if (file.size > 96 * 1024 * 1024) throw new Error('This backup exceeds 96 MB.');
    let incoming;
    try {
      const raw=JSON.parse(await file.text());
      if(raw?.format==='dayfold-encrypted'){
        modules.v4.importArchive(raw);
        return;
      }
      incoming = M.validate(raw);
    } catch {
      throw new Error('This file is not a valid Dayfold backup. Your planner is unchanged.');
    }
    if (!modal.open || dialogKind !== 'settings' || changed) return;
    if (db !== originalDB || state !== originalState)
      throw new Error('Your planner changed during import. Review it before trying again.');
    const timerKey = db.key + '.focus.v1';
    const savedTimer = localStorage.getItem(timerKey);
    if (
      confirm(
        'Replace this entire planner, including settings and activity, with ' +
          plural(incoming.tasks.length) +
          ' and ' +
          incoming.projects.length +
          ' projects from the backup?' +
          (savedTimer ? ' This resets the Focus timer and discards any unlogged interval.' : ''),
      )
    ) {
      write(() => {
        if (db !== originalDB || localStorage.getItem(timerKey) !== savedTimer)
          throw new Error('Your planner or timer changed during import. Review it before trying again.');
        if (save(incoming, 'Backup restored')) {
          localStorage.removeItem(timerKey);
          rhythm.reset();
          closeDialog(true);
          go('today');
        }
      });
    }
  }
  function removeSamples() {
    if (!confirm(L.t('Remove the example tasks and unused example projects?'))) return;
    const tasks = M.unlinkMissing(state.tasks.filter((t) => !t.sample));
    const projects = state.projects
      .filter((p) => !p.sample || tasks.some((t) => t.projectId === p.id))
      .map((p) => ({ ...p, sample: false }));
    if (save({ ...state, tasks, projects }, 'Sample data removed')) {
      closeDialog(true);
      go('today');
    }
  }

  function reorder(id, target, below) {
    if (id === target) return;
    const tasks = state.tasks.filter((t) => t.id !== id);
    const index = tasks.findIndex((t) => t.id === target);
    if (index < 0 || !byId(id)) return;
    tasks.splice(index + (below ? 1 : 0), 0, byId(id));
    save({ ...state, tasks }, 'Order updated');
  }
  function panel() {
    document.body.classList.toggle(mobile.matches ? 'expanded' : 'compact');
    syncPanel();
    if (side.inert) main.querySelector('[data-action=panel]').focus();
    else side.querySelector('[data-action=panel]').focus();
  }
  function action(el) {
    const { action: a, id, value, view: next } = el.dataset;
    const t = state && id ? byId(id) : null;
    if (!['taskmenu', 'more', 'view'].includes(a)) pop.hidePopover();
    switch (a) {
      case 'start-focus':
        rhythm.focus(id).catch(report);
        break;
      case 'breakdown':
        assistant.breakdown(id);
        break;
      case 'bulk':
        resetBulk();
        bulk = true;
        render();
        break;
      case 'exit-bulk':
        resetBulk();
        render();
        break;
      case 'select-row':
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        render();
        break;
      case 'select-all': {
        const ids = list(view)
          .filter((item) => !filter || item.tags.includes(filter))
          .map((item) => item.id);
        selected = selected.size === ids.length ? new Set() : new Set(ids);
        render();
        break;
      }
      case 'raw':
        download(damaged, 'recovery');
        break;
      case 'reload':
        location.reload();
        break;
      case 'recover':
        if (
          confirm(
            db.key === 'dayfold.v1'
              ? 'Permanently replace unreadable data with an empty planner? Download the saved data first.'
              : 'Remove this damaged device copy and request a fresh cloud download? Download the damaged data first.',
          )
        ) {
          if (db.key === 'dayfold.v1') db.recover(damaged, initial());
          else {
            if (localStorage.getItem(db.key) !== damaged)
              throw new Error('This planner has changed. Reload first.');
            localStorage.removeItem(db.key + '.linked');
            localStorage.removeItem(db.key);
          }
          localStorage.removeItem(db.key + '.focus.v1');
          location.reload();
        }
        break;
      case 'panel':
        panel();
        break;
      case 'go':
        go(next);
        break;
      case 'section':
        if (collapsed.has(value)) collapsed.delete(value);
        else collapsed.add(value);
        render();
        break;
      case 'expand':
        collapsed.clear();
        render();
        break;
      case 'view':
        viewMenu(el);
        break;
      case 'sort':
        sort = value;
        visibleRows = batch.first;
        render();
        break;
      case 'filter':
      case 'reset-filter':
        filter = value || '';
        visibleRows = batch.first;
        render();
        break;
      case 'load-more':
        appendRows(el, true);
        break;
      case 'more-results':
        appendResults(true);
        break;
      case 'more':
        moreMenu(el);
        break;
      case 'new':
        newTask(value);
        break;
      case 'edit':
        editTask(t);
        break;
      case 'found': {
        closeDialog();
        if (!state) break;
        const latest = byId(id);
        if (latest && !latest.deleted) editTask(latest);
        else notify('That task is no longer available.');
        break;
      }
      case 'toggle':
        save(
          M.toggle(state, id, date),
          t.completed
            ? 'Task reopened'
            : t.repeat !== 'none' && !t.nextId && M.nextDate(t, date)
              ? 'Completed · Next occurrence scheduled'
              : 'Task completed',
        );
        break;
      case 'taskmenu':
        taskMenu(el, id);
        break;
      case 'duplicate': {
        const copy = M.task({
          ...t,
          id: undefined,
          spent: 0,
          stage: 'todo',
          completed: '',
          nextId: '',
          sample: false,
          checklist: t.checklist.map((i) => ({ ...i, done: false })),
        });
        save({ ...state, tasks: [...state.tasks, copy] }, 'Task duplicated');
        break;
      }
      case 'move': {
        const row = anchor.closest('.row'),
          below = value === 'down';
        const target = below ? row.nextElementSibling : row.previousElementSibling;
        if (target?.dataset.id) reorder(id, target.dataset.id, below);
        break;
      }
      case 'schedule':
        changeTask(
          id,
          {
            when: value === 'tomorrow' ? M.addDays(date, 1) : date,
            evening: value === 'evening',
            monthDay: 0,
            sample: false,
          },
          'Task rescheduled',
        );
        break;
      case 'trash':
        if (dirty() && !confirm(L.t('Discard unsaved edits and move this task to Trash?'))) break;
        if (changeTask(id, { deleted: date }, 'Task moved to trash') && modal.open) closeDialog(true);
        break;
      case 'restore':
        changeTask(id, { deleted: '' }, 'Task restored');
        break;
      case 'permanent':
      case 'empty-trash':
        if (
          confirm(
            L.t(a === 'permanent' ? 'Delete this task permanently?' : 'Permanently delete all tasks in Trash?'),
          )
        ) {
          if (
            save(
              {
                ...state,
                tasks: M.unlinkMissing(
                  state.tasks.filter((t) => (a === 'permanent' ? t.id !== id : !t.deleted)),
                ),
              },
              'Deleted permanently',
              false,
            )
          ) {
            undo = [];
            redo = [];
          }
        }
        break;
      case 'project':
        editProject(id);
        break;
      case 'delete-project':
        if (confirm(L.t('Delete this project? Its tasks will stay in the planner without a project.'))) {
          if (
            save(
              {
                ...state,
                projects: state.projects.filter((p) => p.id !== id),
                tasks: state.tasks.map((t) => (t.projectId === id ? { ...t, projectId: '' } : t)),
              },
              'Project deleted',
            )
          )
            go('today');
        }
        break;
      case 'close':
        closeDialog();
        break;
      case 'add-check':
        $('#checks').insertAdjacentHTML('beforeend', checkLine());
        $('#checks .check-line:last-child [name=checktext]').focus();
        break;
      case 'remove-check':
        el.parentElement.remove();
        break;
      case 'search':
        search();
        break;
      case 'connections':
        Promise.resolve(modules.cn.open()).catch(report);
        break;
      case 'membership':
        Promise.resolve(modules.mb.open()).catch(report);
        break;
      case 'settings':
        settings();
        break;
      case 'open-reminder':
        if (modal.open && !closeDialog()) break;
        pendingTask = toastTask?.id;
        pendingNotice = DayReminders.route(toastTask);
        openReminder();
        break;
      case 'help':
        help();
        break;
      case 'export':
        download(JSON.stringify(state, null, 2), 'backup');
        break;
      case 'st-export-schedule': {
        const calendar = DayCalendar.schedule(state);
        if (!calendar)
          throw new Error('Schedule one of your own tasks first. Example tasks stay out of exports.');
        download(calendar, 'schedule');
        break;
      }
      case 'import':
        $('#import').click();
        break;
      case 'remove-samples':
        removeSamples();
        break;
      case 'undo':
      case 'redo':
        historyStep(a === 'undo');
        break;
      default:
        const mod = modules[a.split('-')[0]];
        if (mod) Promise.resolve(mod.action(el)).catch(report);
        else preferences?.action(el).catch(report);
    }
  }
  const writes = new Set([
    'toggle',
    'duplicate',
    'move',
    'schedule',
    'trash',
    'restore',
    'permanent',
    'empty-trash',
    'delete-project',
    'remove-samples',
    'undo',
    'redo',
    'recover',
  ]);
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button[data-action]');
    if (!el) return;
    const keyboard = e.detail === 0;
    const { action: a } = el.dataset;
    const trigger = pop.contains(el) ? anchor : el;
    const perform = () => {
      try {
        action(el);
      } catch (error) {
        report(error);
      }
      if (
        keyboard &&
        !['go', 'load-more'].includes(a) &&
        !modal.open &&
        !pop.matches(':popover-open') &&
        (!el.isConnected || pop.contains(el))
      ) {
        const replacement = $all('#shell [data-action]').find(
          (b) =>
            b.dataset.action === trigger.dataset.action &&
            b.dataset.id === trigger.dataset.id &&
            b.dataset.value === trigger.dataset.value &&
            b.dataset.view === trigger.dataset.view,
        );
        (replacement || main).focus({ preventScroll: true });
      }
    };
    if (writes.has(a)) write(perform);
    else perform();
  });
  modal.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeDialog();
  });
  main.addEventListener('submit', submitTool);
  modal.addEventListener('submit', (e) => {
    e.preventDefault();
    if (submitTool(e)) return;
    if (e.target.matches('[data-account-form]')) {
      preferences.submit(e.target).catch(report);
      return;
    }
    write(() => {
      if (!e.target.isConnected) return;
      if (e.target.id === 'task-form') saveTask(e.target);
      else if (e.target.id === 'project-form') saveProject(e.target);
    });
  });
  modal.addEventListener('input', (e) => {
    if (e.target.id === 'query') results(e.target.value);
    if (dialogKind === 'editor' && e.target.name === 'time') updateFields('time');
  });
  modal.addEventListener('change', (e) => {
    if (e.target.id === 'import') {
      loadBackup(e.target.files[0]).catch(report);
      e.target.value = '';
    } else if (dialogKind === 'editor' && ['when', 'projectId', 'time', 'reminder'].includes(e.target.name))
      updateFields(e.target.name);
  });
  function cycle(e, buttons) {
    if (!buttons.length) return;
    e.preventDefault();
    const dir = e.key === 'ArrowDown' ? 1 : -1;
    const i = buttons.indexOf(document.activeElement);
    buttons[
      i < 0 ? (dir === 1 ? 0 : buttons.length - 1) : (i + dir + buttons.length) % buttons.length
    ].focus();
  }
  document.addEventListener('keydown', (e) => {
    if (!state || e.isComposing || e.altKey || e.defaultPrevented) return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if (pop.matches(':popover-open')) {
      if (['arrowdown', 'arrowup'].includes(key)) cycle(e, $all('#pop button:enabled'));
      if (key === 'escape') {
        e.preventDefault();
        pop.hidePopover();
        anchor?.focus();
      }
      return;
    }
    if (mod && key === 'k' && e.shiftKey && !modal.open) {
      e.preventDefault();
      studio.commands();
      return;
    }
    if (mod && key === 'k' && (!modal.open || dialogKind === 'search')) {
      e.preventDefault();
      search();
      return;
    }
    if (mod && key === 'enter' && modal.open) {
      e.preventDefault();
      modal.querySelector('form')?.requestSubmit();
      return;
    }
    if (modal.open) {
      if (dialogKind === 'search') {
        if (['arrowdown', 'arrowup'].includes(key)) cycle(e, $all('#results button'));
        if (key === 'enter' && e.target.id === 'query') {
          e.preventDefault();
          $('#results button')?.click();
        }
      }
      if (key === 'enter' && e.target.name === 'checktext') {
        e.preventDefault();
        if (e.target.value.trim()) $('[data-action=add-check]').click();
      }
      return;
    }
    if (e.target.closest('textarea,input,select,[contenteditable]')) return;
    if (mod) {
      if (key === 'z' || key === 'y') {
        e.preventDefault();
        write(() => historyStep(key === 'z' && !e.shiftKey));
      }
      return;
    }
    if (key === 'escape' && bulk) {
      resetBulk();
      render();
      return;
    }
    if (key === 'q') {
      e.preventDefault();
      studio.capture();
      return;
    }
    if (key === 'n') {
      e.preventDefault();
      newTask();
    } else if (key === '/') {
      e.preventDefault();
      search();
    } else if (['1', '2', '3'].includes(key)) go(['today', 'inbox', 'upcoming'][Number(key) - 1]);
    else if (key === '?') help();
    else if (key === '[' || (key === 'escape' && mobile.matches && !side.inert)) panel();
  });
  function clearDrag() {
    for (const el of $all('.before,.after,.dragging')) el.classList.remove('before', 'after', 'dragging');
  }
  main.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.row[draggable]');
    if (!row) return;
    dragged = row;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', row.dataset.id);
    row.classList.add('dragging');
  });
  function dragTarget(e) {
    const target = e.target.closest('.row[draggable]');
    if (!dragged || !target || target === dragged || target.parentElement !== dragged.parentElement) return;
    e.preventDefault();
    const rect = target.getBoundingClientRect(),
      below = e.clientY > rect.y + rect.height / 2;
    if (e.type === 'drop') {
      const id = dragged.dataset.id;
      write(() => reorder(id, target.dataset.id, below));
      dragged = null;
      clearDrag();
    } else {
      for (const el of $all('.before,.after')) el.classList.remove('before', 'after');
      target.classList.add(below ? 'after' : 'before');
    }
  }
  main.addEventListener('dragover', dragTarget);
  main.addEventListener('drop', dragTarget);
  document.addEventListener('dragend', () => {
    dragged = null;
    clearDrag();
  });
  function tick() {
    if (state && date !== M.today() && !modal.open) {
      date = M.today();
      render();
    }
  }
  setInterval(tick, 30000);
  window.addEventListener('focus', tick);
  window.addEventListener('resize', () => pop.hidePopover());
  // A queued scroll from bringing the trigger into view can arrive after click.
  main.addEventListener('scroll', () => {
    if (main.scrollTop !== menuScroll) pop.hidePopover();
  });
  mobile.addEventListener('change', () => {
    document.body.classList.remove('expanded');
    if (state) render();
  });
  window.addEventListener('beforeunload', (event) => {
    if (dirty()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  window.addEventListener('popstate', (event) => {
    if (!state) return;
    if (modal.open && !closeDialog()) {
      history.pushState({ dayfold: view, historyScope }, '');
      return;
    }
    go(event.state?.historyScope === historyScope ? event.state.dayfold : 'today', false);
  });
  if (location.protocol === 'https:' || location.protocol === 'http:') {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = './manifest.webmanifest';
    document.head.append(link);
    if ('serviceWorker' in navigator)
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .catch(() => notify('Offline access is unavailable in this browser.'));
  }
  write(start);
})();
