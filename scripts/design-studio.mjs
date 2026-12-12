#!/usr/bin/env node
// Stage the comparison as a portable, local-only HTML document and its shared assets.
import { readFile, mkdir, cp, writeFile } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "design/studio");
const target = resolve(process.argv[2] || join(root, "design/studio/preview"));
if (target === source) throw new Error("Choose an output directory outside design/studio.");
await mkdir(target, { recursive: true });
const read = (name) => readFile(join(source, name), "utf8");
const [signin, recall, css, session] = await Promise.all(
  ["signin.html", "recall.html", "session.css", "session.js"].map(read),
);
const sources = {};
for (const id of ["a", "b", "c"]) {
  sources[id] = (await read(id + ".html"))
    .replace("</head>", () => `<style>${css}</style></head>`)
    .replace("<!-- signin -->", () => signin)
    .replace("<!-- recall -->", () => recall)
    .replace("</body>", () => `<script>${session}</script></body>`);
}
// Escape HTML script delimiters, including sequences supplied by prototype content.
const data = JSON.stringify(sources)
  .replace(/</g, "\\u003c")
  .replace(/\u2028/g, "\\u2028")
  .replace(/\u2029/g, "\\u2029");
const template = await readFile(join(source, "index.html"), "utf8");
await writeFile(
  join(target, "index.html"),
  template.replace("__SOURCES__", () => data),
);
await cp(join(root, "internal/web/static/fonts"), join(target, "fonts"), { recursive: true });
await cp(join(root, "internal/web/static/favicon.svg"), join(target, "favicon.svg"));
console.log(`Scry design studio: ${join(target, "index.html")}`);
