// Kaylee runs this from the private operator machine. This process has no
// routing, deploy, service-control or overwrite command. Keep it open.
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { lstatSync, mkdirSync, existsSync } from "node:fs";
import { fence } from "./fence.mts";
import { local, remote } from "./cli.mts";
import { migrate } from "./migrate.mts";

type Target = Pick<Awaited<ReturnType<typeof local>>, "images" | "run">;
type Guard = Awaited<ReturnType<typeof fence>>;

export async function execute(
  command: string,
  source: Guard,
  target: Target,
  live?: NodeJS.ProcessEnv,
) {
  if (!["sync", "auth", "verify", "rollback"].includes(command))
    throw Error("unexpected command");
  await source.probe();
  let checked = Date.now();
  const run: Target["run"] = async (sql, arg) => {
    if (!source.alive()) throw Error("write fence lost");
    if (Date.now() - checked > 5000) {
      await source.probe();
      checked = Date.now();
    }
    try {
      return await target.run(sql, arg);
    } catch {
      throw Error("D1 did not confirm statement; inspect before retry");
    }
  };
  if (command === "sync" || command === "auth") {
    await migrate(
      source.file,
      run,
      target.images,
      live,
      command === "auth" ? "auth" : "copy",
    );
    await source.probe();
  }
  // An independent read of every original column and every referenced image.
  // Never create a marker, finish an interrupted job or fix a stale rollback.
  const result = await migrate(
    source.file,
    async (sql, arg) => {
      if (!/^(SELECT |PRAGMA )/.test(sql))
        throw Error("verifier attempted a write");
      return run(sql, arg);
    },
    {
      ...target.images,
      put: async () => {
        throw Error("verifier attempted object write");
      },
    },
    live,
    "verify",
  );
  if (!result.replay) throw Error("expected completed copy");
  await source.probe();
  return {
    command,
    status: "matched",
    fence: "held",
    readOnlyReplay: true,
    authInstalled: result.authInstalled,
    stripeVerified: result.stripeVerified,
    imageCount: result.imageCount,
    excludedRows: result.excludedRows,
    counts: Object.fromEntries(
      Object.entries(result.source).map(([k, v]) => [k, v.count]),
    ),
    manifest: result.signature,
    rollback: command === "rollback" ? "unchanged-data-only" : undefined,
  };
}

async function main() {
  process.umask(0o077);
  const [mode, dir, ...args] = process.argv.slice(2);
  const production = mode === "--production";
  if (
    !dir ||
    !(
      (mode === "--local" && args.length === 1 && args[0]) ||
      (production &&
        args.length === 3 &&
        args[2] === "--confirm-scry-prod-window")
    )
  )
    throw Error(
      "window.mts --local WORK SOURCE | --production WORK D1_UUID BUCKET --confirm-scry-prod-window",
    );
  if (
    production &&
    (!process.stdin.isTTY ||
      !process.stdout.isTTY ||
      !/^[a-f0-9-]{36}$/i.test(args[0]) ||
      !/^scry-import-[a-z0-9-]+$/.test(args[1]) ||
      !process.env.CLOUDFLARE_API_TOKEN ||
      !/^[a-f0-9]{32}$/i.test(process.env.CLOUDFLARE_ACCOUNT_ID ?? "") ||
      !/^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY ?? "") ||
      !process.env.STRIPE_PRICE_ID)
  )
    throw Error(
      "production requires an interactive operator, exact targets and approved live bindings",
    );
  const work = resolve(dir);
  if (!existsSync(work)) mkdirSync(work, { mode: 0o700 });
  const stat = lstatSync(work);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid!() ||
    stat.mode & 0o077
  )
    throw Error("private operator directory required");
  const source = await fence(work, production ? undefined : args[0]);
  try {
    const target = production
      ? await remote(args[0], args[1])
      : await local(join(work, "target"));
    try {
      await source.probe();
      console.log(
        JSON.stringify({
          fence: "held",
          production,
          commands: ["sync", "auth", "verify", "rollback", "quit"],
        }),
      );
      const input = createInterface({ input: process.stdin, terminal: false });
      const watch = setInterval(() => {
        if (!source.alive()) {
          input.close();
          process.stdin.pause();
        }
      }, 500);
      try {
        for await (const line of input) {
          const command = line.trim();
          if (command === "quit") break;
          if (!command) continue;
          console.log(
            JSON.stringify(
              await execute(
                command,
                source,
                target,
                production ? process.env : undefined,
              ),
            ),
          );
        }
        if (!source.alive()) throw Error("write fence lost");
      } finally {
        clearInterval(watch);
        input.close();
        process.stdin.pause();
      }
    } finally {
      await target.dispose();
    }
  } finally {
    source.close();
  }
  console.log(JSON.stringify({ fence: "closing", trafficChanged: false }));
}
if (import.meta.main)
  main().catch((e) => {
    console.error("STOP — keep maintenance in place:", e.message);
    process.exitCode = 1;
  });
