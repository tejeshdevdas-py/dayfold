// Loaded by sw.js after reminders.js. Push data can select a task but never
// an arbitrary URL. The server sends only the task ID, title and due instant.
(() => {
  'use strict';

  const reminders = self.DayReminders;
  const scope = self.registration.scope;
  const index = new URL('index.html', scope).href;

  async function notify(item) {
    if (!reminders.due(item) || self.Notification?.permission !== 'granted') return;
    if (!(await self.registration.pushManager.getSubscription())) return;
    if (await reminders.claim(item)) {
      await self.registration.showNotification(item.title, reminders.options(item));
    }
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
