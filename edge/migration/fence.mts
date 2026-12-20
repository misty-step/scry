import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, lstatSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { digest } from "../src/images.ts";

// Production is a separate, explicit path. Neither mode manages systemd,
// ingress, DNS or the server lifecycle. Never forward provider credentials.
export async function fence(work: string, source?: string) {
  const script = fileURLToPath(new URL("./fence.py", import.meta.url));
  const { PATH, HOME, SSH_AUTH_SOCK, TMPDIR } = process.env;
  const options = { env: { PATH, HOME, SSH_AUTH_SOCK, TMPDIR } };
  const child = source
    ? spawn("python3", ["-I", script, "--local", source], options)
    : spawn(
        "ssh",
        [
          "-T",
          "-o",
          "BatchMode=yes",
          "-o",
          "StrictHostKeyChecking=yes",
          "-o",
          "ForwardAgent=no",
          "-o",
          "ServerAliveInterval=10",
          "-o",
          "ServerAliveCountMax=2",
          "scry-prod",
          "sudo -n -u scry python3 -I -c 'import base64;exec(base64.b64decode(\"" +
            readFileSync(script).toString("base64") +
            "\"))' --production",
        ],
        options,
      );
  let lost = false;
  child.stdin.on("error", () => {
    lost = true;
  });
  child.on("error", () => {
    lost = true;
  });
  child.on("exit", () => {
    lost = true;
  });
  child.stderr.on("data", (chunk) => {
    process.stderr.write(chunk);
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  async function message() {
    const timer = setTimeout(() => child.kill(), 60000);
    try {
      const answer = await lines.next();
      if (answer.done || lost) throw Error("write fence unavailable");
      try {
        return JSON.parse(answer.value);
      } catch {
        throw Error("invalid response from source fence");
      }
    } finally {
      clearTimeout(timer);
    }
  }
  function close() {
    child.stdin.end();
  }
  try {
    const { digest: hash, content } = await message();
    const bytes = Buffer.from(content, "base64");
    if (digest(bytes) !== hash) throw Error("snapshot transfer mismatch");
    const file = join(work, "snapshot.db");
    if (!existsSync(file))
      writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
    async function probe() {
      if (
        lost ||
        !lstatSync(file).isFile() ||
        digest(readFileSync(file)) !== hash
      )
        throw Error("source fence or snapshot changed; use a fresh window");
      child.stdin.write("probe\n");
      if ((await message()).held !== hash) throw Error("write fence lost");
    }
    await probe();
    return { file, probe, close, alive: () => !lost };
  } catch (err) {
    close();
    throw err;
  }
}
