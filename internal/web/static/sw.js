"use strict";

const shellPrefix = "scry-offline-";
const shellCache = shellPrefix + "v2";
const shellFiles = ["/offline", "/static/offline.css", "/static/icon-192.png"];

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(shellCache);
  await cache.addAll(shellFiles.map(path => new Request(new URL(path, self.location.origin), {
    credentials: "omit", cache: "reload", redirect: "error"
  })));
  await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith(shellPrefix) && key !== shellCache) await caches.delete(key);
  }
  await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // Neither CacheStorage nor the browser HTTP cache supplies a prior
    // authenticated page, even after sign-out or switching accounts.
    event.respondWith(fetch(request, { cache: "no-store" }).catch(async () => {
      const cache = await caches.open(shellCache);
      return (await cache.match("/offline")) || Response.error();
    }));
  } else if (!url.search && shellFiles.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(shellCache);
      return (await cache.match(request)) || fetch(request);
    })());
  }
});

self.addEventListener("push", event => {
  let data;
  try { data = event.data && event.data.json(); } catch (_) { return; }
  if (!data || !Number.isSafeInteger(data.due) || data.due < (data.test === true ? 0 : 1)) return;
  event.waitUntil((async () => {
    if (typeof Notification !== "undefined" && Notification.permission !== "granted") return;
    if (!await self.registration.pushManager.getSubscription()) return;
    await self.registration.showNotification(data.test === true ? "Scry · Test reminder" : "Scry · Optimal review window", {
      body: data.due === 1 ? "1 card due for optimal review" : `${data.due} cards due for optimal review`,
      tag: data.test === true ? "scry-review-test" : "scry-review", icon: "/static/icon-192.png"
    });
  })());
});

self.addEventListener("notificationclick", event => {
  if (event.notification.tag !== "scry-review" && event.notification.tag !== "scry-review-test") return;
  event.notification.close();
  event.waitUntil((async () => {
    const study = new URL("/study", self.location.origin).href;
    for (const client of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
      if (client.url === study && "focus" in client) return client.focus();
    }
    return self.clients.openWindow(study);
  })());
});

self.addEventListener("pushsubscriptionchange", event => {
  // Do not silently opt back in. A rotated/lost subscription requires a
  // new explicit opt-in. Some browsers only signal via provider expiry.
  const old = event.oldSubscription && event.oldSubscription.toJSON();
  if (!old || !old.keys || !old.keys.auth) return;
  event.waitUntil(fetch("/settings/reminders/revoke", {
    method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: old.endpoint, auth: old.keys.auth })
  }));
});
