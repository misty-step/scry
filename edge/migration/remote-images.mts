import type { Images } from "./migrate.mts";

// Operator must supply the *paired* unbound bucket by name. Never infer a
// write target from the source database or use a preview or backup bucket.
export async function remoteImages(
  account: string,
  token: string,
  database: string,
  bucket: string,
): Promise<Images> {
  if (bucket !== database || !/^scry-import-[a-z0-9-]+$/.test(bucket))
    throw new Error("requires matching private scry-import-* bucket");
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}`;
  const init = {
    headers: { Authorization: "Bearer " + token },
    redirect: "error" as const,
  };
  async function domains(type: string) {
    const res = await fetch(base + "/domains/" + type, init);
    if (!res.ok) throw new Error("cannot check private bucket");
    const data = (await res.json()) as {
      success: boolean;
      result?: { enabled?: boolean; domains?: unknown[] };
    };
    if (!data.success) throw new Error("cannot check private bucket");
    return data.result;
  }
  const managed = await domains("managed");
  const custom = await domains("custom");
  if (
    managed?.enabled !== false ||
    !Array.isArray(custom?.domains) ||
    custom.domains.length
  )
    throw new Error("bucket must have no public access");

  return {
    async *list() {
      let cursor: string | undefined;
      do {
        const res = await fetch(
          base +
            "/objects?per_page=1000" +
            (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
          init,
        );
        if (!res.ok) throw Error("R2 inventory unavailable");
        const page = (await res.json()) as {
          success: boolean;
          result: { key: string }[];
          result_info?: { cursor?: string; is_truncated?: boolean };
        };
        if (!page.success || !Array.isArray(page.result))
          throw Error("R2 inventory unavailable");
        for (const item of page.result) yield item.key;
        const next = page.result_info?.cursor;
        if (
          (!next && page.result_info?.is_truncated) ||
          (next && next === cursor)
        )
          throw Error("incomplete R2 inventory");
        cursor = next;
      } while (cursor);
    },
    async read(key) {
      const res = await fetch(base + "/objects/" + key, init);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("private R2 read failed");
      return res.arrayBuffer();
    },
    async put(key, bytes) {
      const res = await fetch(base + "/objects/" + key, {
        ...init,
        method: "PUT",
        headers: {
          ...init.headers,
          "Content-Type": "application/octet-stream",
          "If-None-Match": "*",
        },
        body: new Uint8Array(bytes),
      });
      if (!res.ok) throw new Error("private R2 write not confirmed");
    },
  };
}
