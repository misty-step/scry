import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("FB-1 worker uses count-only copy, opens Study and tears down on revocation", async () => {
  const hooks = new Map(), shown = [], opened = [], requests = [];
  let permission = "granted", subscribed = true, closed = false;
  const context = {
    URL, Notification: { get permission() { return permission; } },
    fetch: async (...args) => requests.push(args),
    self: {
      location: { origin: "https://scry.example.test" },
      addEventListener: (...args) => hooks.set(...args),
      registration: {
        pushManager: { getSubscription: async () => subscribed ? {} : null },
        showNotification: async (...args) => shown.push(args)
      },
      clients: { matchAll: async () => [], openWindow: async url => opened.push(url) }
    }
  };
  vm.runInNewContext(await readFile(new URL("../internal/web/static/sw.js", import.meta.url), "utf8"), context);
  const fire = (type, detail) => {
    let pending;
    hooks.get(type)({ ...detail, waitUntil: promise => { pending = promise; } });
    return pending;
  };
  const push = due => fire("push", { data: { json: () => ({ due, question: "not on the lock screen", url: "/billing" }) } });
  await push(0);
  await push(1);
  await push(3);
  assert.equal(shown.length, 2);
  assert.equal(shown[0][0], "Scry · Time to review");
  assert.equal(shown[0][1].body, "1 card due");
  assert.equal(shown[1][1].body, "3 cards due");
  assert.deepEqual(Object.keys(shown[1][1]).sort(), ["body", "icon", "tag"]);
  permission = "denied";
  await push(3);
  permission = "granted";
  subscribed = false;
  await push(3);
  assert.equal(shown.length, 2);
  await fire("notificationclick", { notification: { tag: "scry-review", close: () => { closed = true; } } });
  assert.ok(closed);
  assert.deepEqual(opened, ["https://scry.example.test/study"]);

  await fire("pushsubscriptionchange", { oldSubscription: { toJSON: () => ({
    endpoint: "fixture-endpoint", keys: { auth: "fixture-device-capability" }
  }) } });
  assert.equal(requests.length, 1);
  const [[url, options]] = requests;
  assert.equal(url, "/settings/reminders/revoke");
  assert.equal(options.credentials, "omit");
  assert.deepEqual(JSON.parse(options.body), { endpoint: "fixture-endpoint", auth: "fixture-device-capability" });
});

test("S5 offline worker caches only its public shell and never replays signed-in HTML", async () => {
  const origin = "https://scry.example.test";
  const hooks = new Map(), installed = [], deleted = [], fetched = [];
  let online = true, claimed = false;
  const notice = new Response("Offline shell");
  const shell = {
    addAll: async requests => installed.push(...requests),
    match: async path => path === "/offline" ? notice : undefined
  };
  vm.runInNewContext(await readFile(new URL("../internal/web/static/sw.js", import.meta.url), "utf8"), {
    URL, Request, Response,
    fetch: async (req, options) => {
      fetched.push({ req, options });
      if (!online) throw new TypeError("disconnected");
      return new Response("Private account page");
    },
    caches: {
      open: async () => shell,
      keys: async () => ["unrelated", "scry-offline-v0", "scry-offline-v1", "scry-offline-v2"],
      delete: async key => deleted.push(key)
    },
    self: {
      location: { origin },
      addEventListener: (...args) => hooks.set(...args),
      skipWaiting: async () => {},
      clients: { claim: async () => { claimed = true; } }
    }
  });
  const fire = (type, options = {}) => {
    let promise;
    const take = value => { promise = value; };
    hooks.get(type)({ ...options, waitUntil: take, respondWith: take });
    return promise;
  };
  await fire("install");
  assert.deepEqual(installed.map(req => new URL(req.url).pathname), ["/offline", "/static/offline.css", "/static/icon-192.png"]);
  assert.ok(installed.every(req => req.credentials === "omit" && req.redirect === "error"));
  await fire("activate");
  assert.ok(claimed);
  assert.deepEqual(deleted, ["scry-offline-v0", "scry-offline-v1"]);

  const request = { url: origin + "/settings", method: "GET", mode: "navigate" };
  assert.equal(await (await fire("fetch", { request })).text(), "Private account page");
  assert.equal(fetched[0].options.cache, "no-store");
  online = false;
  assert.equal(await fire("fetch", { request }), notice);
  assert.equal(await fire("fetch", { request: { ...request, url: origin + "/api/v1/items", mode: "cors" } }), undefined);
  assert.equal(await fire("fetch", { request: { ...request, method: "POST" } }), undefined);
});
