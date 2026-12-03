#!/usr/bin/env node
// A local stand-in for Chimera for [FB-1] walkthroughs: it verifies each
// feedback.created delivery's HMAC-SHA256 signature over the exact body,
// ignores repeats by event ID, and records what it saw. It never prints the
// secret. Scripted failures exercise Scry's retry path.
//
//   FB1_SECRET=... FB1_FAIL_FIRST=2 FB1_DELAY_MS=0 node scripts/fb1-receiver.mjs <port> <log.jsonl>
//
// GET /  renders the received events; GET /events.json returns them.
import { createHmac, timingSafeEqual } from "node:crypto";
import { appendFileSync } from "node:fs";
import http from "node:http";

const [port, log] = process.argv.slice(2);
const secret = process.env.FB1_SECRET;
if (!port || !log || !secret) throw Error("Usage: FB1_SECRET=... fb1-receiver.mjs <port> <log.jsonl>");
let failFirst = Number(process.env.FB1_FAIL_FIRST || 0);
const delayMs = Number(process.env.FB1_DELAY_MS || 0); // a slow target
const seen = new Map(); // event id → record (dedupe)
const all = [];

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

http.createServer((req, res) => {
  if (req.method === "GET") {
    if (req.url === "/events.json") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ events: [...seen.values()], deliveries: all }));
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const rows = [...seen.values()].map(e => `<tr><td><code>${esc(e.event.id)}</code></td><td>${esc(e.event.feedback_id)}</td>
      <td>${esc(e.event.path)}</td><td>${esc(e.event.card_ref ?? "—")}</td><td>${esc(e.event.note)}</td>
      <td>${e.event.has_screenshot ? "yes" : "no"}</td><td class="ok">✓ verified</td><td>${e.attempts}</td><td>${esc(Object.keys(e.event).sort().join(", "))}</td></tr>`).join("");
    return res.end(`<!doctype html><meta name=viewport content="width=device-width"><title>Chimera stand-in</title>
<style>body{font:15px/1.45 system-ui;margin:24px;color:#1d1d1b;background:#faf8f3}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #ddd6c8;padding:6px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}.ok{color:#2f6b3a;font-weight:600}
code{font-size:12px}h1{font:600 20px/1.2 Georgia,serif}p{color:#5b574e}</style>
<h1>Chimera stand-in — feedback.created received</h1>
<p>${seen.size} unique event(s), ${all.length} delivery attempt(s), ${all.filter(d => !d.sigOk).length} bad signature(s). Each body's HMAC-SHA256 was verified with the shared secret before it was trusted.</p>
<table><tr><th>event id</th><th>feedback</th><th>path</th><th>card</th><th>note</th><th>screenshot</th><th>signature</th><th>attempts</th><th>fields</th></tr>${rows}</table>`);
  }
  const chunks = [];
  req.on("data", c => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    const want = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
    const got = String(req.headers["x-scry-signature"] || "");
    const sigOk = got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
    const rec = { at: new Date().toISOString(), method: req.method, contentType: req.headers["content-type"],
      eventHeader: req.headers["x-scry-event"], eventIdHeader: req.headers["x-scry-event-id"], sigOk, bytes: body.length };
    let status = 202;
    if (!sigOk) status = 401;
    else if (failFirst > 0) { failFirst--; status = 503; }
    rec.status = status;
    if (sigOk) {
      rec.event = JSON.parse(body);
      if (status === 202) {
        const prior = seen.get(rec.event.id);
        if (prior) { prior.attempts++; rec.duplicate = true; }
        else seen.set(rec.event.id, { event: rec.event, attempts: all.filter(d => d.event?.id === rec.event.id).length + 1 });
      }
    }
    all.push(rec);
    appendFileSync(log, JSON.stringify(rec) + "\n");
    setTimeout(() => res.writeHead(status).end(), delayMs);
  });
}).listen(Number(port), "127.0.0.1", () => console.log(`fb1-receiver on 127.0.0.1:${port}`));
