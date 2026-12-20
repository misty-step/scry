import { Hono } from "hono";
import { z } from "zod";
import type { App } from "./types";
import { one, stmt, type Ctx } from "./api-common.ts";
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
  constructor(status: number) {
    super();
    this.status = status;
  }
}
async function call(c: Ctx, token: string, path: string) {
  const request = new Request("https://readwise.io/api/v2/" + path, {
    headers: { Authorization: "Token " + token },
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
  });
  const result = await (c.env.PREVIEW === "1"
    ? example(request)
    : fetch(request));
  if (result.status !== (path === "auth/" ? 204 : 200))
    throw new Upstream(result.status);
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
    if (error.status === 429)
      return c.json(
        {
          error:
            "Readwise is limiting requests. Nothing changed. Wait a minute before trying again.",
        },
        429,
      );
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
    "SELECT synced_at,sealed IS NULL needs_token FROM readwise_connections WHERE user_id=?",
  );
  return c.json({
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
    await call(c, token.trim(), "auth/");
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
async function download(c: Ctx, token: string, since: string | null) {
  const params = new URLSearchParams();
  if (since) params.set("updatedAfter", since);
  const seen = new Set<string>();
  const entries = new Map<number, Entry>();
  for (;;) {
    const res = await call(
      c,
      token,
      "export/" + (params.size ? "?" + params : ""),
    );
    const { results, nextPageCursor } = page.parse(await res.json());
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
        const source = JSON.stringify({
          external_id: String(h.id),
          title,
          author,
          url,
          text: h.text,
          note: h.note ?? "",
        });
        if (source.includes(token)) throw Error();
        entries.set(h.id, {
          origin: "readwise:" + user_book_id,
          title,
          author,
          source,
          ...completion(h.text),
        });
      }
    }
    if (!nextPageCursor) return [...entries.values()];
    if (seen.has(nextPageCursor)) throw Error();
    seen.add(nextPageCursor);
    params.set("pageCursor", nextPageCursor);
  }
}

// Compare-and-swap inside the same D1 transaction as every library write.
// Disconnect, replacement or a faster sync invalidates all stale writes.
async function commit(
  c: Ctx,
  revision: string,
  start: string,
  entries: Entry[],
) {
  const nonce = crypto.randomUUID();
  const ops = [
    stmt(
      c,
      `UPDATE readwise_connections SET synced_at=?2,cursor=?2,revision=?3
  WHERE user_id=?1 AND revision=?4 RETURNING synced_at`,
      start,
      nonce,
      revision,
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
        ON CONFLICT DO NOTHING`),
      query(`UPDATE items AS i SET source=j.value->>'source',
        prompt=CASE WHEN i.source->>'text'<>j.value->>'source'->>'text' THEN j.value->>'prompt' ELSE i.prompt END,
        answer=CASE WHEN i.source->>'text'<>j.value->>'source'->>'text' THEN j.value->>'answer' ELSE i.answer END
        FROM json_each(?3) j WHERE ${guard} AND i.user_id=?1 AND i.created_by='readwise' AND i.deleted_at=0
        AND i.source->>'external_id'=j.value->>'source'->>'external_id' AND i.source<>j.value->>'source'
        RETURNING id`),
      query(`INSERT INTO items(user_id,idea_id,prompt,answer,exact,source,created_by,created_at,due_at)
        SELECT ?1,d.id,j.value->>'prompt',j.value->>'answer',1,j.value->>'source','readwise',unixepoch(),unixepoch()
        FROM json_each(?3) j JOIN ideas d ON d.user_id=?1 AND d.origin=j.value->>'origin'
        WHERE ${guard} AND d.deleted_at=0 AND d.origin GLOB 'readwise:*'
        ON CONFLICT DO NOTHING RETURNING id,idea_id`),
    );
  }
  const [lock, ...changes] = await c.env.DB.batch<{ id: number }>(ops);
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
  return c.json({
    added: added.length,
    updated: updated.length,
    synced_at: start,
    item_id: updated[0]?.id ?? added[0]?.id,
  });
}

app.post("/sync", async (c) => {
  const row = await one(
    c,
    "SELECT sealed,revision,cursor FROM readwise_connections WHERE user_id=?",
  );
  if (!row) return c.json({ error: "Connect Readwise before syncing." }, 409);
  if (!row.sealed)
    return c.json({ error: "Replace your Readwise token to reconnect." }, 422);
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
      await download(c, token, row.cursor),
    );
  } catch (e) {
    if (e instanceof Upstream && [401, 403].includes(e.status)) return revoke();
    return failure(c, e);
  }
});
