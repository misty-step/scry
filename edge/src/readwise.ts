import { Hono } from "hono";
import { z } from "zod";
import type { App } from "./types";
import { one, stmt, type Ctx } from "./api-common.ts";
import { track } from "./telemetry.ts";
import { example } from "./readwise-fixture.ts";

const app = new Hono<App>();
export default app;
const bytes = new TextEncoder();

// Domain-separated key per account. The IV is fresh even on replacement.
async function vault(c: Ctx) {
  if (!c.env.AUTH_SECRET) throw Error();
  const root = await crypto.subtle.importKey(
    "raw",
    bytes.encode(c.env.AUTH_SECRET),
    "HKDF",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: bytes.encode("scry/readwise/v1"),
      info: bytes.encode(String(c.get("uid"))),
    },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return {
    async seal(token: string) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        bytes.encode(token),
      );
      return btoa(String.fromCharCode(...iv, ...new Uint8Array(data)));
    },
    async open(sealed: string) {
      const data = Uint8Array.from(atob(sealed), (v) => v.charCodeAt(0));
      return new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: data.slice(0, 12) },
          key,
          data.slice(12),
        ),
      );
    },
  };
}

class Upstream extends Error {
  readonly status: number;
  readonly retry: number;
  constructor(status: number, header: string | null) {
    super();
    this.status = status;
    const seconds =
      header && /^\d+$/.test(header)
        ? Number(header)
        : Math.ceil((Date.parse(header ?? "") - Date.now()) / 1000);
    this.retry = Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : 60;
  }
}
async function call(c: Ctx, token: string, path: string) {
  const request = new Request("https://readwise.io/api/" + path, {
    headers: { Authorization: "Token " + token },
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
  });
  const result = await (c.env.PREVIEW === "1"
    ? example(request)
    : fetch(request));
  if (result.status !== (path === "v2/auth/" ? 204 : 200))
    throw new Upstream(result.status, result.headers.get("Retry-After"));
  return result;
}
function failure(c: Ctx, error: unknown) {
  if (error instanceof Upstream) {
    if ([401, 403].includes(error.status))
      return c.json(
        {
          error:
            "Readwise didn’t accept that token. Copy a fresh token from Readwise and try again.",
        },
        422,
      );
    if (error.status === 429) {
      c.header("Retry-After", String(error.retry));
      return c.json(
        {
          error: `Readwise is limiting requests. Nothing changed. Try again in ${error.retry} second${error.retry === 1 ? "" : "s"}.`,
        },
        429,
      );
    }
  }
  return c.json(
    {
      error:
        "Couldn’t complete the Readwise request. Nothing was imported. Try again in a few minutes.",
    },
    502,
  );
}
app.get("/", async (c) => {
  const row = await one(
    c,
    "SELECT synced_at,reader,sealed IS NULL needs_token FROM readwise_connections WHERE user_id=?",
  );
  return c.json({
    reader: !!row?.reader,
    connected: !!row && !row.needs_token,
    needs_token: !!row?.needs_token,
    synced_at: row?.synced_at ?? null,
    preview: c.env.PREVIEW === "1",
  });
});
app.post("/", async (c) => {
  const token = (await c.req.json<{ token: unknown }>().catch(() => null))
    ?.token;
  if (typeof token !== "string" || !/^\S{1,512}$/.test(token.trim()))
    return c.json(
      { error: "Paste your Readwise access token without spaces." },
      422,
    );
  try {
    await call(c, token.trim(), "v2/auth/");
    const sealed = await (await vault(c)).seal(token.trim());
    await stmt(
      c,
      `INSERT INTO readwise_connections(user_id,sealed,revision) VALUES(?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET sealed=excluded.sealed,revision=excluded.revision,cursor=NULL`,
      sealed,
      crypto.randomUUID(),
    ).run();
    return c.json({ connected: true });
  } catch (e) {
    return failure(c, e);
  }
});
app.delete("/", async (c) => {
  await stmt(c, "DELETE FROM readwise_connections WHERE user_id=?").run();
  return c.json({ connected: false });
});

const id = z.number().int().positive();
const page = z.object({
  nextPageCursor: z.string().min(1).nullable(),
  results: z.array(
    z.object({
      user_book_id: id,
      title: z.string().trim().min(1),
      author: z.string().nullish(),
      source_url: z.string().nullish(),
      readwise_url: z.string().nullish(),
      is_deleted: z.boolean().optional(),
      highlights: z.array(
        z.object({
          id,
          text: z.string(),
          note: z.string().nullish(),
          is_deleted: z.boolean().optional(),
          is_discard: z.boolean().optional(),
        }),
      ),
    }),
  ),
});
function link(...urls: (string | null | undefined)[]) {
  for (const url of urls)
    if (
      url &&
      URL.canParse(url) &&
      ["http:", "https:"].includes(new URL(url).protocol)
    )
      return new URL(url).href;
  return "";
}
// Practice a short completion, not a whole article. Keep the full passage
// alongside it, including when a learner rewrites the card.
function completion(text: string) {
  const words = text.trim().split(/\s+/).slice(0, 22);
  const n = Math.max(1, Math.floor(words.length / 3));
  const lead = words.slice(0, -n).join(" ");
  const tail = words.slice(-n).join(" ");
  if (
    bytes.encode(lead).length > 850 ||
    bytes.encode(tail).length > 1800 ||
    !lead
  ) {
    const chars = Array.from(text).slice(0, 100);
    const split = Math.floor(chars.length * 0.65);
    return {
      prompt: "Complete the passage: “" + chars.slice(0, split).join("") + "…”",
      answer: chars.slice(split).join(""),
    };
  }
  return { prompt: "Complete the passage: “" + lead + " …”", answer: tail };
}
type Entry = {
  origin: string;
  title: string;
  author: string;
  source: string;
  prompt: string;
  answer: string;
};
const locations = ["new", "later", "archive"];
const optionalText = z.string().nullish();
const documentPage = z.object({
  nextPageCursor: page.shape.nextPageCursor,
  results: z.array(
    z.object({
      id: z.string().trim().min(1),
      location: optionalText,
      category: optionalText,
      parent_id: optionalText,
      is_deleted: z.boolean().optional(),
      deleted: z.boolean().optional(),
      deleted_at: optionalText,
      title: optionalText,
      author: optionalText,
      source_url: optionalText,
      url: optionalText,
      summary: optionalText,
      excerpt: optionalText,
      notes: optionalText,
    }),
  ),
});

async function* pages<T>(
  c: Ctx,
  token: string,
  path: string,
  schema: z.ZodType<{ nextPageCursor: string | null; results: T[] }>,
  since: string | null,
  location?: string,
) {
  const params = new URLSearchParams();
  if (since) params.set("updatedAfter", since);
  if (location) params.set("location", location);
  const seen = new Set<string>();
  for (;;) {
    const res = await call(c, token, path + (params.size ? "?" + params : ""));
    const { results, nextPageCursor } = schema.parse(await res.json());
    yield results;
    if (!nextPageCursor) return;
    if (nextPageCursor.includes(token) || seen.has(nextPageCursor))
      throw Error();
    seen.add(nextPageCursor);
    params.set("pageCursor", nextPageCursor);
  }
}

async function download(
  c: Ctx,
  token: string,
  since: string | null,
  reader: boolean,
  readerSince: string | null,
) {
  const entries = new Map<string, Entry>();
  function save(
    origin: string,
    data: {
      external_id: string;
      title: string;
      author: string;
      url: string;
      text: string;
      note: string;
      kind?: "article";
      summary?: string;
    },
  ) {
    // Refuse reflected credentials before they reach D1, exports or the UI.
    if (Object.values(data).some((value) => value.includes(token)))
      throw Error();
    entries.set(data.external_id, {
      origin: "readwise:" + origin,
      title: data.title,
      author: data.author,
      source: JSON.stringify(data),
      ...completion(data.text),
    });
  }
  for await (const results of pages(c, token, "v2/export/", page, since)) {
    for (const book of results) {
      if (book.is_deleted) continue;
      const { title, user_book_id } = book,
        author = book.author ?? "";
      const url = link(
        book.source_url,
        book.readwise_url,
        "https://readwise.io/bookreview/" + user_book_id,
      );
      for (const h of book.highlights) {
        if (h.is_deleted || h.is_discard || !h.text.trim()) continue;
        save(String(user_book_id), {
          external_id: String(h.id),
          title,
          author,
          url,
          text: h.text,
          note: h.note ?? "",
        });
      }
    }
  }
  // Ask for each saved location so a busy feed never consumes the page budget.
  for (const location of reader ? locations : []) {
    for await (const docs of pages(
      c,
      token,
      "v3/list/",
      documentPage,
      readerSince,
      location,
    )) {
      for (const doc of docs) {
        if (
          doc.location !== location ||
          doc.is_deleted ||
          doc.deleted ||
          doc.deleted_at ||
          doc.parent_id ||
          doc.category === "highlight" ||
          doc.category === "note"
        )
          continue;
        const external_id = "reader:" + doc.id;
        const url = link(
          doc.source_url,
          doc.url,
          "https://read.readwise.io/read/" + encodeURIComponent(doc.id),
        );
        const title = doc.title?.trim() || url;
        const author = doc.author ?? "";
        const summary = doc.summary?.trim() || doc.excerpt?.trim() || "";
        const note = doc.notes ?? "";
        const text = summary || note.trim() || title;
        save(external_id, {
          external_id,
          kind: "article",
          title,
          author,
          url,
          summary,
          text,
          note,
        });
      }
    }
  }
  return [...entries.values()];
}

// Compare-and-swap inside the same D1 transaction as every library write.
// Disconnect, replacement or a faster sync invalidates all stale writes.
async function commit(
  c: Ctx,
  revision: string,
  start: string,
  reader: boolean,
  entries: Entry[],
) {
  const nonce = crypto.randomUUID();
  const ops = [
    stmt(
      c,
      `UPDATE readwise_connections SET synced_at=?2,cursor=?2,revision=?3,reader=?5
  WHERE user_id=?1 AND revision=?4 RETURNING synced_at`,
      start,
      nonce,
      revision,
      Number(reader),
    ),
  ];
  const guard =
    "EXISTS(SELECT 1 FROM readwise_connections WHERE user_id=?1 AND revision=?2)";
  for (let i = 0; i < entries.length; i += 200) {
    const chunk = JSON.stringify(entries.slice(i, i + 200));
    const query = (sql: string) => stmt(c, sql, nonce, chunk);
    ops.push(
      query(`INSERT INTO ideas(user_id,title,summary,origin,created_at)
        SELECT ?1,value->>'title',value->>'author',value->>'origin',unixepoch()
        FROM json_each(?3) WHERE ${guard} GROUP BY value->>'origin'
        ON CONFLICT DO UPDATE SET title=excluded.title, summary=excluded.summary
        WHERE excluded.origin GLOB 'readwise:reader:*' AND ideas.deleted_at=0
        AND (ideas.title<>excluded.title OR ideas.summary<>excluded.summary)`),
      query(`UPDATE items AS i SET source=j.value->>'source',
        prompt=CASE WHEN i.source->>'text'<>j.value->>'source'->>'text' THEN j.value->>'prompt' ELSE i.prompt END,
        answer=CASE WHEN i.source->>'text'<>j.value->>'source'->>'text' THEN j.value->>'answer' ELSE i.answer END
        FROM json_each(?3) j WHERE ${guard} AND i.user_id=?1 AND i.created_by='readwise' AND i.deleted_at=0
        AND i.source->>'external_id'=j.value->>'source'->>'external_id' AND i.source<>j.value->>'source'
        RETURNING id,source->>'kind' kind`),
      query(`INSERT INTO items(user_id,idea_id,prompt,answer,exact,source,created_by,created_at,due_at)
        SELECT ?1,d.id,j.value->>'prompt',j.value->>'answer',1,j.value->>'source','readwise',unixepoch(),unixepoch()
        FROM json_each(?3) j JOIN ideas d ON d.user_id=?1 AND d.origin=j.value->>'origin'
        WHERE ${guard} AND d.deleted_at=0 AND d.origin GLOB 'readwise:*'
        ON CONFLICT DO NOTHING RETURNING id,source->>'kind' kind`),
    );
  }
  const [lock, ...changes] = await c.env.DB.batch<{
    id: number;
    kind: string | null;
  }>(ops);
  if (!lock.results.length)
    return c.json(
      {
        error:
          "Your Readwise connection changed. Refresh Settings before syncing again.",
      },
      409,
    );
  const added = changes.filter((_, i) => i % 3 === 2).flatMap((r) => r.results);
  const updated = changes
    .filter((_, i) => i % 3 === 1)
    .flatMap((r) => r.results);
  const articles = [...updated, ...added].filter((i) => i.kind === "article");
  track(c, "readwise_synced", {
    added: added.length,
    updated: updated.length,
    reader,
  });
  return c.json({
    article_id: articles[0]?.id,
    articles: articles.length,
    added: added.length,
    updated: updated.length,
    synced_at: start,
    item_id: updated[0]?.id ?? added[0]?.id,
  });
}

app.post("/sync", async (c) => {
  const row = await one(
    c,
    "SELECT sealed,revision,cursor,reader FROM readwise_connections WHERE user_id=?",
  );
  if (!row) return c.json({ error: "Connect Readwise before syncing." }, 409);
  if (!row.sealed)
    return c.json({ error: "Replace your Readwise token to reconnect." }, 422);
  const input = z
    .object({ reader: z.boolean().optional() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!input.success)
    return c.json({ error: "Choose whether to include saved articles." }, 422);
  const reader = input.data.reader ?? !!row.reader;
  // A stale export response must not invalidate a newly replaced token.
  const revoke = async () => {
    await stmt(
      c,
      `UPDATE readwise_connections SET sealed=NULL,revision=?2
      WHERE user_id=?1 AND revision=?3`,
      crypto.randomUUID(),
      row.revision,
    ).run();
    return c.json(
      {
        error: "Readwise access ended. Replace your token to sync again.",
        needs_token: true,
      },
      422,
    );
  };
  let token;
  try {
    token = await (await vault(c)).open(row.sealed);
  } catch {
    return revoke();
  }
  // Start, not finish: changes during paging are seen on the next pull.
  const start = new Date().toISOString();
  try {
    return await commit(
      c,
      row.revision,
      start,
      reader,
      await download(
        c,
        token,
        row.cursor,
        reader,
        row.reader ? row.cursor : null,
      ),
    );
  } catch (e) {
    if (e instanceof Upstream && [401, 403].includes(e.status)) return revoke();
    return failure(c, e);
  }
});
