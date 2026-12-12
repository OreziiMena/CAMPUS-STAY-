self.addEventListener("push", (event) => {
  if (!event.data) return;
  event.waitUntil((async () => {
    const { title, body, url, tag } = event.data.json();
    await self.registration.showNotification(title, {
      body,
      icon: "/icon.png",
      tag,
      data: { url },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || "/", self.location.origin);
  if (destination.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((window) => window.url === destination.href);
    if (existing) {
      await existing.focus();
    } else {
      await self.clients.openWindow(destination.href);
    }
  })());
});
