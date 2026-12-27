// Loaded by sw.js after reminders.js. Push data can select a task but never
// an arbitrary URL. The server sends only the task ID, title and due instant.
(() => {
  'use strict';

  const reminders = self.DayReminders;
  const scope = self.registration.scope;
  const index = new URL('index.html', scope).href;

  async function notify(item) {
    if (!reminders.valid(item) || self.Notification?.permission !== 'granted') return;
    if (!(await self.registration.pushManager.getSubscription())) return;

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

  async function open(id) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find((windowClient) => {
      const url = new URL(windowClient.url);
      url.search = url.hash = '';
      return url.href === scope || url.href === index;
    });
    if (client) {
      try {
        await client.focus();
        client.postMessage({ type: 'dayfold:task', id });
        return;
      } catch {
        // The tab may have closed while its focus request was in flight.
      }
    }
    await self.clients.openWindow(new URL('#task=' + id, scope).href);
  }

  self.addEventListener('notificationclick', (event) => {
    const id = event.notification.data?.id;
    event.notification.close();
    if (reminders.validId(id)) event.waitUntil(open(id));
  });
})();
