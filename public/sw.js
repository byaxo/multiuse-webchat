'use strict';
// Safari and Chrome expect every push to show a notification.
self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data.json(); } catch { /* Fall back to a generic notification. */ }
  event.waitUntil(self.registration.showNotification(message.title || 'New message', {
    body: message.body || '', tag: message.tag, icon: '/icon-192.png', data: { room: message.room },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const room = event.notification.data?.room;
  if (!room || !/^[a-z0-9-]{1,30}$/.test(room)) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      client.postMessage({ type: 'open-room', room });
      return client.focus();
    }
    return self.clients.openWindow(`/#${encodeURIComponent(room)}`);
  })());
});
