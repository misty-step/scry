"use strict";

// No fetch listener or cache: signed-in content never enters worker storage.
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let data;
  try { data = event.data && event.data.json(); } catch (_) { return; }
  if (!data || !Number.isSafeInteger(data.due) || data.due < 1) return;
  event.waitUntil((async () => {
    if (typeof Notification !== "undefined" && Notification.permission !== "granted") return;
    if (!await self.registration.pushManager.getSubscription()) return;
    await self.registration.showNotification("Scry · Optimal review window", {
      body: data.due === 1 ? "1 card due for optimal review" : `${data.due} cards due for optimal review`,
      tag: "scry-review", icon: "/static/icon-192.png"
    });
  })());
});

self.addEventListener("notificationclick", event => {
  if (event.notification.tag !== "scry-review") return;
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
