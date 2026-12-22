import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { getPlatformProxy, unstable_startWorker } from "wrangler";
import {
  admit,
  capture,
  clientFailure,
  envelope,
  frames,
  outboxView,
  reportFailure,
  route,
  scrub,
  sentryEvent,
  sentryTarget,
  suppressed,
  track,
  trafficSource,
} from "../src/telemetry.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DSN = "https://publickey123@o42.ingest.us.sentry.io/4507";
const live = {
  PREVIEW: "0",
  ORIGIN: "https://scry.mistystep.io",
  AUTH_SECRET: "s".repeat(40),
  RELEASE: SHA,
  POSTHOG_API_KEY: "phc_testkey",
  SENTRY_DSN: DSN,
};

// A stubbed fetch sink: records every outbound call made by the module.
function sink(t: { after(fn: () => void): void }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
  return calls;
}

// A real Hono app with the same after-response wiring as src/index.ts.
function app(env: Record<string, string>, pending: Promise<unknown>[]) {
  const a = new Hono<any>();
  a.use("*", async (c, next) => {
    await next();
    if (c.res.status >= 500) reportFailure(c);
    else if (c.res.headers.get("content-type")?.startsWith("text/html"))
      track(c, "$pageview");
  });
  a.use("*", async (c, next) => {
    c.set("uid", Number(c.req.header("x-uid") || 0));
    await next();
  });
  a.get("/library/:id", (c) => c.html("<p>ok</p>"));
  a.get("/review", (c) => {
    track(c, "card_reviewed", { via: "app" });
    return c.json({ ok: true });
  });
  a.get("/boom", () => {
    const e = new TypeError(
      "Cannot read 'Mitochondria is the powerhouse' for ada@example.com token=opaque_tok_abcdefghijklmnopqrstuvwxyz\n    at SpoofedCardFunction (https://scry.mistystep.io/app.js:14:2)",
    );
    throw e;
  });
  a.get("/down", (c) => c.json({ error: "x" }, 503));
  a.onError((_e, c) => c.json({ error: "Scry could not complete that." }, 500));
  const ctx = {
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    passThroughOnException() {},
    props: {},
  };
  return (host: string, path: string, headers: Record<string, string> = {}) =>
    a.request(`https://${host}${path}`, { headers }, env, ctx as any);
}

const json = (call: { init: RequestInit }) =>
  JSON.parse(String(call.init.body));

test("PostHog events are scoped to Scry production and carry no identity", async (t) => {
  const calls = sink(t),
    pending: Promise<unknown>[] = [];
  const go = app(live, pending);
  await go("scry.mistystep.io", "/library/123?token=secret", {
    "user-agent": "Mozilla/5.0",
    "cf-connecting-ip": "203.0.113.9",
  });
  await go("scry.mistystep.io", "/review", { "x-uid": "77" });
  await Promise.all(pending);
  assert.equal(calls.length, 2);
  const [view, review] = calls.map(json);
  assert.equal(calls[0].url, "https://us.i.posthog.com/i/v0/e/");
  assert.equal(view.api_key, "phc_testkey");
  assert.equal(view.event, "$pageview");
  assert.deepEqual(
    {
      host: view.properties.$host,
      url: view.properties.$current_url,
      path: view.properties.$pathname,
      profile: view.properties.$process_person_profile,
      geoip: view.properties.$geoip_disable,
      project: view.properties.project,
      repo: view.properties.repo,
      environment: view.properties.environment,
      release: view.properties.release,
    },
    {
      host: "scry.mistystep.io",
      url: "https://scry.mistystep.io/library/:id",
      path: "/library/:id",
      profile: false,
      geoip: true,
      project: "scry",
      repo: "misty-step/scry",
      environment: "production",
      release: SHA,
    },
  );
  assert.equal(view.properties.traffic_source, undefined);
  assert.match(view.distinct_id, /^visitor_[0-9a-f]{32}$/);
  assert.equal(review.event, "card_reviewed");
  assert.equal(review.properties.via, "app");
  assert.equal(review.properties.$host, "scry.mistystep.io");
  assert.match(review.distinct_id, /^learner_[0-9a-f]{32}$/);
  const raw = calls.map((c) => String(c.init.body)).join("\n");
  for (const leak of ["203.0.113.9", "secret", "Mozilla", '"77"', "learner_77"])
    assert.equal(raw.includes(leak), false, leak);
});

test("Simulacra and QA user agents are tagged", async (t) => {
  const calls = sink(t),
    pending: Promise<unknown>[] = [];
  const go = app(live, pending);
  await go("scry.mistystep.io", "/library/1", {
    "user-agent": "Mozilla/5.0 MistyStep-Simulacra/2.1",
  });
  await go("scry.mistystep.io", "/library/1", {
    "user-agent": "MistyStep-QA (+https://mistystep.io)",
  });
  await Promise.all(pending);
  assert.deepEqual(calls.map((c) => json(c).properties.traffic_source).sort(), [
    "qa",
    "simulacra",
  ]);
  assert.equal(trafficSource("Mozilla/5.0 Chrome"), undefined);
});

test("Preview, local and workers.dev runs send nothing", async (t) => {
  const calls = sink(t),
    pending: Promise<unknown>[] = [];
  const cases: [Record<string, string>, string][] = [
    [{ ...live, PREVIEW: "1" }, "scry.mistystep.io"],
    [{ ...live, POSTHOG_API_KEY: "", SENTRY_DSN: "" }, "scry.mistystep.io"],
    [live, "localhost:8787"],
    [live, "127.0.0.1:8787"],
    [live, "0.0.0.0:8787"],
    [live, "scry-cf-preview.misty-step.workers.dev"],
    [live, "box-node-preview-8787.on.boat.dev"],
  ];
  for (const [env, host] of cases) {
    const go = app(env, pending);
    await go(host, "/library/1");
    await go(host, "/review", { "x-uid": "3" });
    assert.equal((await go(host, "/boom")).status, 500);
  }
  await Promise.all(pending);
  assert.equal(calls.length, 0);
});

test("Uncaught Worker errors reach Sentry as a scrubbed envelope", async (t) => {
  const calls = sink(t),
    pending: Promise<unknown>[] = [];
  const go = app(live, pending);
  const res = await go("scry.mistystep.io", "/boom", {
    cookie: "better-auth.session_token=abc123secretcookievalue",
  });
  assert.equal(res.status, 500);
  await go("scry.mistystep.io", "/down");
  await Promise.all(pending);
  assert.equal(calls.length, 2);
  const [crash, down] = calls;
  assert.equal(crash.url, "https://o42.ingest.us.sentry.io/api/4507/envelope/");
  const headers = new Headers(crash.init.headers);
  assert.equal(headers.get("content-type"), "application/x-sentry-envelope");
  assert.match(
    headers.get("x-sentry-auth")!,
    /^Sentry sentry_version=7, sentry_key=publickey123, sentry_client=scry-edge\//,
  );
  const lines = String(crash.init.body).split("\n");
  assert.equal(lines.length, 3);
  const [head, item, event] = lines.map((l) => JSON.parse(l));
  assert.equal(head.dsn, DSN);
  assert.equal(head.event_id, event.event_id);
  assert.match(event.event_id, /^[0-9a-f]{32}$/);
  assert.deepEqual(item, { type: "event" });
  assert.equal(event.release, SHA);
  assert.equal(event.environment, "production");
  assert.deepEqual(event.tags, {
    route: "/boom",
    source: "worker",
    status: "500",
  });
  const err = event.exception.values[0];
  assert.equal(err.type, "TypeError");
  assert.equal(err.value, "TypeError in GET /boom");
  assert.ok(err.stacktrace.frames.length > 0);
  const body = String(crash.init.body);
  for (const leak of [
    "Mitochondria",
    "ada@",
    "opaque_tok",
    "abc123secret",
    "cookie",
    "SpoofedCardFunction",
  ])
    assert.equal(body.includes(leak), false, leak);
  const http = JSON.parse(String(down.init.body).split("\n")[2]);
  assert.equal(http.exception.values[0].type, "HttpError");
  assert.equal(http.exception.values[0].value, "GET /down answered 503");
  assert.equal(http.tags.status, "503");
});

test("Sentry DSN parsing and envelope shape", () => {
  assert.deepEqual(sentryTarget(DSN), {
    key: "publickey123",
    dsn: DSN,
    endpoint: "https://o42.ingest.us.sentry.io/api/4507/envelope/",
  });
  assert.equal(
    sentryTarget("https://k@sentry.example.com/relay/9")?.endpoint,
    "https://sentry.example.com/relay/api/9/envelope/",
  );
  for (const bad of [
    undefined,
    "",
    "not a url",
    "http://k@h/1",
    "https://h/1",
    "https://k@h/x",
  ])
    assert.equal(sentryTarget(bad), null);
  const event = sentryEvent({ RELEASE: "" } as any, {
    type: "Error",
    message: "m",
    frames: [],
    route: "/",
    source: "browser",
  });
  assert.match(event.release, /^\d+\.\d+\.\d+$/);
  const [head, item] = envelope(DSN, event)
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.equal(head.dsn, DSN);
  assert.equal(item.type, "event");
});

test("Scrubbing removes personal data, credentials and study content", () => {
  assert.equal(
    scrub(`Failed "What is the capital of France?" for bob.smith+x@mail.co.uk`),
    "Failed [text] for [email]",
  );
  assert.equal(
    scrub("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def"),
    "Authorization [redacted]",
  );
  assert.equal(
    scrub("GET https://scry.mistystep.io/api/auth/magic-link/verify?token=abc"),
    "GET https://scry.mistystep.io/api/auth/magic-link/verify",
  );
  assert.equal(scrub("cookie=session123; x"), "cookie [redacted] x");
  assert.equal(scrub("opaque_51Habcdefghijklmnopqrstuv"), "[redacted]");
  assert.equal(scrub("x".repeat(500)).length <= 240, true);
  assert.equal(route("/api/v1/items/42/again"), "/api/v1/items/:id/again");
  assert.equal(route("/library/ideas/42?note=secret"), "/library/ideas/:id");
  assert.equal(route("/library/items/99"), "/library/items/:id");
  assert.equal(route("/ada@example.com"), "/:id");
  assert.equal(route("/foo/secret%20card"), "/foo/:id");
});

test("Browser reports keep only a closed vocabulary", () => {
  const f = clientFailure({
    type: "<script>alert(1)</script>",
    message: "Cannot read 'Krebs cycle answer' of ada@example.com",
    stack:
      "TypeError: x\n    at render (https://scry.mistystep.io/screen.js?v=2:10:5)\n    at evil (https://cdn.example.com/inject.js:1:1)\n    at https://scry.mistystep.io/theme.js:3:9",
    route: "/library/991/secret-card-text-path-that-is-long",
    extra: "ignored",
  });
  assert.equal(f.type, "Error");
  assert.equal(f.message, "Error on other");
  const card = clientFailure({
    type: "TypeError",
    message: "Failed to render flashcard: The capital of Lydora is Amber Bay",
    stack:
      "TypeError: neutral test prose\n    at StudyAnswerOrchid (https://scry.mistystep.io/app.js:14:2)\n    at show (https://scry.mistystep.io/screen.js:2:3)",
    route: "/study",
  });
  assert.equal(card.message, "TypeError on /study");
  assert.equal(JSON.stringify(card).includes("Lydora"), false);
  assert.equal(JSON.stringify(card).includes("StudyAnswerOrchid"), false);
  assert.equal(JSON.stringify(card).includes("show"), false);
  assert.equal(f.route, "other");
  assert.equal(f.source, "browser");
  assert.deepEqual(
    f.frames.map((x) => [x.function, x.filename, x.lineno]),
    [
      ["?", "/theme.js", 3],
      ["?", "[other]", 1],
      ["?", "/screen.js", 10],
    ],
  );
  assert.equal(
    clientFailure({ type: "TypeError", route: "/library/12" }).route,
    "/library/:id",
  );
  assert.equal(
    clientFailure({ type: "TypeError", route: "/library/ideas/42" }).route,
    "/library/ideas/:id",
  );
  assert.equal(
    clientFailure({ type: "TypeError", route: "/library/items/99" }).route,
    "/library/items/:id",
  );
  assert.equal(clientFailure(null).type, "Error");
  assert.deepEqual(frames("fn@https://scry.mistystep.io/screen.js:4:2"), [
    { function: "fn", filename: "/screen.js", lineno: 4, colno: 2 },
  ]);
});

test("Browser error admission is rate bounded", () => {
  const now = 1_000_000;
  const ok = Array.from({ length: 7 }, () => admit("visitor-a", now));
  assert.deepEqual(ok, [true, true, true, true, true, false, false]);
  assert.equal(admit("visitor-a", now + 61_000), true);
  let total = 0;
  for (let i = 0; i < 200; i++) if (admit("v" + i, now + 200_000)) total++;
  assert.equal(total, 60);
});

test("Sentry capture is a no-op without a DSN or on previews", async (t) => {
  const calls = sink(t);
  const failure = clientFailure({ type: "Error" });
  for (const env of [
    { ...live, SENTRY_DSN: "" },
    { ...live, PREVIEW: "1" },
  ]) {
    const c = {
      env,
      req: { url: "https://scry.mistystep.io/", header: () => undefined },
    } as any;
    // Previews record locally for /preview/telemetry; nothing is delivered.
    await capture(c, failure);
  }
  assert.equal(calls.length, 0);
});

// The real Worker: PostHog pointed at a local sink, Sentry unset.
const here = new URL("..", import.meta.url).pathname;
test("Worker sends page views to PostHog and bounds /api/client-error", async (t) => {
  const seen: any[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      seen.push({ path: req.url, body: JSON.parse(body) });
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = (server.address() as any).port;
  const persist = mkdtempSync(join(tmpdir(), "scry-telemetry-"));
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(here, "wrangler.jsonc"),
    persist: { path: join(persist, "v3") },
    remoteBindings: false,
    envFiles: [],
  });
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(here, "migration/schema.sql"), "utf8"));
  db.exec(readFileSync(join(here, "auth.sql"), "utf8"));
  const ddl = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' AND sql IS NOT NULL ORDER BY rowid",
    )
    .all();
  await env.DB.batch(ddl.map((d) => env.DB.prepare(String(d.sql))));
  await dispose();
  const vars = {
    PREVIEW: "0",
    ORIGIN: "https://scry.mistystep.io",
    AUTH_SECRET: "s".repeat(40),
    RELEASE: SHA,
    POSTHOG_API_KEY: "phc_local",
    POSTHOG_HOST: `http://127.0.0.1:${port}`,
  };
  const w = await unstable_startWorker({
    config: join(here, "wrangler.jsonc"),
    bindings: Object.fromEntries(
      Object.entries(vars).map(([k, v]) => [
        k,
        { type: "plain_text" as const, value: v },
      ]),
    ),
    dev: {
      server: { port: 0 },
      inspector: false,
      persist,
      logLevel: "none",
    } as any,
  });
  t.after(async () => {
    await w.dispose();
    rmSync(persist, { recursive: true, force: true });
  });
  await w.ready;
  const get = (path: string, init?: RequestInit) =>
    w.fetch("http://scry.test" + path, init as any);
  const until = async (n: number) => {
    for (let i = 0; i < 100 && seen.length < n; i++)
      await new Promise((r) => setTimeout(r, 50));
  };

  for (const [path, ua] of [
    ["/", "Mozilla/5.0"],
    ["/signin", "Mozilla/5.0 MistyStep-QA"],
    ["/signup", "MistyStep-Simulacra/1"],
  ])
    assert.equal(
      (await get(path, { headers: { "user-agent": ua } })).status,
      200,
    );
  await until(3);
  assert.deepEqual(
    seen
      .map((s) => [
        s.path,
        s.body.event,
        s.body.properties.$pathname,
        s.body.properties.traffic_source ?? null,
      ])
      .sort(),
    [
      ["/i/v0/e/", "$pageview", "/", null],
      ["/i/v0/e/", "$pageview", "/signin", "qa"],
      ["/i/v0/e/", "$pageview", "/signup", "simulacra"],
    ],
  );
  for (const s of seen) {
    assert.equal(s.body.properties.$host, "scry.mistystep.io");
    assert.equal(s.body.properties.project, "scry");
    assert.equal(s.body.properties.$process_person_profile, false);
  }
  // Not-found pages, assets and JSON are not page views.
  assert.equal((await get("/study", { redirect: "manual" })).status, 404);
  await get("/api/health");
  await get("/static/app.css");
  const health = await (await get("/api/health")).json<any>();
  assert.deepEqual(health.telemetry, { analytics: "posthog", errors: "off" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(seen.length, 3);

  const post = (body: string, origin = "https://scry.mistystep.io") =>
    get("/api/client-error", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "cf-connecting-ip": "198.51.100.7",
      },
      body,
    });
  const report = JSON.stringify({
    type: "TypeError",
    message: "x",
    route: "/study",
  });
  assert.equal((await post(report, "https://evil.example")).status, 403);
  assert.equal(
    (
      await get("/api/client-error", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          authorization: "Bearer any-non-empty-value",
          "content-type": "application/json",
        },
        body: report,
      })
    ).status,
    403,
  );
  assert.equal((await post("x".repeat(9000))).status, 413);
  assert.equal((await get("/api/preview/telemetry")).status, 404);
  assert.equal((await get("/preview/telemetry")).status, 404);
  assert.equal((await get("/preview/crash")).status, 404);
  assert.equal(
    (await (await get("/")).text()).includes("/preview/telemetry"),
    false,
  );
  assert.equal((await post("{not json")).status, 400);
  assert.equal((await post("[1]")).status, 400);
  // The two rejected reports above count toward the five-a-minute bound.
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await post(report)).status);
  assert.deepEqual(codes, [204, 204, 204, 429]);
});

test("Previews keep the would-be payloads for inspection and send nothing", async (t) => {
  const calls = sink(t),
    pending: Promise<unknown>[] = [];
  const go = app({ ...live, PREVIEW: "1" }, pending);
  await go("preview.example", "/library/5", {
    "user-agent": "MistyStep-QA",
    "cf-connecting-ip": "192.0.2.1",
  });
  const me = { "user-agent": "MistyStep-QA", "cf-connecting-ip": "192.0.2.1" };
  assert.equal((await go("preview.example", "/boom", me)).status, 500);
  await go("preview.example", "/library/9", { "user-agent": "Other" });
  await Promise.all(pending);
  assert.equal(calls.length, 0);
  const as = (h: Record<string, string>, uid = 0) =>
    ({
      env: { ...live, PREVIEW: "1" },
      get: (k: string) => (k === "uid" ? uid : null),
      req: { header: (n: string) => h[n] },
    }) as any;
  await go("preview.example", "/review", { ...me, "x-uid": "77" });
  await Promise.all(pending);
  const mine = await suppressed(as(me));
  // Signed-out activity only: its page view and its error, not "Other" and not signed-in learner 77.
  assert.equal(mine.length, 2);
  assert.equal((await suppressed(as(me, 77))).length, 1);
  assert.equal((await suppressed(as(me, 88))).length, 0);
  assert.equal((await suppressed(as({ "user-agent": "Other" }))).length, 1);
  assert.equal((await suppressed(as({ "user-agent": "Nobody" }))).length, 0);
  const recent = mine;
  const view = recent.find((r) => r.to === "posthog")!,
    crash = recent.find((r) => r.to === "sentry")!;
  assert.equal(view.to, "posthog");
  const p = view.payload as any;
  assert.equal(p.event, "$pageview");
  assert.equal(p.api_key, undefined);
  assert.equal(p.properties.$host, "scry.mistystep.io");
  assert.equal(p.properties.traffic_source, "qa");
  assert.equal(p.properties.$pathname, "/library/:id");
  assert.equal(crash.to, "sentry");
  const e = crash.payload as any;
  assert.equal(e.content_type, "application/x-sentry-envelope");
  assert.match(
    e.auth_header,
    /^Sentry sentry_version=7, sentry_key=preview-redacted, sentry_client=scry-edge\//,
  );
  assert.equal(e.envelope.split("\n").length, 3);
  assert.equal(e.header.event_id, e.event.event_id);
  assert.equal(e.header.dsn, "https://preview-redacted@sentry.invalid/0");
  assert.deepEqual(e.item_header, { type: "event" });
  assert.equal(e.event.exception.values[0].value, "TypeError in GET /boom");
  assert.equal(JSON.stringify(mine).includes("192.0.2.1"), false);
  assert.equal(JSON.stringify(mine).includes("owner"), false);
  assert.equal(JSON.stringify(mine).includes("card_reviewed"), false);
});

test("The preview telemetry page escapes payloads", () => {
  const html = outboxView([
    {
      at: "t",
      to: "sentry",
      payload: { event: { exception: { values: [{ type: "<b>X</b>" }] } } },
    },
    {
      at: "t",
      to: "posthog",
      payload: { event: "$pageview", properties: { $pathname: "<script>" } },
    },
  ]);
  assert.match(html, /Sentry · &lt;b&gt;X&lt;\/b&gt;/);
  assert.match(html, /PostHog · \$pageview/);
  assert.equal(html.includes("<script>"), false);
  assert.match(outboxView([]), /Nothing yet/);
});

test("Real Worker preview outbox captures signup, study, review, Readwise sync and crash without external delivery", async (t) => {
  const persist = mkdtempSync(join(tmpdir(), "scry-milestones-"));
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(here, "wrangler.jsonc"),
    persist: { path: join(persist, "v3") },
    remoteBindings: false,
    envFiles: [],
  });
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(here, "migration/schema.sql"), "utf8"));
  db.exec(readFileSync(join(here, "auth.sql"), "utf8"));
  db.exec(readFileSync(join(here, "migration/readwise.sql"), "utf8"));
  db.exec(readFileSync(join(here, "migration/reader.sql"), "utf8"));
  const ddl = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' AND sql IS NOT NULL ORDER BY rowid",
    )
    .all();
  await env.DB.batch(ddl.map((d) => env.DB.prepare(String(d.sql))));
  await dispose();

  const origin = "http://preview.test";
  const w = await unstable_startWorker({
    config: join(here, "wrangler.jsonc"),
    bindings: Object.fromEntries(
      Object.entries({
        PREVIEW: "1",
        ORIGIN: origin,
        AUTH_SECRET: "s".repeat(40),
        RELEASE: SHA,
      }).map(([k, v]) => [k, { type: "plain_text" as const, value: v }]),
    ),
    dev: {
      server: { port: 0 },
      inspector: false,
      persist,
      logLevel: "none",
    } as any,
  });
  t.after(async () => {
    await w.dispose();
    rmSync(persist, { recursive: true, force: true });
  });
  await w.ready;

  let cookie = "";
  const ua = "Mozilla/5.0 MistyStep-QA";
  const call = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("user-agent", ua);
    headers.set("cf-connecting-ip", "192.0.2.55");
    if (cookie) headers.set("cookie", cookie);
    if (init.method && !["GET", "HEAD"].includes(init.method))
      headers.set("origin", origin);
    const res = await w.fetch(origin + path, {
      ...init,
      headers,
      redirect: "manual",
    } as any);
    const setCookies =
      typeof (res.headers as any).getSetCookie === "function"
        ? (res.headers as any).getSetCookie()
        : [];
    if (setCookies.length) {
      const pairs = new Map(
        cookie
          .split("; ")
          .filter(Boolean)
          .map((p) => p.split("=", 2) as [string, string]),
      );
      for (const sc of setCookies) {
        const [k, v] = sc.split(";")[0].split("=", 2);
        if (k) pairs.set(k, v ?? "");
      }
      cookie = [...pairs].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    return res;
  };

  // Sign up via preview fresh library link -> signup_completed + /study $pageview.
  const tryRes = await call("/api/auth/try", { method: "POST" });
  const tryBody = await tryRes.text();
  assert.equal(tryRes.status, 200, tryBody);
  const tried = JSON.parse(tryBody) as { link: string };
  const verify = await call(
    new URL(tried.link).pathname + new URL(tried.link).search,
  );
  assert.equal(verify.status, 302);
  assert.equal((await call("/study")).status, 200);

  // Connect preview Readwise fixture and sync -> readwise_synced (adds exact cards).
  assert.equal(
    (
      await call("/api/readwise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "demo-telemetry-token" }),
      })
    ).status,
    200,
  );
  const synced = await (
    await call("/api/readwise/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reader: false }),
    })
  ).json<any>();
  assert.ok(synced.added > 0);

  // Start study session -> study_started, then review a card -> card_reviewed.
  const due = await (await call("/api/v1/due")).json<any>();
  assert.ok(due.current?.id);
  const rev = await call("/api/v1/reviews", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item_id: due.current.id, answer: "sample" }),
  });
  assert.equal(rev.status, 201);

  // Trigger simulated crash and browser error while signed in -> complete Sentry envelopes.
  assert.equal((await call("/preview/crash")).status, 500);
  assert.equal(
    (
      await call("/api/client-error", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "TypeError",
          route: "/study",
          stack: "    at show (http://preview.test/screen.js:42:7)",
        }),
      })
    ).status,
    204,
  );

  // Wait briefly for waitUntil promises and inspect /api/preview/telemetry.
  await new Promise((r) => setTimeout(r, 150));
  const outbox = await (
    await call("/api/preview/telemetry")
  ).json<{
    delivered: boolean;
    scope: string;
    events: { to: string; payload: any }[];
  }>();
  assert.equal(outbox.delivered, false);
  assert.equal(outbox.scope, "session");
  const phEvents = outbox.events
    .filter((e) => e.to === "posthog")
    .map((e) => e.payload);
  const names = new Set(phEvents.map((p) => p.event));
  for (const required of [
    "$pageview",
    "signup_completed",
    "readwise_synced",
    "study_started",
    "card_reviewed",
  ])
    assert.ok(names.has(required), `missing ${required}`);
  for (const p of phEvents) {
    assert.equal(p.properties.$host, "scry.mistystep.io");
    assert.equal(p.properties.project, "scry");
    assert.equal(p.properties.repo, "misty-step/scry");
    assert.equal(p.properties.environment, "production");
    assert.equal(p.properties.release, SHA);
    assert.equal(p.properties.$process_person_profile, false);
    assert.equal(p.properties.$geoip_disable, true);
    assert.equal(p.properties.traffic_source, "qa");
  }
  const sentryEvents = outbox.events
    .filter((e) => e.to === "sentry")
    .map((e) => e.payload);
  assert.equal(sentryEvents.length, 2);
  for (const receipt of sentryEvents) {
    assert.equal(receipt.content_type, "application/x-sentry-envelope");
    assert.equal(receipt.envelope.split("\n").length, 3);
    assert.equal(receipt.header.event_id, receipt.event.event_id);
    assert.deepEqual(receipt.item_header, { type: "event" });
  }
  const crash = sentryEvents.find((s) => s.event.tags.source === "worker")!;
  assert.equal(crash.event.exception.values[0].type, "TypeError");
  assert.equal(
    crash.event.exception.values[0].value,
    "TypeError in GET /preview/crash",
  );
  const browserErr = sentryEvents.find(
    (s) => s.event.tags.source === "browser",
  )!;
  assert.equal(browserErr.event.exception.values[0].type, "TypeError");
  assert.equal(
    browserErr.event.exception.values[0].value,
    "TypeError on /study",
  );
  assert.equal(JSON.stringify(outbox).includes("Lydora"), false);
  assert.equal(JSON.stringify(outbox).includes("ada@"), false);
  assert.equal(JSON.stringify(outbox).includes("demo-telemetry-token"), false);

  // A separate cookie-free caller sharing the EXACT same User-Agent and IP
  // must NOT see any of the signed-in learner's study activity or learner ID.
  const separate = await (
    await w.fetch(origin + "/api/preview/telemetry", {
      headers: { "user-agent": ua, "cf-connecting-ip": "192.0.2.55" },
    } as any)
  ).json<{ delivered: boolean; scope: string; events: unknown[] }>();
  assert.equal(separate.delivered, false);
  assert.equal(separate.scope, "anonymous");
  assert.deepEqual(separate.events, []);
});

test("Telemetry trims secret whitespace/newlines and logs only status codes on non-2xx sinks", async (t) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const warns: unknown[][] = [];
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response("unauthorized secret details", { status: 401 });
  }) as typeof fetch;
  console.warn = (...args: unknown[]) => {
    warns.push(args);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  });

  const pending: Promise<unknown>[] = [];
  const go = app(
    {
      ...live,
      POSTHOG_API_KEY: "  phc_trimmed_key\n",
      POSTHOG_HOST: "  https://us.i.posthog.com/ \n",
      SENTRY_DSN: `\n ${DSN} \n`,
    },
    pending,
  );
  await go("scry.mistystep.io", "/library/5");
  await go("scry.mistystep.io", "/boom");
  await Promise.all(pending);

  assert.equal(calls.length, 2);
  const ph = calls.find((c) => c.url.includes("posthog"))!;
  const sn = calls.find((c) => c.url.includes("sentry"))!;
  assert.equal(ph.url, "https://us.i.posthog.com/i/v0/e/");
  assert.equal(json(ph).api_key, "phc_trimmed_key");
  assert.equal(sn.url, "https://o42.ingest.us.sentry.io/api/4507/envelope/");
  assert.deepEqual(warns.map((w) => w.join(":")).sort(), [
    "telemetry:posthog:401",
    "telemetry:sentry:401",
  ]);
  assert.equal(JSON.stringify(warns).includes("phc_trimmed_key"), false);
  assert.equal(JSON.stringify(warns).includes("unauthorized"), false);
});
