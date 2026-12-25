const CACHE_NAME = "joyheart-pwa-v1";
const OFFLINE_URL = "/offline";
const BRAND_ASSETS = ["/joyheart-mark.svg", "/pwa-192.svg", "/pwa-512.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll([OFFLINE_URL, ...BRAND_ASSETS]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("joyheart-pwa-") && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Never cache API calls, authentication flows, member pages, profile photos,
  // messages, or other private/user-specific responses.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(OFFLINE_URL)) || Response.error();
      })
    );
    return;
  }

  if (BRAND_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      })
    );
  }
});


self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  const title = typeof payload.title === "string" ? payload.title.slice(0, 80) : "JoyHeart";
  const body = typeof payload.body === "string" ? payload.body.slice(0, 120) : "You have a new notification.";
  const url = typeof payload.url === "string" && /^\/messages\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.url) ? payload.url : "/notifications";

  // If the recipient is already viewing this conversation, its live call
  // polling will present the incoming-call controls. Avoid a duplicate OS alert.
  // A background tab or a closed browser still receives the normal push alert.
  event.waitUntil((async () => {
    if (payload.kind === "call") {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const conversationIsVisible = windows.some((client) => {
        if (client.visibilityState !== "visible") return false;
        try { return new URL(client.url).pathname === url; } catch { return false; }
      });
      if (conversationIsVisible) return;
    }

    // Ask the browser/OS to present a normal, audible notification and vibrate.
    // Android still controls heads-up display and sound through notification settings.
    await self.registration.showNotification(title, {
      body,
      icon: "/pwa-192.png",
      badge: "/pwa-192.png",
      data: { url },
      tag: typeof payload.tag === "string" ? payload.tag.slice(0, 120) : "joyheart-notification",
      silent: false,
      vibrate: [200, 100, 200],
      requireInteraction: true,
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const candidate = event.notification.data && typeof event.notification.data.url === "string"
    ? event.notification.data.url
    : "";
  const target = candidate === "/notifications" || /^\/messages\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate)
    ? candidate
    : "/notifications";
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    for (const client of clients) {
      if ("focus" in client) {
        void client.navigate(target);
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  }));
});
