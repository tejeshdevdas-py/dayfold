// Shared by the planner and service worker. Only calendar calculations need
// model.js. No permission prompts or timers run until the planner opts in.
(() => {
  'use strict';

  const model = globalThis.DayModel || (typeof require === 'function' && require('./model.js'));
  const minute = 60_000;
  const grace = 15 * minute;
  // The server checks its queue once per minute. Allow one cycle plus
  // transit time before a synced, online planner falls back to local alerts.
  const pushWait = 90_000;
  const formatters = new Map();
  const delivered = new Map();
  const scope = globalThis.location && new URL('./', globalThis.location.href).href;

  function zone() {
    const name = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return model.isTimeZone(name) ? name : 'UTC';
  }

  function offsetAt(at, name) {
    if (!formatters.has(name)) {
      if (formatters.size >= 32) formatters.delete(formatters.keys().next().value);
      formatters.set(
        name,
        new Intl.DateTimeFormat('en-US', {
          timeZone: name,
          hourCycle: 'h23',
          era: 'short',
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric',
        }),
      );
    }
    const parts = {};
    for (const { type, value } of formatters.get(name).formatToParts(at)) parts[type] = value;
    const wall = new Date(0);
    // Date.UTC maps years 0–99 to 1900–1999. setUTCFullYear preserves them.
    wall.setUTCFullYear(parts.era === 'BC' ? 1 - parts.year : parts.year, parts.month - 1, parts.day);
    wall.setUTCHours(parts.hour, parts.minute, parts.second, 0);
    return wall.getTime() - at;
  }

  // Match PostgreSQL's local timestamp AT TIME ZONE conversion. An ambiguous
  // wall time uses the later instant. A missing wall time moves forward by the
  // transition's actual size, which need not be one hour.
  function epoch(when, time, timeZone) {
    if (
      !model.isDate(when) ||
      typeof time !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
      !model.isTimeZone(timeZone)
    )
      throw new TypeError('Invalid reminder date, time or zone.');
    const wall = Date.parse(when + 'T' + time + ':00Z');
    const before = offsetAt(wall - 36 * 60 * minute, timeZone);
    const after = offsetAt(wall + 36 * 60 * minute, timeZone);
    if (before === after) return wall - before;
    return offsetAt(wall - after, timeZone) === after ? wall - after : wall - before;
  }

  function plan(state) {
    const events = [];
    for (const task of state.tasks) {
      if (
        task.sample ||
        task.completed ||
        task.deleted ||
        task.reminder == null ||
        !task.time ||
        !model.isDate(task.when)
      )
        continue;
      const at = epoch(task.when, task.time, task.timeZone) - task.reminder * minute;
      events.push({ id: task.id, title: task.title, at });
    }
    return events.sort((a, b) => a.at - b.at);
  }

  function validId(id) {
    return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  }

  function valid(item) {
    return (
      validId(item?.id) &&
      typeof item.title === 'string' &&
      item.title.trim().length > 0 &&
      item.title.length <= 500 &&
      Number.isSafeInteger(item.at) &&
      Number.isFinite(new Date(item.at).getTime())
    );
  }

  function due(item, now = Date.now(), clockSkew = 0) {
    return valid(item) && item.at <= now + clockSkew && now - item.at <= grace;
  }

  // A read/write transaction lets open tabs check for a push receipt and
  // claim the fallback once. Keep only task IDs and scheduled instants for a day.
  function claimInDatabase(item, cutoff) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('dayfold.reminders:' + scope, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sent');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction('sent', 'readwrite');
          const store = tx.objectStore('sent');
          store.delete(IDBKeyRange.upperBound([cutoff]));
          const key = [item.at, item.id, item.source || ''];
          const lookup = store.get(key);
          let fresh = false;
          lookup.onsuccess = () => {
            if (!lookup.result) {
              fresh = true;
              store.put(true, key);
            }
          };
          tx.oncomplete = () => resolve(fresh);
          tx.onabort = () => reject(tx.error);
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    });
  }

  async function claim(item) {
    const key = (item.source || '') + ':' + item.id + ':' + item.at;
    if (delivered.has(key)) return false;
    const cutoff = Date.now() - 1440 * minute;
    for (const [id, at] of delivered) if (at < cutoff) delivered.delete(id);
    delivered.set(key, item.at);
    try {
      if (globalThis.indexedDB) return await claimInDatabase(item, cutoff);
    } catch {
      // Private browsing may disable IndexedDB. Keep session deduplication.
    }
    return true;
  }

  // Match a push to the active subscription without putting its private
  // endpoint into a URL, a notification, or the database of delivery receipts.
  async function pushSource(endpoint) {
    if (!endpoint || !globalThis.crypto?.subtle) return '';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
    return 'p' + Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  }
  const actions = [
    { action: 'snooze', title: 'Snooze 10 min' },
    { action: 'complete', title: 'Complete' },
    { action: 'reschedule', title: 'Reschedule' },
  ];
  function route(data, action = '') {
    if (
      !validId(data?.id) ||
      !validId(data.source) ||
      !Number.isSafeInteger(data.at) ||
      !['time', 'place', 'snooze'].includes(data.kind) ||
      (action && !actions.some((a) => a.action === action))
    )
      return null;
    const { id, source, at, kind } = data;
    return { id, source, at, kind, action };
  }
  function fromHash(hash) {
    if (!hash.startsWith('#remind=')) return null;
    const [id, source, at, kind, action] = hash.slice(8).split('.');
    return route({ id, source, at: Number(at), kind }, action);
  }
  function options(item, interactive = true) {
    const target = route({ ...item, kind: item.kind || 'time' });
    const count = globalThis.Notification?.maxActions ?? actions.length;
    return {
      body:
        item.kind === 'place'
          ? 'Location reminder'
          : item.kind === 'snooze'
            ? 'Snoozed reminder'
            : 'Dayfold reminder',
      icon: scope && new URL('icon-192.png', scope).href,
      tag: 'dayfold:' + (item.source ? item.source + ':' : '') + item.id + ':' + item.at,
      renotify: false,
      timestamp: item.at,
      data: target || { id: item.id },
      ...(interactive && target && count ? { actions: actions.slice(0, count) } : {}),
    };
  }

  // Call update(state) after loading or changing the planner. Pass null to
  // cancel all timers, or stop() to permanently remove the event listeners.
  // onDue is the fallback when the native notification API is unavailable.
  function create({
    onDue = () => {},
    onOpen = () => {},
    background = () => false,
    source = () => '',
  } = {}) {
    const worker = globalThis.navigator?.serviceWorker;
    const native = () => globalThis.Notification?.permission === 'granted';
    let timer,
      pending = [],
      cursor = 0,
      current = new Map(),
      stopped = false;

    async function deliver(item, stillCurrent = () => current.get(item.kind + ':' + item.id) === item) {
      let owner;
      try {
        owner = await source();
      } catch {
        // A storage error must not suppress a reminder. A plain notification
        // can still open the task, but cannot offer any mutation controls.
      }
      const latest = owner ? { ...item, source: owner } : item;
      if (!stillCurrent() || !(await claim(latest))) return;
      let registration;
      if (native() && worker) {
        try {
          registration = await worker.getRegistration();
        } catch {
          // A desktop browser may still support a direct notification.
        }
      }
      // The task may have changed or been cancelled while awaiting storage.
      if (!stillCurrent() || stopped || !due(latest)) return;
      if (native()) {
        try {
          if (registration?.active && registration.scope === scope && registration.showNotification) {
            await registration.showNotification(latest.title, options(latest));
          } else {
            const notice = new Notification(latest.title, options(latest, false));
            notice.onclick = () => {
              notice.close();
              globalThis.focus?.();
              if (!stopped && stillCurrent()) onOpen(latest.id, route(latest));
            };
          }
          return;
        } catch {
          // Mobile browsers often require a service worker for notifications.
        }
      }
      onDue(latest);
    }

    function check() {
      clearTimeout(timer);
      if (stopped || (!native() && globalThis.document?.hidden)) return;
      const now = Date.now(),
        delay = native() && globalThis.navigator?.onLine !== false && background() ? pushWait : 0,
        deliveries = [];
      const deadline = (item) => item.at + (item.kind === 'time' ? delay : 0);
      if (pending.some((item, i) => i >= cursor && item.kind !== 'time')) {
        const remaining = pending.slice(cursor).sort((a, b) => deadline(a) - deadline(b));
        pending = remaining;
        cursor = 0;
      }
      const next = () => deadline(pending[cursor]);
      while (cursor < pending.length && next() <= now) {
        const item = pending[cursor++];
        if (due(item, now)) deliveries.push(deliver(item));
      }
      if (cursor < pending.length) {
        // Periodic rechecks also cover clock changes and long scheduled delays.
        timer = setTimeout(check, Math.min(minute, next() - now));
      }
      return Promise.all(deliveries);
    }

    function update(state, extras = []) {
      if (stopped) return;
      pending = state ? plan(state).map((t) => ({ ...t, kind: 'time' })) : [];
      pending.push(...extras);
      const previous = current;
      current = new Map();
      pending = pending.map((item) => {
        const key = item.kind + ':' + item.id,
          old = previous.get(key);
        const event = old?.at === item.at && old.title === item.title ? old : item;
        current.set(key, event);
        return event;
      });
      if (extras.length) pending.sort((a, b) => a.at - b.at);
      cursor = 0;
      return check();
    }

    function receive({ data }) {
      if (data?.type === 'dayfold:task' && validId(data.id)) {
        const target = route(data, data.action);
        if (!data.source || target) onOpen(data.id, target);
      }
    }

    function stop() {
      update(null);
      stopped = true;
      globalThis.removeEventListener?.('focus', check);
      globalThis.removeEventListener?.('pageshow', check);
      globalThis.removeEventListener?.('offline', check);
      globalThis.document?.removeEventListener('visibilitychange', check);
      worker?.removeEventListener('message', receive);
    }

    globalThis.addEventListener?.('focus', check);
    globalThis.addEventListener?.('pageshow', check);
    globalThis.addEventListener?.('offline', check);
    globalThis.document?.addEventListener('visibilitychange', check);
    worker?.addEventListener('message', receive);
    return { update, check, stop, deliver };
  }

  const api = Object.freeze({
    zone,
    epoch,
    plan,
    create,
    validId,
    valid,
    due,
    claim,
    options,
    pushSource,
    route,
    fromHash,
  });
  globalThis.DayReminders = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
