/* Scatter service worker: offline app shell + push notifications. */
const SHELL = "scatter-shell-v1";
const META = "scatter-meta";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icons/icon-192.png"])));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== META).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  // pages: network first so updates land immediately, cached shell when offline
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("/")));
    return;
  }
  // hashed build assets never change: cache first
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put(req, copy));
            return res;
          }),
      ),
    );
  }
});

/* The page tells us which game we're in, so a push can fetch its notice text. */
self.addEventListener("message", (e) => {
  if (e.data?.type === "creds") {
    e.waitUntil(caches.open(META).then((c) => c.put("/__creds", new Response(JSON.stringify(e.data.creds)))));
  }
});

async function readCreds() {
  const c = await caches.open(META);
  const res = await c.match("/__creds");
  return res ? res.json() : null;
}

self.addEventListener("push", (e) => {
  e.waitUntil(
    (async () => {
      let notices = [];
      let creds = null;
      try {
        creds = await readCreds();
        if (creds) {
          const res = await fetch(`/api/games/${creds.code}/notices`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ playerId: creds.playerId, token: creds.token }),
          });
          if (res.ok) notices = (await res.json()).notices || [];
        }
      } catch (err) {
        /* offline or game gone */
      }
      if (!notices.length) notices = [{ title: "Scatter", body: "Something happened in your game.", kind: "generic" }];
      const url = creds ? `/g/${creds.code}` : "/";
      // show the most important few; each kind replaces its previous notification
      for (const n of notices.slice(-3)) {
        await self.registration.showNotification(n.title, {
          body: n.body || undefined,
          tag: `scatter-${n.kind}`,
          renotify: true,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          vibrate: [180, 90, 180],
          silent: false,
          data: { url },
        });
      }
    })(),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).pathname === url && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
