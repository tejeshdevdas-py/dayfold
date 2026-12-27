// Optional calendars and shared boards. Only an explicit action crosses the
// boundary between a private task and an external calendar or shared project.
(() => {
  'use strict';
  const M = globalThis.DayModel || (typeof require === 'function' && require('./model.js'));
  const provider = {
    google: { name: 'Google Calendar', base: 'https://www.googleapis.com/calendar/v3/calendars/primary' },
    outlook: { name: 'Outlook', base: 'https://graph.microsoft.com/v1.0/me/calendar' },
  };
  const login = 'https://login.microsoftonline.com/common/oauth2/v2.0/';
  const scope = 'https://graph.microsoft.com/Calendars.ReadWrite';
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const googleId = /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/;
  const assert = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const safeId = (value) =>
    typeof value === 'string' && /^[a-zA-Z0-9_+=@.-]{1,2048}$/.test(value) && !['.', '..'].includes(value);
  const encode = (bytes) =>
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
  const digest = async (text) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const keyFor = async (text) =>
    Array.from(await digest(text), (b) => b.toString(16).padStart(2, '0')).join('');
  const pad = (n) => String(n).padStart(2, '0');
  const network = {
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  };

  async function authorize(kind, client, signal) {
    const google = kind === 'google';
    assert((google ? googleId : uuid).test(client), 'Enter a valid public client ID.');
    assert(
      globalThis.isSecureContext && location.protocol !== 'file:',
      'Open Dayfold on HTTPS or localhost.',
    );
    const redirect = new URL('./calendar-auth.html', location.href).href;
    const state = random(),
      verifier = random();
    const popup = window.open('about:blank', '_blank', 'popup,width=520,height=660');
    assert(popup, 'Allow pop-ups for Dayfold and try again.');
    const channel = globalThis.BroadcastChannel && new BroadcastChannel('dayfold-calendar-' + state);
    let receive, cancel, timeout, poll;
    try {
      const url = google
        ? redirect + '#' + new URLSearchParams({ google: client, state })
        : login +
          'authorize?' +
          new URLSearchParams({
            client_id: client,
            redirect_uri: redirect,
            response_type: 'code',
            response_mode: 'fragment',
            scope,
            prompt: 'select_account',
            state,
            code_challenge_method: 'S256',
            code_challenge: encode(await digest(verifier)),
          });
      const reply = await new Promise((resolve, reject) => {
        cancel = () => reject(new Error('Calendar connection canceled. Try again when ready.'));
        receive = (event) => {
          if (event.origin !== location.origin || (event.target !== channel && event.source !== popup))
            return;
          if (event.data?.type === 'dayfold-calendar' && event.data.state === state) resolve(event.data);
        };
        if (signal.aborted) return cancel();
        window.addEventListener('message', receive);
        channel?.addEventListener('message', receive);
        signal.addEventListener('abort', cancel, { once: true });
        timeout = setTimeout(cancel, 180000);
        // A provider can sever window.opener via COOP. The same-origin
        // BroadcastChannel still returns its state-bound response.
        if (google || !channel)
          poll = setInterval(() => {
            if (popup.closed) cancel();
          }, 1200);
        popup.location.replace(url);
      });
      if (google) return { token: reply.token, expires: reply.expires };
      assert(typeof reply.code === 'string' && reply.code, 'Outlook access was canceled.');
      const response = await fetch(login + 'token', {
        ...network,
        method: 'POST',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        body: new URLSearchParams({
          client_id: client,
          grant_type: 'authorization_code',
          code: reply.code,
          redirect_uri: redirect,
          code_verifier: verifier,
          scope,
        }),
      });
      assert(response.ok, 'Outlook declined the connection. Check the SPA redirect URI and client ID.');
      const result = await response.json();
      return { token: result.access_token, expires: result.expires_in };
    } finally {
      clearTimeout(timeout);
      clearInterval(poll);
      if (receive) window.removeEventListener('message', receive);
      if (cancel) signal.removeEventListener('abort', cancel);
      channel?.close();
      popup.close();
    }
  }

  function normalize(kind, event) {
    const google = kind === 'google';
    if (!safeId(event?.id) || event.status === 'cancelled' || event.isCancelled) return null;
    const allDay = google ? !!event.start?.date : event.isAllDay;
    const title = (google ? event.summary : event.subject)?.trim();
    if (!title || title.length > 500) return null;
    const start = event.start?.dateTime,
      end = event.end?.dateTime;
    let when,
      time = '',
      estimate = 0;
    if (allDay) {
      when = google ? event.start.date : start?.slice(0, 10);
      if (!M.isDate(when)) return null;
    } else {
      const instant = (value) =>
        Date.parse(!google && !/Z$|[+-]\d\d:\d\d$/.test(value) ? value + 'Z' : value);
      const at = instant(start),
        until = instant(end);
      if (!Number.isFinite(at) || !Number.isFinite(until) || until <= at) return null;
      const local = new Date(at);
      when =
        String(local.getFullYear()).padStart(4, '0') +
        '-' +
        pad(local.getMonth() + 1) +
        '-' +
        pad(local.getDate());
      time = pad(local.getHours()) + ':' + pad(local.getMinutes());
      estimate = Math.round((until - at) / 60000);
      if (!M.isDate(when) || estimate > 1440 || estimate < 1) return null;
    }
    const etag = google ? event.etag : event['@odata.etag'];
    const writable =
      !!etag &&
      !event.attendees?.length &&
      !event.attendeesOmitted &&
      (google
        ? event.organizer?.self &&
          !event.recurringEventId &&
          !event.recurrence &&
          !event.locked &&
          (!event.eventType || event.eventType === 'default')
        : event.isOrganizer && event.type === 'singleInstance' && !event.isOnlineMeeting) &&
      (!allDay || (google ? event.end?.date : end?.slice(0, 10)) === M.addDays(when, 1));
    return { id: event.id, title, when, time, estimate, etag, writable: !!writable };
  }

  function eventBody(kind, task, transaction) {
    assert(
      M.isDate(task.when) && task.title && !task.completed && !task.deleted && !task.sample,
      'Choose an open, scheduled task.',
    );
    const google = kind === 'google';
    const body = google ? { summary: task.title } : { subject: task.title, isAllDay: !task.time };
    if (transaction) body[google ? 'id' : 'transactionId'] = transaction;
    if (!task.time) {
      const day = (date) => (google ? { date } : { dateTime: date + 'T00:00:00', timeZone: 'UTC' });
      body.start = day(task.when);
      body.end = day(M.addDays(task.when, 1));
    } else {
      const start = new Date(task.when + 'T' + task.time + ':00');
      assert(
        pad(start.getHours()) + ':' + pad(start.getMinutes()) === task.time,
        'Choose an existing wall time on this daylight-saving transition.',
      );
      const stamp = (date) =>
        google
          ? { dateTime: date.toISOString() }
          : { dateTime: date.toISOString().slice(0, -1), timeZone: 'UTC' };
      body.start = stamp(start);
      body.end = stamp(new Date(start.getTime() + (task.estimate || 30) * 60000));
    }
    return body;
  }

  // All bearer requests use fixed provider routes. Never fetch a nextLink,
  // callback URL, event body or planner setting as an arbitrary URL.
  async function request(session, path = '', method = 'GET', body, etag) {
    const { kind, token, until, signal } = session;
    assert(
      Object.hasOwn(provider, kind) && /^($|\?|\/(?:events|calendarView)(?:[/?]|$))/.test(path),
      'Unsupported calendar route.',
    );
    assert(token && Date.now() < until, 'Your calendar session expired. Reconnect to continue.');
    const url = new URL(provider[kind].base + path);
    assert(
      url.origin + url.pathname === provider[kind].base || url.href.startsWith(provider[kind].base + '/'),
      'Invalid calendar route.',
    );
    const headers = { Authorization: 'Bearer ' + token };
    if (body) headers['Content-Type'] = 'application/json';
    if (etag) headers['If-Match'] = etag;
    if (kind === 'outlook') headers.Prefer = 'outlook.timezone="UTC"';
    const response = await fetch(url.href, {
      ...network,
      method,
      headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    });
    if (response.status === 401) session.until = 0;
    assert(
      ![409, 412].includes(response.status),
      'Calendar changed. Refresh and review both versions before continuing.',
    );
    if (response.status === 404 || response.status === 410) {
      if (method === 'GET' && path.startsWith('/events/')) return null;
    }
    assert(
      response.ok,
      response.status === 401
        ? 'Calendar session expired. Reconnect to continue.'
        : 'Calendar request failed (' + response.status + '). Check permissions and refresh before retrying.',
    );
    return response.json();
  }

  async function listEvents(session, date) {
    const google = session.kind === 'google';
    const start = new Date(date + 'T00:00:00').toISOString();
    const end = new Date(M.addDays(date, 30) + 'T00:00:00').toISOString();
    const params = new URLSearchParams(
      google
        ? {
            timeMin: start,
            timeMax: end,
            singleEvents: 'true',
            orderBy: 'startTime',
            maxResults: 100,
            fields: 'nextPageToken,items(id,summary,start,end,status,etag)',
          }
        : {
            startDateTime: start,
            endDateTime: end,
            $top: 100,
            $select: 'id,subject,start,end,isAllDay,isCancelled',
          },
    );
    const root = google ? '/events?' : '/calendarView?';
    let path = root + params;
    const events = [];
    for (let page = 0; page < 5; page++) {
      const response = await request(session, path);
      for (const raw of (google ? response.items : response.value) || []) {
        const event = normalize(session.kind, raw);
        if (event) events.push(event);
      }
      if (google && response.nextPageToken) {
        params.set('pageToken', response.nextPageToken);
        path = root + params;
      } else if (!google && response['@odata.nextLink']) {
        const next = new URL(response['@odata.nextLink']);
        assert(
          next.origin + next.pathname === provider.outlook.base + '/calendarView',
          'Outlook returned an unexpected page address.',
        );
        path = '/calendarView' + next.search;
      } else return { events, more: false };
    }
    return { events, more: true };
  }

  function create(ctx) {
    const { h, modal } = ctx;
    let session,
      board,
      listing = [],
      events = [],
      kind = 'google',
      busy = false,
      version = 0;
    let controller = new AbortController();
    const account = () => ctx.cloud.current();
    const button = (action, title, id = '', cls = 'secondary') =>
      ctx.button('cn-' + action, h(title), '', cls, 'data-key="' + h(id) + '"');
    const back = () => button('open', 'Connections', '', 'link');
    const row = (title, details, actions = '') =>
      '<div class="cn-row"><div><strong>' +
      h(title) +
      '</strong><small>' +
      h(details) +
      '</small></div><div class="cn-tools">' +
      actions +
      '</div></div>';
    const form = (mode, fields, save, id = '') =>
      '<form data-module="cn" data-mode="' +
      mode +
      '" data-key="' +
      h(id) +
      '">' +
      fields +
      '<button class="primary" type="submit">' +
      h(save) +
      '</button></form>';
    const field = (name, label, value = '', attrs = '') =>
      '<label>' + h(label) + '<input name="' + name + '" value="' + h(value) + '" ' + attrs + '></label>';
    const panel = (title, html, focus) => {
      if (busy && (!modal.open || !modal.classList.contains('connections'))) return;
      ctx.openDialog(
        'connections',
        title,
        '<div class="cn-body"><p class="cn-status" role="status"></p>' + html + '</div>',
        focus,
      );
    };
    const message = (text) => {
      const area = modal.querySelector('.cn-status');
      if (area) {
        area.textContent = text;
        area.scrollIntoView({ block: 'nearest' });
      } else ctx.notify(text);
    };
    const linked = () =>
      ctx
        .records('calendar_')
        .filter(
          (r) =>
            r.calendar === session?.calendar &&
            r.kind === session?.kind &&
            safeId(r.event) &&
            typeof r.task === 'string',
        );
    const task = (id) => ctx.state().tasks.find((t) => t.id === id);
    const when = (item) =>
      [item.when, item.time, item.time && (item.estimate || 30) + ' min'].filter(Boolean).join(' · ');
    const clear = () => {
      version++;
      controller.abort();
      controller = new AbortController();
      busy = false;
      board = session = reviewed = undefined;
      listing = events = [];
    };
    function open() {
      const user = account();
      panel(
        'Connections',
        '<h3>Calendars</h3><p>Review and sync one event at a time. Calendar access lasts for this tab.</p>' +
          Object.entries(provider)
            .map(([id, p]) =>
              row(
                p.name,
                session?.kind === id ? session.name : 'Primary calendar',
                button('provider', session?.kind === id ? 'Review' : 'Connect', id),
              ),
            )
            .join('') +
          '<h3>Shared projects</h3><p>Collaborate on a separate task list. Everyone invited must accept before they can edit.</p>' +
          (user.legacy ? '<p>Shared lists require the Dayfold 4 database upgrade. Refresh the app after installation.</p>' : row(
            user.email || 'Dayfold account',
            user.userId ? 'Invitation ID · ' + user.userId : 'Sign in to share projects.',
            user.userId
              ? button('boards', 'View projects')
              : ctx.button('account', 'Sign in', '', 'secondary'),
          )),
      );
    }
    function connect() {
      const defaults = globalThis.DayfoldConfig || {};
      const preset = kind === 'google' ? defaults.googleCalendarClientId : defaults.outlookClientId;
      const key = localStorage.getItem('dayfold.calendar.' + kind) || preset || '';
      panel(
        provider[kind].name,
        back() +
          '<p>Use a public OAuth client ID. Never enter a secret. The ID stays on this device.</p>' +
          form(
            'login',
            field('client', 'Public client ID', key, 'required maxlength="256" autocomplete="off"'),
            'Connect',
          ) +
          '<p>' +
          h(
            kind === 'google'
              ? 'Register this JavaScript origin'
              : 'Register this single-page app redirect URI',
          ) +
          '</p><code>' +
          h(kind === 'google' ? location.origin : new URL('./calendar-auth.html', location.href).href) +
          '</code>' +
          '<p>Dayfold reads event titles and schedules. Publishing requires confirmation. Connecting here replaces any other calendar session.</p>',
      );
    }
    function checkSession() {
      assert(
        session && session.kind === kind && session.scope === ctx.scope() && session.until > Date.now(),
        'Reconnect your calendar to continue.',
      );
    }
    const findLink = (id) => linked().find((l) => l.id === id);
    const fetchEvent = async (id) => {
      assert(safeId(id), 'Invalid event ID.');
      const raw = await request(session, '/events/' + encodeURIComponent(id));
      return normalize(kind, raw);
    };
    async function calendar() {
      checkSession();
      const page = await listEvents(session, ctx.date());
      checkSession();
      events = page.events;
      const links = linked(),
        external = new Set(links.map((l) => l.event)),
        local = new Set(links.map((l) => l.task));
      const candidates = ctx
        .state()
        .tasks.filter((t) => !local.has(t.id) && !t.sample && !t.deleted && !t.completed && M.isDate(t.when));
      const list = events.filter((e) => !external.has(e.id));
      panel(
        provider[kind].name,
        '<div class="cn-tools">' +
          back() +
          button('refresh', 'Refresh') +
          button('disconnect', 'Disconnect') +
          '</div>' +
          '<p>' +
          h(session.name) +
          ' · Local times · Sync on demand</p>' +
          '<h3>Linked tasks</h3>' +
          (links
            .map((link) =>
              row(
                task(link.task)?.title || 'Missing task',
                'Compare before syncing',
                button('compare', 'Compare', link.id) + button('unlink', 'Unlink', link.id, 'link'),
              ),
            )
            .join('') || '<p>No linked tasks yet.</p>') +
          '<h3>Send a scheduled task</h3>' +
          (candidates.length
            ? form(
                'publish',
                '<label>Task<select name="task">' +
                  candidates
                    .map(
                      (t) => '<option value="' + h(t.id) + '">' + h(t.title + ' · ' + when(t)) + '</option>',
                    )
                    .join('') +
                  '</select></label>',
                'Create event',
              )
            : '<p>Schedule an open task to publish it.</p>') +
          '<h3>Next 30 days</h3>' +
          (list.map((e) => row(e.title, when(e), button('import', 'Add task', e.id))).join('') ||
            '<p>No more events to import.</p>') +
          (page.more ? '<p>Showing the first 500 events.</p>' : ''),
      );
    }

    let reviewed;
    async function compare(id) {
      checkSession();
      const link = findLink(id),
        t = link && task(link.task);
      assert(t && !t.deleted, 'Task removed. Restore or unlink it.');
      const event = await fetchEvent(link.event);
      assert(event, 'Event unavailable or canceled. Unlink it to keep only your task.');
      reviewed = { id, event, t };
      panel(
        'Compare versions',
        button('refresh', 'Back to calendar', '', 'link') +
          row('Dayfold · ' + t.title, when(t)) +
          row('Calendar · ' + event.title, when(event)) +
          '<p>Choose which title, date, time and duration to keep. Notes and guest lists stay private.</p>' +
          '<div class="cn-tools">' +
          button('pull', 'Use calendar', id, 'primary') +
          (event.writable && !t.completed && M.isDate(t.when) ? button('push', 'Use task', id) : '') +
          '</div>' +
          (!event.writable
            ? '<p>Meetings, recurring events and protected events can only be imported.</p>'
            : ''),
      );
    }
    async function syncCalendar(mode, id) {
      checkSession();
      const link = (mode === 'pull' || mode === 'push') && findLink(id);
      const before = ctx.state();
      const local = mode === 'publish' ? task(id) : link && task(link.task);
      const calendarId = session.calendar,
        original = session;
      let event;
      if (mode === 'publish') {
        assert(local && !linked().some((l) => l.task === id), 'Choose an unlinked task.');
        assert(
          confirm(
            'Add “' +
              local.title +
              '” to ' +
              session.name +
              ' for ' +
              when(local) +
              '? No guests will be invited.',
          ),
          'No event created.',
        );
        const key = await keyFor(calendarId + '|' + id);
        assert(
          session === original && before === ctx.state(),
          'Your planner changed. Refresh and try again.',
        );
        event = normalize(kind, await request(session, '/events', 'POST', eventBody(kind, local, key)));
      } else if (mode === 'import') {
        const preview = events.find((e) => e.id === id);
        assert(!linked().some((l) => l.event === id), 'Event already linked. Refresh your calendar.');
        event = await fetchEvent(id);
        assert(
          preview && event && preview.title === event.title && when(preview) === when(event),
          'Event changed. Refresh and review it again.',
        );
      } else {
        assert(link && reviewed?.id === id && reviewed.t === local, 'Task changed. Compare again.');
        event = await fetchEvent(link.event);
        assert(event?.etag && event.etag === reviewed.event.etag, 'Event changed. Compare again.');
        assert(before === ctx.state() && original === session, 'Your planner changed. Compare again.');
        if (mode === 'push') {
          assert(event.writable, 'This event cannot be changed here.');
          assert(
            confirm('Update “' + event.title + '” on ' + session.name + ' with the task details?'),
            'No changes made.',
          );
          event = normalize(
            kind,
            await request(
              session,
              '/events/' + encodeURIComponent(event.id),
              'PATCH',
              eventBody(kind, local),
              event.etag,
            ),
          );
        }
      }
      assert(
        event && original === session && ctx.scope() === original.scope,
        'Calendar changed. Refresh before retrying.',
      );
      const saved = await ctx.update((s) => {
        assert(s === before, 'Your planner changed. Check the calendar before trying again.');
        let tasks = s.tasks;
        if (mode === 'import' || mode === 'pull') {
          const item = M.task({
            ...local,
            title: event.title,
            when: event.when,
            time: event.time,
            estimate: event.estimate,
            ...(local?.reminder != null && event.time ? { timeZone: DayReminders.zone() } : {}),
          });
          tasks = local ? tasks.map((t) => (t.id === local.id ? item : t)) : [item, ...tasks];
        }
        const record = link || {
          id: ctx.id(),
          kind,
          calendar: calendarId,
          event: event.id,
          task: local?.id || tasks[0].id,
        };
        return {
          ...s,
          tasks,
          settings: { ...s.settings, ['calendar_' + record.id]: JSON.stringify(record) },
        };
      }, 'Calendar link saved');
      if (saved) await calendar();
    }

    async function rpc(operation, project, payload) {
      const owner = account().userId;
      const n = version;
      assert(owner, 'Sign in to use shared projects.');
      const result = await ctx.rpc('dayfold_shared', {
        operation,
        project_id: project?.id || null,
        expected_revision: project?.revision ?? null,
        payload: payload || {},
      });
      assert(n === version && owner === account().userId, 'Your account changed.');
      assert(
        result?.ok !== false,
        'Someone changed this project. Copy any unsaved text, then refresh and review the latest version.',
      );
      return result;
    }
    async function boards() {
      listing = await rpc('list');
      board = null;
      panel(
        'Shared projects',
        '<div class="cn-tools">' +
          back() +
          button('boards', 'Refresh') +
          button('create', 'New shared project', '', 'primary') +
          '</div>' +
          '<p>Share your invitation ID with a project owner. Invitations appear here after you refresh.</p>' +
          '<code>' +
          h(account().userId) +
          '</code>' +
          (listing.length
            ? listing
                .map((p) =>
                  row(
                    p.title,
                    p.role === 'pending' ? 'Invited by ' + p.owner : p.role === 'owner' ? 'Owner' : 'Editor',
                    p.role === 'pending'
                      ? button('accept', 'Accept', p.id) + button('decline', 'Decline', p.id, 'link')
                      : button('view', 'Open', p.id),
                  ),
                )
                .join('')
            : '<p>No shared projects or invitations yet.</p>') +
          '<p>Shared lists are stored separately on your Dayfold server. Members and server administrators can read them.</p>',
      );
    }
    async function showBoard(id) {
      board = await rpc('read', { id });
      const own = board.role === 'owner';
      panel(
        board.title,
        '<div class="cn-tools">' +
          button('boards', 'All projects', '', 'link') +
          button('view', 'Refresh', id) +
          button('edit', 'Add task', '', 'primary') +
          button('rename', 'Rename') +
          '</div>' +
          '<p>' +
          board.tasks.filter((t) => t.done).length +
          ' of ' +
          board.tasks.length +
          ' done · Revision ' +
          board.revision +
          ' · ' +
          h(board.role) +
          '</p>' +
          (board.tasks
            .map((t) =>
              row(
                t.title,
                (t.done ? 'Done' : 'Open') + (t.when ? ' · ' + t.when : ''),
                button('toggle', t.done ? 'Reopen' : 'Complete', t.id) + button('edit', 'Edit', t.id, 'link'),
              ),
            )
            .join('') || '<p>Add the first task to this project.</p>') +
          (own
            ? '<h3>Editors</h3><p>Editors can rename this project and edit its tasks.</p>' +
              board.members
                .map((m) =>
                  row(
                    m.id,
                    m.accepted ? 'Editor' : 'Invitation pending',
                    button('remove', 'Remove', m.id, 'link'),
                  ),
                )
                .join('') +
              '<div class="cn-tools">' +
              button('invite', 'Invite editor') +
              button('delete', 'Delete project', '', 'link danger') +
              '</div>'
            : '<p>Owner · ' + h(board.owner) + '</p>' + button('leave', 'Leave project')),
      );
    }
    function sharedForm(mode, id) {
      if (mode === 'create') {
        const projects = ctx.state().projects.filter((p) => !p.sample);
        panel(
          'New shared project',
          '<p>Start empty or copy task titles, dates and completion from a personal project. Copies stay independent. Notes and attachments remain private.</p>' +
            form(
              mode,
              field('title', 'Project name', '', 'maxlength="100" required') +
                '<label>Start with<select name="copy"><option value="">Empty project</option>' +
                projects.map((p) => '<option value="' + h(p.id) + '">' + h(p.name) + '</option>').join('') +
                '</select></label>',
              'Create shared project',
            ),
          'input',
        );
      } else if (mode === 'invite') {
        panel(
          'Invite an editor',
          '<p>Ask for their invitation ID from Shared projects. They can accept in Dayfold. No email will be sent.</p>' +
            form(
              mode,
              field('user', 'Invitation ID', '', 'required maxlength="36" autocomplete="off"'),
              'Review invitation',
            ),
          'input',
        );
      } else if (mode === 'rename') {
        panel(
          'Rename project',
          form(mode, field('title', 'Project name', board.title, 'maxlength="100" required'), 'Save name'),
          'input',
        );
      } else {
        const item = board.tasks.find((t) => t.id === id);
        panel(
          item ? 'Edit shared task' : 'New shared task',
          form(
            mode,
            field('title', 'Task title', item?.title || '', 'required maxlength="500"') +
              field('when', 'Date', item?.when || '', 'type="date" min="0001-01-01" max="9999-12-31"'),
            'Save task',
            id,
          ) + (item ? button('remove-task', 'Delete task', id, 'link danger') : ''),
          'input',
        );
      }
    }
    async function saveBoard(tasks, title = board.title) {
      assert(tasks.length <= 500, 'A shared project can hold 500 tasks.');
      await rpc('save', board, { title, tasks });
      await showBoard(board.id);
    }
    async function sharedSubmit(mode, id, values) {
      const title = values.title?.trim();
      if (mode !== 'invite') assert(title, 'Enter a name.');
      if (mode === 'create') {
        const tasks = values.copy
          ? ctx
              .state()
              .tasks.filter((t) => t.projectId === values.copy && !t.deleted && !t.sample)
              .map((t) => ({
                id: ctx.id(),
                title: t.title,
                done: !!t.completed,
                when: M.isDate(t.when) ? t.when : '',
              }))
          : [];
        assert(tasks.length <= 500, 'Choose a project with at most 500 tasks.');
        if (
          tasks.length &&
          !confirm(
            'Copy ' +
              tasks.length +
              ' personal task titles, dates and completion states into a separate, unencrypted shared project?',
          )
        )
          return;
        const created = await rpc('create', null, { title, tasks });
        return showBoard(created.id);
      }
      if (mode === 'invite') {
        const user = values.user.trim().toLowerCase();
        assert(uuid.test(user) && user !== account().userId, 'Enter another Dayfold user’s invitation ID.');
        if (!confirm('Invite ' + user + ' to read and edit “' + board.title + '”?')) return;
        await rpc('invite', board, { user });
        return showBoard(board.id);
      }
      if (mode === 'rename') return saveBoard(board.tasks, title);
      assert(!values.when || M.isDate(values.when), 'Choose a valid date.');
      return saveBoard(
        id
          ? board.tasks.map((t) => (t.id === id ? { ...t, title, when: values.when } : t))
          : [...board.tasks, { id: ctx.id(), title, when: values.when, done: false }],
      );
    }
    async function handle(action, id) {
      switch (action) {
        case 'open':
          return open();
        case 'provider':
          kind = id;
          if (session?.kind === id && session.until > Date.now()) return calendar();
          return connect();
        case 'disconnect':
          clear();
          return open();
        case 'refresh':
          return calendar();
        case 'compare':
          return compare(id);
        case 'import':
        case 'pull':
        case 'push':
          return syncCalendar(action, id);
        case 'unlink':
          if (!confirm('Remove the link? The task and event will both stay in place.')) return;
          if (await ctx.remove('calendar_', id, 'Link removed')) return calendar();
          break;
        case 'boards':
          return boards();
        case 'view':
          return showBoard(id);
        case 'create':
        case 'edit':
        case 'invite':
        case 'rename':
          return sharedForm(action, id);
        case 'toggle':
          return saveBoard(board.tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
        case 'remove-task':
          if (confirm('Delete this shared task for everyone?'))
            return saveBoard(board.tasks.filter((t) => t.id !== id));
          break;
        case 'accept':
        case 'decline': {
          const invite = listing.find((p) => p.id === id);
          await rpc(action === 'accept' ? 'accept' : 'leave', invite);
          return action === 'accept' ? showBoard(id) : boards();
        }
        case 'remove':
          if (!confirm('Remove project access for ' + id + '?')) return;
          await rpc('remove', board, { user: id });
          return showBoard(board.id);
        case 'delete':
        case 'leave':
          if (
            !confirm(
              action === 'delete'
                ? 'Permanently delete this project and all its tasks for everyone?'
                : 'Leave this shared project?',
            )
          )
            return;
          await rpc(action, board);
          return boards();
      }
    }
    async function work(operation) {
      if (busy) return;
      const n = version;
      busy = true;
      const area = modal.querySelector('.cn-status');
      const timer = setTimeout(() => {
        if (area?.isConnected) area.textContent = 'Working…';
      }, 400);
      try {
        await operation();
      } catch (error) {
        if (n === version) message(error.name === 'AbortError' ? 'Request canceled.' : error.message);
      } finally {
        clearTimeout(timer);
        if (n === version) busy = false;
        if (area?.textContent === 'Working…') area.textContent = '';
      }
    }
    async function loginCalendar(client) {
      const previousScope = ctx.scope();
      const { signal } = controller;
      const result = await authorize(kind, client, signal);
      assert(
        !signal.aborted && previousScope === ctx.scope() && result.token && Number(result.expires) > 30,
        'Calendar access was not granted. Check permissions and try again.',
      );
      const next = {
        kind,
        scope: previousScope,
        signal,
        token: result.token,
        until: Date.now() + (Number(result.expires) - 30) * 1000,
      };
      const meta = await request(next, kind === 'google' ? '' : '?$select=id,name,owner');
      assert(typeof meta.id === 'string' && meta.id, 'No primary calendar found.');
      next.name = kind === 'google' ? meta.id : meta.owner?.address || meta.name || 'Outlook calendar';
      next.calendar = await keyFor(kind + '|' + meta.id);
      assert(!signal.aborted && previousScope === ctx.scope(), 'Your account changed.');
      localStorage.setItem('dayfold.calendar.' + kind, client);
      session = next;
      await calendar();
    }
    function submit(form) {
      const { mode, key } = form.dataset;
      const values = Object.fromEntries(new FormData(form));
      return work(() => {
        if (mode === 'login') return loginCalendar(values.client.trim());
        if (mode === 'publish') return syncCalendar('publish', values.task);
        return sharedSubmit(mode, key, values);
      });
    }
    return {
      open,
      reset: clear,
      submit,
      action: (el) => work(() => handle(el.dataset.action.slice(3), el.dataset.key)),
    };
  }
  globalThis.DayConnections = Object.freeze({ create });
  if (typeof module !== 'undefined') module.exports = { create, normalize, eventBody, listEvents, request };
})();
