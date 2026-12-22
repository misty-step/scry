import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getPlatformProxy, unstable_startWorker } from "wrangler";

const here = new URL("..", import.meta.url).pathname;

async function startEdge(vars: Record<string, string>) {
  const persist = mkdtempSync(join(tmpdir(), "scry-landing-"));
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
  const bindings = Object.fromEntries(
    Object.entries({ AUTH_SECRET: "s".repeat(40), ...vars }).map(([k, v]) => [
      k,
      { type: "plain_text" as const, value: v },
    ]),
  );
  const w = await unstable_startWorker({
    config: join(here, "wrangler.jsonc"),
    bindings,
    dev: {
      server: { port: 0 },
      inspector: false,
      persist,
      logLevel: "none",
    } as any,
  });
  await w.ready;
  return {
    fetch: (path: string, init?: RequestInit) =>
      w.fetch("http://local" + path, init as any),
    async close() {
      await w.dispose();
      rmSync(persist, { recursive: true, force: true });
    },
  };
}

test("Worker serves Dec 18 Cobalt Globe hero, Umber Gable FAQ footer, legal links, landing assets, strict CSP, and removes field.js and Ozymandias specimen", async (t) => {
  assert.equal(existsSync(join(here, "public/static/field.js")), false);
  const w = await startEdge({
    PREVIEW: "0",
    ORIGIN: "https://scry.mistystep.io",
    DECISIONS_KEY: "",
  });
  t.after(() => w.close());

  const homeRes = await w.fetch("/");
  assert.equal(homeRes.status, 200);
  const csp = homeRes.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'self'/);

  const html = await homeRes.text();
  assert.match(html, /class="public-print" data-edition="c" data-ending="a"/);
  assert.match(html, /href="\/landing\/press\.css"/);
  assert.match(html, /src="\/landing\/plates\.js"/);
  assert.match(html, /data-plate="globe"/);
  assert.match(html, /src="\/landing\/globe\.jpg"/);
  assert.match(html, /Remember <span>everything\.<\/span>/);
  assert.match(
    html,
    /Tell Scry what you want to learn\. It asks you questions just as the answers start to fade\./,
  );
  assert.match(html, /href="\/signup"[^>]*>Start the 7-day trial/);
  assert.match(html, /7 days free/);
  assert.match(html, /no card needed/);
  assert.match(html, /\$5\/month after/);
  assert.match(
    html,
    /<nav class="nav" aria-label="Account"><a href="\/signin">Sign in<\/a><\/nav>/,
  );
  assert.match(html, /icon-system-theme/);
  assert.match(html, /icon-light-theme/);
  assert.match(html, /icon-dark-theme/);

  // Warm Umber Gable colophon & FAQ footer
  assert.match(html, /<a class="return" href="#top"[^>]*>Scry<\/a>/);
  assert.match(html, /By <a href="https:\/\/mistystep\.io\/">Misty Step<\/a>/);
  assert.match(
    html,
    /<details name="about"><summary>What can I learn\?<\/summary>/,
  );
  // The card shows how practice works, so no accordion explains it. Without a
  // model key there is no honest verdict, so there is no card either.
  assert.doesNotMatch(html, /How does practice work|id="recall"/);
  assert.doesNotMatch(html, /rel="preload"/);
  assert.match(
    html,
    /<details name="about"><summary>What happens after 7 days\?<\/summary>/,
  );
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /href="\/terms"/);
  assert.match(html, /href="\/LICENSE"/);
  assert.match(html, /data-plate="delphi"/);
  assert.match(html, /src="\/landing\/delphi\.jpg"/);

  // Zero retired Nov 26 Ozymandias specimen or field.js dots
  assert.doesNotMatch(
    html,
    /Ozymandias|Shelley|data-specimen|data-memory-field|field\.js/i,
  );

  // Other routes stay cleanly scoped
  const signin = await (await w.fetch("/signin")).text();
  assert.doesNotMatch(signin, /public-print|data-plate="globe"/);
  for (const path of ["/", "/signin", "/terms", "/privacy"]) {
    const text = await (await w.fetch(path)).text();
    assert.match(text, /href="mailto:hello@mistystep.io">Contact/);
    assert.match(text, /data-plate="delphi"/);
    assert.match(text, /landing\/plates\.js/);
    assert.match(text, /landing\/press\.css/);
  }
  assert.match(signin, /data-plate="atlas"/);
  assert.match(signin, /id="pass"[^>]*>[^<]*<\/button>\s*<p id="notice"/);
  assert.doesNotMatch(html + signin, /· scry|>scry</);
  assert.match(signin, /icon-system-theme/);

  for (const [assetPath, expectedType] of [
    ["/landing/press.css", /text\/css/],
    ["/landing/plates.js", /javascript/],
    ["/landing/owl.jpg", /image\/jpeg/],
    ["/landing/atlas.jpg", /image\/jpeg/],
    ["/static/primitives.css", /text\/css/],
    ["/static/feedback.css", /text\/css/],
    ["/sets.svg", /image\/svg/],
    ["/landing/globe.jpg", /image\/jpeg/],
    ["/landing/delphi.jpg", /image\/jpeg/],
    ["/landing/grain.svg", /image\/svg\+xml/],
  ] as const) {
    const res = await w.fetch(assetPath);
    assert.equal(res.status, 200, assetPath);
    assert.match(
      res.headers.get("content-type") ?? "",
      expectedType,
      assetPath,
    );
    await res.body?.cancel();
  }

  // field.js is deleted from edge/ assets
  const fieldRes = await w.fetch("/static/field.js");
  assert.equal(fieldRes.status, 404);
  await fieldRes.body?.cancel();
});

test("unknown addresses are real 404s, signup offers only an email, and the licence is a page", async (t) => {
  const w = await startEdge({
    PREVIEW: "1",
    ORIGIN: "http://local",
    AI_KEY: "test",
    DECISIONS_KEY: "test",
  });
  t.after(() => w.close());
  for (const path of ["/nope-404", "/demo", "/library/ideas/x", "/signin/x"]) {
    const res = await w.fetch(path, { redirect: "manual" });
    assert.equal(res.status, 404, path);
    const html = await res.text();
    assert.match(html, /<h1 class="display">Page not found<\/h1>/);
    assert.match(html, /class="btn btn-accent" href="\/"/);
    assert.doesNotMatch(html, /<form|id="pass"/);
  }
  // A learner's own page says to sign in, without pretending to be sign-in.
  for (const path of ["/study", "/library", "/shelf", "/library/items/4"]) {
    const res = await w.fetch(path, { redirect: "manual" });
    assert.equal(res.status, 404, path);
    assert.match(await res.text(), /class="btn" href="\/signin">Sign in/);
  }
  const { link } = await (
    await w.fetch("/api/auth/try", {
      method: "POST",
      headers: { origin: "http://local", "content-type": "application/json" },
      body: "{}",
    })
  ).json<{ link: string }>();
  const url = new URL(link);
  const verified = await w.fetch(url.pathname + url.search, {
    redirect: "manual",
  });
  const cookie = verified.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  await verified.body?.cancel();
  for (const [path, status] of [
    ["/study", 200],
    ["/library", 200],
    ["/nope-404", 404],
  ] as const) {
    const res = await w.fetch(path, { headers: { cookie } });
    assert.equal(res.status, status, path);
    if (status === 404) assert.match(await res.text(), /Back to Study/);
    else await res.body?.cancel();
  }

  const signup = await (await w.fetch("/signup")).text();
  assert.match(signup, /<button class="btn btn-accent">Start my free trial</);
  assert.match(signup, /7 days free · no card needed/);
  assert.match(signup, /Enter your email to create your account/);
  assert.doesNotMatch(signup, /passkey/i);

  const license = await w.fetch("/LICENSE");
  assert.match(license.headers.get("content-type") ?? "", /text\/html/);
  const words = (s: string) => s.replace(/\s+/g, " ").trim();
  const shown = words((await license.text()).replace(/<[^>]*>/g, ""));
  const file = readFileSync(join(here, "../LICENSE"), "utf8");
  for (const paragraph of file.trim().split(/\n\s*\n/))
    assert.ok(shown.includes(words(paragraph)), paragraph.slice(0, 40));

  const home = await (await w.fetch("/")).text();
  assert.match(home, /id="recall"/);
  assert.match(home, /No account needed\. An AI provider checks your answer\./);

  // The policy says what a button does before it names it.
  const policy = await (await w.fetch("/privacy")).text();
  assert.match(policy, /explain it through other cards you already have/);
});

test("signed-out surfaces have no idle loops", () => {
  for (const file of ["press.css", "plates.js"])
    assert.doesNotMatch(
      readFileSync(join(here, "public/landing", file), "utf8"),
      /infinite|setTimeout|setInterval|requestAnimationFrame/,
      file,
    );
});
