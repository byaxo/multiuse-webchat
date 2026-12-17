'use strict';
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
