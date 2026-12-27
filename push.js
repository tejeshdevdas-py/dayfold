// Loaded by sw.js after reminders.js. Push data can select a task but never
// an arbitrary URL. The server sends only the task ID, title and due instant.
(() => {
  'use strict';

  const reminders = self.DayReminders;
  const scope = self.registration.scope;
  const index = new URL('index.html', scope).href;

  async function notify(item) {
    if (!reminders.valid(item) || self.Notification?.permission !== 'granted') return;
    const subscription = await self.registration.pushManager.getSubscription();
    if (!subscription) return;
    const source = await reminders.pushSource(subscription.endpoint);
    item = { id: item.id, title: item.title, at: item.at, source };

    // Every userVisibleOnly push must show a notification, including a retry
    // or a push racing an open tab. The same tag replaces the existing alert.
    const now = Date.now();
    const options = reminders.options(item);
    if (!reminders.due(item, now, 60_000)) {
      // The server only sends due reminders. For late arrivals or a large
      // clock mismatch, avoid presenting a stale task title as current.
      options.body =
        item.at < now
          ? 'A reminder arrived late. Check your planner for updates.'
          : 'Check your planner and device clock for the reminder time.';
      delete options.timestamp;
      delete options.actions;
      await self.registration.showNotification('Dayfold reminder', options);
      return;
    }
    await self.registration.showNotification(item.title, options);
    // Only suppress the open-tab fallback after the browser accepts the alert.
    await reminders.claim(item);
  }

  self.addEventListener('push', (event) => {
    let item;
    try {
      item = event.data?.json();
    } catch {
      return;
    }
    event.waitUntil(notify(item));
  });

  async function open(id, target) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find((windowClient) => {
      const url = new URL(windowClient.url);
      url.search = url.hash = '';
      return url.href === scope || url.href === index;
    });
    if (client) {
      try {
        await client.focus();
        client.postMessage({ type: 'dayfold:task', id, ...target });
        return;
      } catch {
        // The tab may have closed while its focus request was in flight.
      }
    }
    const hash = target
      ? '#remind=' + [id, target.source, target.at, target.kind, target.action].join('.')
      : '#task=' + id;
    await self.clients.openWindow(new URL(hash, scope).href);
  }

  self.addEventListener('notificationclick', (event) => {
    const data = event.notification.data;
    const target = reminders.route(data, event.action);
    event.notification.close();
    if (reminders.validId(data?.id) && (!data.source || target)) event.waitUntil(open(data.id, target));
  });
})();
