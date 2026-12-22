import { register, signin } from "./passkey.js";
const $ = (s) => document.querySelector(s),
  view = $("#view"),
  path = location.pathname;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ],
  );
const ai = document.body.dataset.ai === "true";
const date = (t) =>
  new Date(t).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
function notice(text = "") {
  $("#notice").textContent = text;
  if (text) $("#notice").scrollIntoView({ block: "nearest" });
}
async function request(path, data, method = data ? "POST" : "GET") {
  let r;
  try {
    r = await fetch("/api/" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch {
    throw Error("Couldn’t reach Scry. Check your connection, then try again.");
  }
  const res = await r.json().catch(() => {
    throw Error("Scry couldn’t complete that request. Please try again.");
  });
  if (!r.ok) {
    if (r.status === 401 && view) location.assign("/signin");
    throw Object.assign(
      Error(res.error || res.message || "Please try again."),
      { status: r.status },
    );
  }
  return res;
}
const v1 = (path, ...args) => request("v1/" + path, ...args);
function bind(selector, fn) {
  const node = $(selector);
  if (!node) return;
  node.addEventListener(
    node.matches("form") ? "submit" : "click",
    async (e) => {
      e.preventDefault();
      const button = e.submitter || node;
      if (button.disabled) return;
      button.disabled = true;
      notice();
      try {
        await fn(node);
      } catch (err) {
        node.querySelector('[role="status"]')?.replaceChildren();
        // On the sign-in pages, say it right under the button that was used.
        if (node.closest(".signin-card")) node.after($("#notice"));
        notice(err.message);
      } finally {
        button.disabled = false;
      }
    },
  );
}
function show(html) {
  // Content settles in once, over the placeholder it replaces.
  view.classList.toggle("arriving", !!view.querySelector(".waiting"));
  view.innerHTML = html;
  window.printPlates?.();
  notice();
  scrollTo(0, 0);
}
const theme = $("#theme"),
  systemDark = matchMedia("(prefers-color-scheme: dark)"),
  themeLabels = { system: "System", light: "Light", dark: "Dark" };
function currentTheme() {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "system";
}
function nextTheme(current) {
  const osTheme = systemDark.matches ? "dark" : "light";
  const effective = current === "system" ? osTheme : current;
  const target = effective === "dark" ? "light" : "dark";
  return target === osTheme ? "system" : target;
}
function syncThemeMeta(mode) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (!meta) return;
  meta.content = mode === "system" ? "light dark" : mode;
  const light = meta.dataset.light || "#ECE7DB",
    dark = meta.dataset.dark || "#0E1115";
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((m) => m.remove());
  const add = (content, media) => {
    const m = document.createElement("meta");
    m.name = "theme-color";
    m.content = content;
    if (media) m.media = media;
    document.head.append(m);
  };
  if (mode === "light") add(light);
  else if (mode === "dark") add(dark);
  else {
    add(light, "(prefers-color-scheme: light)");
    add(dark, "(prefers-color-scheme: dark)");
  }
}
function appearance(t) {
  const mode = t === "light" || t === "dark" ? t : "system";
  if (mode === "system") {
    document.documentElement.removeAttribute("data-theme");
    localStorage.removeItem("appearance");
  } else {
    document.documentElement.dataset.theme = mode;
    localStorage.setItem("appearance", mode);
  }
  syncThemeMeta(mode);
  if (theme) {
    const next = nextTheme(mode);
    const label =
      "Appearance: " + themeLabels[mode] + ". Switch to " + themeLabels[next];
    theme.title = label;
    theme.setAttribute("aria-label", label);
  }
  markAppearance();
}
function markAppearance() {
  for (const choice of document.querySelectorAll("[data-appearance]"))
    choice.setAttribute(
      "aria-pressed",
      choice.dataset.appearance === currentTheme(),
    );
}
appearance(currentTheme());
systemDark.addEventListener("change", () => {
  if (currentTheme() === "system") appearance("system");
});
bind("#theme", async () => {
  const t = nextTheme(currentTheme());
  appearance(t);
  if (view) await request("settings", { theme: t }, "PATCH");
});
bind("#send", async () => {
  const label = $("#source").selectedOptions[0].textContent;
  const { email } = await request("preview/mailbox", {
    library: $("#source").value,
  });
  await request("auth/sign-in/magic-link", { email });
  $("#mailbox").innerHTML =
    "<p>Link sent to your test inbox. It expires in five minutes.</p>";
  testInbox($("#mailbox"), label);
});
// Previews never send mail: open the link from this browser's own inbox.
function testInbox(box, label) {
  box.insertAdjacentHTML(
    "beforeend",
    '<button id="read" class="btn btn-accent">Open test inbox</button>',
  );
  bind("#read", async () => {
    const { link } = await request("preview/mailbox");
    const url = new URL(link);
    if (url.origin !== location.origin) throw Error("Invalid link.");
    box.innerHTML =
      '<p>From Scry · Sign in to your library</p><p class="caption">Library: ' +
      esc(label) +
      '</p><a id="follow" class="btn btn-accent" href="' +
      esc(link) +
      '">Sign in to Scry</a>';
  });
}
bind("#sample", async () => {
  const { link } = await request("auth/try", {});
  if (!link) throw Error("Could not open a library.");
  location.assign(link);
});
bind("#email", async (form) => {
  const email = form.elements.email.value,
    preview = "preview" in form.dataset;
  await request("auth/sign-in/magic-link", {
    email: preview
      ? (await request("preview/mailbox", { library: "new" })).email
      : email,
    callbackURL: "/study",
    errorCallbackURL: "/signin",
  });
  const sent = document.createElement("div");
  sent.className = "sent";
  sent.innerHTML = `<p role="status" tabindex="-1">Check your inbox. We sent a link to <strong>${esc(email)}</strong>. It opens Scry and expires in five minutes.</p><p><a href="${path}">Use a different email</a></p>`;
  form.replaceWith(sent);
  sent.firstChild.focus();
  if (!preview) return;
  sent.insertAdjacentHTML(
    "beforeend",
    '<p class="caption">This is a preview, so no email is really sent. Open it here instead.</p>',
  );
  testInbox(sent, "New library");
});
bind("#pass", async () => {
  await signin();
  location.assign("/study");
});

// The landing page's one real card. It turns at its edge, so only one face
// is ever on the page for readers, keys and screen readers.
async function turn(next) {
  const sheet = $(".recall-sheet"),
    still = matchMedia("(prefers-reduced-motion: reduce)").matches,
    tilt = (deg) => `perspective(1400px) rotateY(${deg}deg)`,
    half = (from, to, duration, easing) =>
      still
        ? null
        : Promise.race([
            sheet.animate(
              [{ transform: tilt(from) }, { transform: tilt(to) }],
              { duration, easing },
            ).finished,
            // A page that isn't painting never finishes; show the verdict.
            new Promise((done) => setTimeout(done, duration + 100)),
          ]);
  await half(0, 90, 150, "cubic-bezier(.5, 0, 1, .6)");
  for (const face of sheet.children) face.hidden = face !== next;
  await half(-90, 0, 260, "cubic-bezier(.2, 0, 0, 1)");
}
// Out of answers for today: Check gives way to the free trial.
function spend(form) {
  form.dataset.spent = "";
  form.elements.answer.readOnly = true;
}
bind("#recall", async (form) => {
  const answer = form.elements.answer.value.trim(),
    status = $("#recall-status"),
    back = $("#recall-back");
  status.textContent = "Checking…";
  let result;
  try {
    result = await request("sample", { answer });
  } catch (error) {
    status.textContent = error.message;
    if (error.status === 429) {
      spend(form);
      $("a.recall-spent").focus({ preventScroll: true });
    }
    return;
  }
  status.textContent = "";
  const { verdict, reason, expected, days, left } = result;
  back.dataset.verdict = verdict;
  back.innerHTML = `<p class="recall-top"><strong>${verdictMark[verdict]}${verdictTitle[verdict]}</strong><span>Next review ${days === 1 ? "tomorrow" : "in " + days + " days"}</span></p>
    <h2>${esc(reason)}</h2>
    <div class="recall-key"><small>Key idea</small><p>${esc(expected)}</p></div>
    <div class="recall-foot"><p class="said">You said “${esc(answer)}”</p><button id="recall-again" class="btn">Try again</button></div>`;
  bind("#recall-again", async () => {
    form.reset();
    if (left < 1) spend(form);
    await turn(form);
    (left < 1 ? $("a.recall-spent") : form.elements.answer).focus();
  });
  await turn(back);
  back.focus({ preventScroll: true });
});
$("#recall textarea")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (!e.target.readOnly) $("#recall button").click();
});

const library = '<a class="btn" href="/library">Browse topics</a>';
const count = (n, label) => n + " " + label + (n === 1 ? "" : "s");
const add = '<a class="btn btn-accent" href="/create">Add cards</a>';
const sets = '<a class="btn" href="/starter-sets">Starter sets</a>';
const start = '<a class="btn btn-accent" href="/study">Start studying</a>';
const button = (id, label, primary = false) =>
  `<button id="${id}" class="btn ${primary ? "btn-accent" : ""}">${label}</button>`;
const icon = (d) =>
  `<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const icons = {
  explain: icon(
    '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><circle cx="12" cy="6" r="3"/><path d="m10.6 8.7-3.2 5.6m6-5.6 3.2 5.6M9 17h6"/>',
  ),
  pin: icon('<path d="M12 20V5m-6 6 6-6 6 6"/>'),
  archive: icon('<path d="M4 5h16v4H4zM5.5 9v10h13V9M10 13h4"/>'),
  place: icon('<path d="M4 19h4v-5h4V9h4V4h4"/>'),
  sort: icon('<path d="M4 7h16M4 12h11M4 17h6"/>'),
  clip: icon(
    '<path d="m20 11.5-8.5 8.5a5 5 0 0 1-7-7l9-9a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4l8-8"/>',
  ),
};
const explain = "Explain with cards I know";
// Every place that offers this on a due card says what it does to the card.
const returns = "Shows the answer, so this card returns tomorrow.";
const pinLabel = (pinned) =>
  pinned ? "Unpin this topic" : "Study this topic first";
// A control that says what it does before it is pressed.
const option = (tag, attributes, mark, title, note) =>
  `<${tag} ${attributes}>${icons[mark]}<span><strong>${title}</strong><small>${note}</small></span></${tag}>`;
// One undo for the latest triage step. It lives outside the view so it
// survives the queue redrawing underneath it.
let undoLast = null;
// The bar sits in the page, where the sorted card was (or above the waiting
// card), so it never covers the next card's controls.
function offerUndo(text, undo, at = 0) {
  $("#undo")?.remove();
  const list = $(".queue-list");
  const bar = document.createElement(list ? "li" : "div");
  bar.id = "undo";
  bar.className = "undo-bar";
  bar.innerHTML =
    '<span role="status"></span><button id="undo-last" data-key="z">Undo</button><button id="undo-close" aria-label="Dismiss">✕</button>';
  if (list) list.insertBefore(bar, list.children[at] ?? null);
  else view.prepend(bar);
  bar.querySelector("span").textContent = text;
  bind("#undo-last", async () => {
    const step = undoLast;
    if (!step) return;
    undoLast = null;
    await step();
    bar.remove();
  });
  bind("#undo-close", () => bar.remove());
  undoLast = undo;
}
// Where the first of these cards sits in the queue, if it is listed there.
const focusRow = (at) => {
  const rows = document.querySelectorAll(".queue-row");
  rows[Math.min(at, rows.length - 1)]
    ?.querySelector("a")
    .focus({ preventScroll: true });
};
const rowOf = (match) =>
  Math.max(0, [...document.querySelectorAll(".queue-row")].findIndex(match));
// Archive cards, redraw, and offer the way back.
async function archive(list, redraw) {
  const at = rowOf((r) => list.includes(Number(r.dataset.id)));
  const { previous, changed } = await v1("triage", {
    ids: list,
    archive: true,
  });
  await redraw();
  offerUndo(
    (changed === 1 ? "Card" : changed + " cards") +
      " archived. Scry won’t ask " +
      (changed === 1 ? "it" : "them") +
      " again.",
    async () => {
      await v1("triage", { restore: previous });
      await redraw();
      focusRow(at);
    },
    at,
  );
}
async function setPin(idea, pinned, name, redraw, card) {
  const at = rowOf((r) => Number(r.dataset.id) === card);
  await v1("ideas/" + idea, { pinned }, "PATCH");
  await redraw();
  offerUndo(
    pinned
      ? "“" + name + "” now comes first in Study."
      : "“" + name + "” is back in the usual order.",
    async () => {
      await v1("ideas/" + idea, { pinned: !pinned }, "PATCH");
      await redraw();
      focusRow(at);
    },
    at,
  );
}

// The explanation shows the answer, so the server holds a card that was due
// until tomorrow; `redraw` then takes it off the page behind the dialog.
async function openBridge(card, redraw) {
  $("#bridge")?.remove();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<dialog id="bridge" class="bridge" aria-labelledby="bridge-title">
  <div class="bridge-head"><h2 id="bridge-title">Explained with cards you know</h2><button id="bridge-close" aria-label="Close">✕</button></div>
  <div id="bridge-body" aria-live="polite"><p class="caption">Looking for connections in your library…</p><i class="mb-skeleton"></i><i class="mb-skeleton"></i><i class="mb-skeleton"></i></div></dialog>`,
  );
  const box = $("#bridge");
  let held = false;
  box.addEventListener("close", () => {
    box.remove();
    if (held) redraw?.();
  });
  box.showModal();
  bind("#bridge-close", () => box.close());
  const load = async () => {
    const body = box.querySelector("#bridge-body");
    let data;
    try {
      data = await v1("items/" + card.id + "/bridge", {});
    } catch (error) {
      data = { available: false, message: error.message, links: [] };
    }
    held ||= !!data.held;
    // Closed while the explanation was still on its way.
    if (!box.isConnected) return held && redraw?.();
    const links = data.links
      .map(
        (l) =>
          `<li><a href="/library/items/${l.id}">${esc(l.question)}</a>${l.why ? `<p>${esc(l.why)}</p>` : ""}</li>`,
      )
      .join("");
    body.innerHTML = `
  ${data.question ? `<p class="bridge-card"><strong>${esc(data.question)}</strong>${data.answer ? `<span>${esc(data.answer)}</span>` : ""}</p>` : ""}
  ${data.available ? `<p class="bridge-text">${esc(data.explanation)}</p>` : `<p role="alert">${esc(data.message)}</p>`}
  ${links ? `<h3>${data.available ? "Connects to" : "Also in this topic"}</h3><ul>${links}</ul>` : data.available ? '<p class="caption">Nothing else in your library connects to this yet.</p>' : ""}
  ${data.held ? '<p class="caption">You’ve just seen the answer, so this card will be asked again tomorrow.</p>' : ""}
  ${data.available ? "" : '<div class="line"><button id="bridge-retry" class="btn">Try again</button></div>'}`;
    bind("#bridge-retry", load);
  };
  await load();
}

// Single keys act on the queue or the waiting card, never while typing.
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || $("#bridge")?.open) return;
  if (e.target.matches("textarea, input, select")) {
    if (e.key === "Escape") e.target.blur();
    if (!e.target.matches("[type=checkbox]")) return;
  }
  const key = e.key.toLowerCase();
  const rows = [...document.querySelectorAll(".queue-row")];
  const at = rows.findIndex((r) => r.contains(document.activeElement));
  const step = { j: 1, k: -1, arrowdown: 1, arrowup: -1 }[key];
  if (step && rows.length) {
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, at + step))]
      .querySelector("a")
      .focus();
    return;
  }
  const scope = rows.length ? rows[at] : view;
  const target =
    key === "z" ? $("#undo-last") : scope?.querySelector(`[data-key="${key}"]`);
  if (target && !target.closest("[hidden]")) {
    e.preventDefault();
    target.click();
  }
});

const moon = (s) =>
  `<span aria-hidden="true" class="phase-plate" data-phase-name="${esc(s)}"></span>`;
const heading = (title, actions = "") =>
  `<div class="line"><h1>${esc(title)}</h1><div class="line end">${actions}</div></div>`;
function finish() {
  show(
    `${moon("Mastering")}<h1>Session finished.</h1><p>Your answers are saved. Come back when you’re ready.</p><div class="line">${library} <a href="/progress">See progress</a></div>`,
  );
}
const placementLink = (id) =>
  option(
    "a",
    `class="option" href="/study?placement=${id}"`,
    "place",
    "Test out what I already know",
    "Up to six quick questions. What you know moves ahead.",
  );
const nextReview = (due = "") => "Next review " + due.replace(/^due /, "");
const ticks = (at, total) =>
  `<div class="ticks" aria-hidden="true">${Array.from({ length: total }, (_, i) => '<i class="' + (i <= at ? "on" : "") + '"></i>').join("")}</div>`;
const verdictTitle = {
  correct: "Correct",
  almost: "Almost",
  incorrect: "Not quite",
};
const glyph = (d) =>
  `<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="${d}"/></svg>`;
const verdictMark = {
  correct: glyph("m8 12.3 2.7 2.7L16 9.5"),
  almost: glyph("M7.8 13c1.4-2 2.8-2 4.2-1s2.8 1 4.2-1"),
  incorrect: glyph("m9 9 6 6m0-6-6 6"),
};
function comparison(result) {
  return `<section class="comparison">
  <h2 class="flag">${verdictTitle[result.verdict]}</h2>
  ${result.correction ? "" : `<p>${esc(result.reason)}</p>`}
  <div class="answer-pair"><div><small>Your answer</small><p class="response">${esc(result.answer)}</p></div>
  <div><small>${result.correction ? "What you missed" : "Key idea"}</small><p class="response">${esc(result.correction ? result.reason : result.expected)}</p></div></div>
  </section>`;
}
// Help after an answer. The grade and the next review are already saved.
function practice(card, session, result) {
  const target = $(".comparison, .paper");
  if (result.guide) {
    target.insertAdjacentHTML(
      "beforeend",
      `<div class="line guide"><button id="guide" class="btn">Explain what I missed</button><small>Then one practice question. Uses your AI allowance.</small></div>`,
    );
    bind("#guide", async (button) => {
      const container = button.parentElement;
      button.textContent = "Writing an explanation…";
      try {
        const guide = await v1("recall/practice", {
          session,
          item_id: card.id,
          guide: true,
        });
        if (!container.isConnected) return;
        container.outerHTML = `<p class="guidance">${esc(guide.feedback)}</p>`;
        practice(card, session, { followup: guide.followup });
        $(".followup").open = true;
      } finally {
        button.textContent = "Explain what I missed";
      }
    });
    return;
  }
  if (!result.followup) return;
  target.insertAdjacentHTML(
    "beforeend",
    `<details class="followup">
   <summary>Practice question: ${esc(result.followup)}</summary>
   <form id="practice">
    <label>Your reply<textarea class="input" name="reply" rows="2" required placeholder="Answer in your own words"></textarea></label>
    <div class="line"><small>Practice only. Your next review stays the same.</small><button class="btn end">Check reply</button></div>
    <span role="status"></span>
   </form></details>`,
  );
  bind("#practice", async (form) => {
    const reply = form.elements.reply.value;
    const data = await waiting(form, () =>
      v1("recall/practice", { session, item_id: card.id, reply }),
    );
    form.outerHTML = `<section><div><small>Your reply</small><p>${esc(data.reply)}</p></div><div><small>Feedback</small><p>${esc(data.feedback)}</p></div></section>`;
  });
}
async function place(idea, session, stop = false) {
  const results = Number(new URLSearchParams(location.search).get("results"));
  const p = await v1(
    "recall/placement",
    session ? { session, stop } : results ? { idea, results } : { idea },
  );
  const back = `<a href="/study?idea=${idea}" class="btn btn-accent">Return to Study</a>`;
  if (!p.current) {
    if (!results && (p.tested || stop))
      history.replaceState(
        null,
        "",
        "/study?placement=" + idea + "&results=" + p.session,
      );
    if ((stop || p.ended === "stopped") && !p.tested)
      return show(
        `<h1>Check stopped.</h1><p>You didn’t answer any questions. Your schedule hasn’t changed.</p><div class="line">${back}${library}</div>`,
      );
    if (!p.tested)
      return show(
        `<h1>No new questions to test.</h1><p>The check uses new cards you can study today. Word-for-word cards stay in Study.</p><div class="line">${back}${library}</div>`,
      );
    show(`<div class="line">${moon("Learning")}<strong>What you already know · ${count(p.tested, "question")}</strong></div>
      <h1>Your starting point</h1>
      ${p.ended === "two_misses" ? "<p>We stopped after two misses in a row so you can practice those ideas in Study.</p>" : p.ended === "complete" ? "<p>You’ve checked all the new questions available in this set.</p>" : ""}
      <p>${p.placed ? count(p.placed, "card") + " moved ahead four days. " : ""}${p.tested > p.placed ? count(p.tested - p.placed, "card") + " to revisit tomorrow." : ""}</p>
      ${p.deferred ? `<div id="spacing"><p>We spread ${count(p.deferred, "related card")} over the next two to three days because you got every question in those concepts right. These cards are still ungraded.</p><button id="restore">Bring them back today</button></div>` : ""}
      <section><h2>By concept</h2>
      <p class="caption">Scores reflect this check only: 5 for correct, 2 for partial, 0 for missed. Topics tracks long-term mastery across all cards.</p>
      <div>${p.mastery.map((m) => `<div class="entry"><div><strong>${esc(m.title)}</strong><small>${m.correct} of ${m.tested} correct · Topics: ${esc(m.state)}</small></div><span class="score">${m.score} / 5</span></div>`).join("")}</div></section>
      <div class="line">${back}${library}</div>`);
    bind("#restore", async () => {
      const { restored } = await v1("recall/restore", { session: p.session });
      $("#spacing").textContent = restored
        ? count(restored, "card") + " returned to today’s queue."
        : "No deferred cards remain.";
    });
    return;
  }
  const done = () => place(idea, p.session, true);
  show(`<div class="desk"><strong>What you already know</strong><div class="gauge"><small>Question ${p.tested + 1} of up to ${p.cap}</small>${ticks(p.tested, p.cap)}</div><button id="stop">Finish</button></div>
    <form id="probe"><h1 class="prompt">${esc(p.current.question)}</h1>
    <textarea name="answer" class="input" placeholder="Answer in your own words" aria-label="Your answer" required rows="3"></textarea>
    <p class="caption">Correct answers move ahead four days. The rest come back tomorrow. Checks use your AI allowance.</p>
    <div class="line reply-bar"><span role="status"></span><button class="end btn btn-accent">Check answer</button></div></form>`);
  bind("#stop", done);
  bind("#probe", async (form) => {
    const answer = form.elements.answer.value;
    const result = await waiting(form, () =>
      v1("recall/check", { session: p.session, item_id: p.current.id, answer }),
    );
    const complete =
      p.last_question || (p.previous_miss && result.verdict === "incorrect");
    show(`<div class="desk"><strong>What you already know</strong><small>${esc(nextReview(result.schedule.due))}</small></div>
      <h1 class="prompt">${esc(p.current.question)}</h1>
      ${comparison(result)}
      <div class="line">${!complete ? '<button id="stop">Finish</button>' : ""}<button class="btn btn-accent end" id="continue">${!complete ? "Continue" : "See results"}</button></div>`);
    bind("#stop", done);
    practice(p.current, p.session, {
      ...result,
      guide: result.correction && !result.followup,
    });
    bind("#continue", () => place(idea, p.session));
  });
}
async function waiting(form, fn) {
  const controls = [
    ...form.elements,
    ...view.querySelectorAll("button"),
  ].filter(Boolean);
  const label = form.querySelector("[role=status]");
  for (const control of controls) control.disabled = true;
  label.textContent =
    form.id === "practice" ? "Checking your reply…" : "Checking your answer…";
  try {
    return await fn();
  } finally {
    for (const control of controls) control.disabled = false;
    label.textContent = "";
  }
}

async function study() {
  const placement = Number(
    new URLSearchParams(location.search).get("placement"),
  );
  if (placement) return place(placement);

  const idea = Number(new URLSearchParams(location.search).get("idea"));
  const {
    current,
    session,
    library: count,
    due_today,
    next_due_at,
  } = await v1(
    "due" +
      (new URLSearchParams(location.search).has("idea") ? "?idea=" + idea : ""),
  );
  if (!current) {
    if (!count) return shelf(true);
    if (due_today)
      return show(
        `<h1>No more cards in this session.</h1><p>Other cards may be outside this topic or waiting for more room in your daily study plan.</p><div class="line"><a class="btn btn-accent" href="/study?idea=0">Study all topics</a>${library}</div>`,
      );
    return show(
      `<h1>You’re caught up.</h1><p>${next_due_at ? "Next review: " + date(next_due_at) : "No more questions for now."}</p><div class="line">${library}${add}<a href="/queue">Archived cards</a></div>`,
    );
  }
  ask(current, session, false, due_today);
}
function ask(card, session, again = false, waitingCards = 0) {
  const total = session?.total || 1,
    done = session?.reviewed || 0;
  const struggling = card.misses >= 2;
  show(`<div class="desk">
 <strong>${esc(card.deck?.title || card.deck || "Study")}</strong>
 <div class="gauge"><small>Card ${done + 1} of ${total}</small>${ticks(done, total)}</div>
 <button id="finish">Finish</button></div>
 <form id="answer" data-card="${again ? "" : card.id}">
 <h1 class="prompt">${esc(card.question)}</h1>
 ${card.exact ? '<p class="caption">Word for word' + (again ? " · practice only" : "") + "</p>" : ai ? "" : '<p>Grading by meaning is unavailable. This card will stay due. <a href="/starter-sets">Choose a word-for-word text</a> to practice exact recall.</p>'}
 <textarea name="answer" class="input" placeholder="${card.exact ? "Type the exact words" : "Answer in your own words"}" aria-label="Your answer" rows="2" enterkeyhint="done" required></textarea>
 <div class="line reply-bar">${!card.exact && ai ? `<span class="attach" title="Audio, image or PDF, up to 650 KB"><label>${icons.clip}<span id="file-name">Attach a file</span><input type="file" name="file" aria-label="Attach an audio, image or PDF answer, up to 650 KB" accept=".mp3,.wav,.jpg,.jpeg,.png,.pdf"></label><button type="button" id="detach" aria-label="Remove file" hidden>✕</button></span>` : ""}<span role="status"></span><button type="submit" class="btn btn-accent end">Check answer</button></div></form>
 ${
   again
     ? ""
     : `<section class="card-options" aria-label="This card">
 ${struggling ? `<p class="struggle">You’ve missed this ${card.misses} times. Seeing how it fits with what you know can help it stick.</p>` : ""}
 ${option("button", `id="connect-card" class="option${struggling ? " option-strong" : ""}" data-key="b"`, "explain", explain, returns)}
 ${option("button", `id="boost" class="option" data-key="p" aria-pressed="${!!card.pinned}"`, "pin", pinLabel(card.pinned), card.pinned ? "Its cards go back to the usual order." : "Its cards come before all the others.")}
 ${option("button", 'id="retire" class="option" data-key="e"', "archive", "Archive this card", "Stops asking it. Bring it back any time.")}</section>
 <nav class="ways" aria-label="Your session">
 ${!card.exact && ai && card.new ? placementLink(card.deck_id) : ""}
 ${option("a", 'class="option" href="/queue"', "sort", "Sort the whole queue", waitingCards > 1 ? `See all ${waitingCards} due cards and choose what matters.` : "See every due and archived card in one list.")}</nav>`
 }`);
  bind("#finish", async () => {
    await v1("study/finish", {});
    finish();
  });
  bind("#retire", () => archive([card.id], study));
  bind("#boost", () => setPin(card.idea_id, !card.pinned, card.idea, study));
  bind("#connect-card", () => openBridge(card, study));
  if (!card.exact && !ai) {
    $("#answer textarea").remove();
    $("#answer .line").remove();
    return;
  }
  const upload = $("#answer input[type=file]");
  if (upload) {
    const detach = $("#detach");
    upload.onchange = () => {
      let [file] = upload.files;
      notice();
      if (file?.size > 650000) {
        notice("Choose a file up to 650 KB.");
        upload.value = "";
        file = null;
      }
      $("#file-name").textContent = file?.name || "Attach a file";
      detach.hidden = !file;
      $("#answer textarea").required = !file;
    };
    detach.onclick = () => {
      upload.value = "";
      upload.onchange();
      upload.focus();
    };
  }
  if (matchMedia("(pointer:fine)").matches)
    $("#answer textarea").focus({ preventScroll: true });
  $("#answer textarea").onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("#answer").requestSubmit($("#answer button"));
    }
  };
  bind("#answer", async (form) => {
    const answer = form.elements.answer.value;
    const selected = upload?.files[0];
    let file;
    if (selected) {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = () => reject(Error("Could not read the file."));
        reader.readAsDataURL(selected);
      });
      file = {
        mime: selected.type === "audio/x-wav" ? "audio/wav" : selected.type,
        data,
      };
    }
    const status = form.querySelector('[role="status"]');
    status.textContent = "Checking your answer…";
    form.setAttribute("aria-busy", "true");
    let result;
    try {
      result = again
        ? await v1("items/" + card.id + "/again", { answer })
        : await v1("reviews", { item_id: card.id, answer, file });
    } catch (error) {
      form.removeAttribute("aria-busy");
      if (again || !(await catchUp())) throw error;
      return;
    }
    const { review, expected, schedule, next, diff } = result;
    const compared =
      diff && review.verdict !== "correct"
        ? diff
            .map((op) => {
              const word = esc(op.word);
              if (op.kind === "same") return word;
              if (op.kind === "missing") return "<ins>" + word + "</ins>";
              return (
                "<del>" +
                word +
                "</del>" +
                (op.fix ? " <ins>" + esc(op.fix) + "</ins>" : "")
              );
            })
            .join(" ")
        : esc(selected ? selected.name + " " + answer : answer);
    show(`<div class="result-heading"><h1>${esc(review.verdict[0].toUpperCase() + review.verdict.slice(1))}</h1>
  <small>${review.practice ? "Practice. Your next review stays the same." : esc(nextReview(schedule?.due))}</small></div>
  <h2>${esc(card.question)}</h2>
  <div class="paper"><div><small>Your answer</small><p class="response">${compared}</p></div>
  <div><small>Correct answer</small><p class="response">${esc(expected)}</p></div>
  <p class="caption">${esc(review.reason)}</p></div>
  ${result.note ? `<aside class="remember"><h3>Remember it</h3><p>${esc(result.note)}</p></aside>` : ""}
  <div class="line">${card.exact ? button("again", "Again") : ""}${(card.exact && review.verdict !== "correct") || result.misses >= 2 ? `<button id="connect-card" class="btn" data-key="b">${explain}</button>` : ""}<button class="end" id="finish">Finish</button>${next ? button("next", "Next card", true) : ""}</div>`);
    practice(card, session.id, {
      guide: ai && !card.exact && !selected && review.verdict !== "correct",
    });
    bind("#connect-card", () => openBridge(card));
    bind("#again", () => ask(card, session, true));
    bind("#finish", async () => {
      await v1("study/finish", {});
      finish();
    });
    bind("#next", study);
    $("#next")?.focus();
  });
}
// The queue can be sorted in another tab or on another device. When the
// waiting card is no longer next, show the one that is; otherwise keep the draft.
async function catchUp() {
  const id = $("#answer")?.dataset.card;
  if (!id) return false;
  const query = new URLSearchParams(location.search);
  const { current } = await v1(
    "due" + (query.has("idea") ? "?idea=" + Number(query.get("idea")) : ""),
  );
  if (String(current?.id) === id || $("#answer")?.dataset.card !== id)
    return false;
  await study();
  notice("Your queue changed, so here is what’s next.");
  return true;
}
// Signing out takes study material off every open tab at once.
const tabs = new BroadcastChannel("scry-session");
tabs.onmessage = () => {
  if (view) location.replace("/signin");
};
// Coming back to a tab: leave it if the session ended elsewhere (a 401 goes to
// sign-in), then make sure the waiting card is still the next one.
for (const event of ["focus", "visibilitychange", "pageshow"])
  addEventListener(event, async () => {
    if (!view || document.hidden) return;
    try {
      await request("settings");
      if (path === "/study") await catchUp();
    } catch {}
  });
async function shelf(firstVisit = false) {
  const { sets } = await v1("starter-sets");
  if (!$(".catalog")) view.replaceChildren($("#cover").content.cloneNode(true));
  const poem = "ozymandias";
  sets.sort((a, b) => Number(b.slug === poem) - Number(a.slug === poem));
  const controls = (s) =>
    s.added
      ? `<a class="tile-tag" href="/study?idea=${s.idea_id}">Study this set</a>`
      : `<button class="tile-add btn" aria-label="Add ${esc(s.title)}" data-set="${esc(s.slug)}">＋ Add</button>`;
  const subject = (name) =>
    `<svg class="icon" aria-hidden="true" width="20" height="20"><use href="/sets.svg#${esc(name)}"></use></svg>`;
  const panel = $(".catalog");
  panel.querySelector(".shelf").outerHTML = `
    <ul class="shelf" aria-label="Starter sets">${sets
      .map(
        (s) => `
      <li class="tile ${s.added ? "is-added" : ""}">
        <h2 class="tile-title">${subject(s.icon)}<span>${esc(s.title)}</span></h2>
        <p class="tile-desc">${esc(s.description)}${firstVisit && s.slug === poem ? "<q>I met a traveller from an antique land</q>" : ""}</p>
        <div class="tile-actions"><span class="meta">${count(s.cards, "card")}</span>${firstVisit && s.slug === poem ? '<button id="begin" class="btn btn-accent">Try the first line</button>' : controls(s)}</div>
      </li>`,
      )
      .join("")}</ul>
    <p id="no-sets" hidden>No matching sets. <button id="clear">Show all sets</button></p>
    <div class="shelf-bar" hidden><span class="meta" role="status"></span><a class="btn btn-accent" href="/study">Start studying</a></div>`;

  window.printPlates?.();
  const bar = $(".shelf-bar"),
    search = $(".shelf-search input");
  function summary() {
    const added = sets.filter((s) => s.added);
    bar.hidden = !added.length;
    bar.querySelector("span").textContent =
      count(added.length, "set") +
      " added · " +
      count(
        added.reduce((n, s) => n + s.cards, 0),
        "card",
      );
  }
  const tiles = [...panel.querySelectorAll(".tile")];
  function filter() {
    const query = search.value.toLowerCase().trim();
    let matches = 0;
    sets.forEach((s, i) => {
      tiles[i].hidden = !(s.title + " " + s.description)
        .toLowerCase()
        .includes(query);
      if (!tiles[i].hidden) matches++;
    });
    $("#found").textContent = count(matches, "starter set");
    $("#no-sets").hidden = !!matches;
  }
  search.disabled = false;
  search.oninput = filter;
  bind("#clear", () => {
    search.value = "";
    filter();
    search.focus();
  });
  summary();
  filter();
  bind("#begin", async () => {
    const { idea_id } = await v1("starter-sets/" + poem, {});
    location.assign("/study?idea=" + idea_id);
  });
  sets.forEach((s, i) =>
    bind('[data-set="' + s.slug + '"]', async (el) => {
      const { idea_id } = await v1("starter-sets/" + s.slug, {});
      Object.assign(s, { added: true, idea_id });
      el.outerHTML = controls(s);
      tiles[i].classList.add("is-added");

      if (ai && s.conceptual)
        tiles[i].insertAdjacentHTML("beforeend", placementLink(idea_id));
      summary();
      tiles[i].querySelector("a").focus({ preventScroll: true });
    }),
  );
}
async function topics() {
  const { ideas: all } = await v1("ideas");
  const parents = new Set(all.map((i) => i.parent_id));
  const ideas = all.filter((i) => !parents.has(i.id));
  const phases = ["Queued", "Learning", "Mastering"];
  let state = "",
    pinned = false;
  show(
    heading(
      "Topics",
      '<a href="/queue">Sort queue</a><a href="/settings#readwise">Import cards</a>' +
        add,
    ) +
      `<div class="moons">${phases.map((p) => `<button data-phase="${p}" aria-pressed="false">${moon(p)}<span>${p} <sup class="phase-count">${ideas.filter((i) => i.state === p).length}</sup></span></button>`).join("")}</div>
 <input type="search" class="input" id="search" placeholder="Search concepts" aria-label="Search concepts">
 <div class="line"><button id="all">All concepts</button><button id="pinned" aria-pressed="false">Pinned</button><a class="end" href="/starter-sets">Starter sets</a></div>
 <p class="caption pin-note">Pinned topics come first in Study.</p>
 <div id="list"></div>`,
  );
  function filter() {
    const matches = ideas.filter(
      (i) =>
        (!pinned || i.pinned) &&
        (!state || i.state === state) &&
        i.title.toLowerCase().includes($("#search").value.toLowerCase()),
    );
    $("#list").innerHTML =
      matches
        .map(
          (i) =>
            `<div class="entry"><a href="/library/ideas/${i.id}"><strong>${esc(i.title)}</strong><small>${esc(i.state)} · ${count(i.items, "card")} · ${i.due} due</small></a><button aria-pressed="${i.pinned}" id="pin${i.id}" aria-label="${i.pinned ? "Unpin" : "Pin"} ${esc(i.title)}" title="${i.pinned ? "Back to the usual order" : "Study this topic first"}">${i.pinned ? "Unpin" : "Pin"}</button><a class="study-link" href="/study?idea=${i.id}">Study</a></div>`,
        )
        .join("") ||
      (ideas.length
        ? "No matching concepts."
        : "Your library is empty. Add cards or choose a starter set.");
    for (const i of matches)
      bind("#pin" + i.id, async () => {
        await v1("ideas/" + i.id, { pinned: !i.pinned }, "PATCH");
        i.pinned = !i.pinned;
        filter();
      });
    $("#pinned").setAttribute("aria-pressed", pinned);
    for (const el of document.querySelectorAll("[data-phase]"))
      el.setAttribute("aria-pressed", state === el.dataset.phase);
  }
  for (const el of document.querySelectorAll("[data-phase]"))
    el.onclick = () => {
      state = state === el.dataset.phase ? "" : el.dataset.phase;
      filter();
    };
  $("#search").oninput = filter;
  $("#pinned").onclick = () => {
    pinned = !pinned;
    filter();
  };
  $("#all").onclick = () => {
    pinned = false;
    state = "";
    $("#search").value = "";
    filter();
  };
  filter();
}
async function queue() {
  const picked = new Set();
  let search = "",
    busy = false;
  const open = new Set();
  async function draw() {
    const data = await v1("queue");
    const held = view.contains(document.activeElement);
    const control = document.activeElement?.dataset.do;
    const focused = document.activeElement?.closest(".queue-row")?.dataset;
    const position = focused
      ? [...document.querySelectorAll(".queue-row")].findIndex(
          (r) => r.dataset.id === focused.id,
        )
      : -1;
    const top = scrollY;
    const due = data.due.cards;
    for (const id of picked)
      if (!due.some((c) => c.id === id)) picked.delete(id);
    const row = (c) => `<li class="queue-row" data-id="${c.id}">
  <input type="checkbox" data-pick="${c.id}" aria-label="Select: ${esc(c.question)}" data-key="x" ${picked.has(c.id) ? "checked" : ""}>
  <div class="queue-text"><a href="/library/items/${c.id}">${esc(c.question)}</a>
   <p>${c.priority ? '<span class="flag-pin">Pinned</span>' : ""}<span>${esc(c.idea)}</span>${c.misses >= 2 ? `<span class="flag-miss">Missed ${c.misses} times</span>` : ""}${c.new ? "<span>New</span>" : ""}</p></div>
  <div class="triage-actions"><button class="chip" data-do="archive" data-key="e">Archive</button><button class="chip" data-do="pin" data-key="p" aria-pressed="${c.pinned}">${c.pinned ? "Unpin topic" : "Study topic first"}</button><button class="chip${c.misses >= 2 ? " chip-strong" : ""}" data-do="bridge" data-key="b">${explain}<small>Card returns tomorrow</small></button></div></li>`;
    const aside = (name, title, group, label, when) =>
      group.total
        ? `<details class="aside-group" data-group="${name}" ${open.has(name) ? "open" : ""}><summary>${title} · ${group.total}</summary><ul>${group.cards
            .map(
              (c) =>
                `<li class="aside-row"><div class="queue-text"><a href="/library/items/${c.id}">${esc(c.question)}</a><p><span>${esc(c.idea)}</span>${when(c)}</p></div><button class="chip" data-back="${c.id}">${label}</button></li>`,
            )
            .join("")}</ul></details>`
        : "";
    show(`<div class="line"><h1>Sort the queue</h1><a class="btn btn-accent end" href="/study">Study</a></div>
 <p class="caption">${count(data.due.total, "card")} due. Put a topic first, or archive cards you no longer want to be asked. Archived cards keep their history, and you can bring them back.</p>
 ${
   data.due.total
     ? `<input type="search" class="input" id="queue-search" placeholder="Filter by topic or question" aria-label="Filter by topic or question" value="${esc(search)}">
 <div class="bulk"><label><input type="checkbox" id="pick-all"> <span id="picked">Select all shown</span></label>
  <div class="triage-actions" id="bulk-actions" hidden><button class="chip" id="archive-picked">Archive selected</button></div></div>
 <ul class="queue-list">${due.map(row).join("")}</ul>
 <p id="no-match" hidden>No due cards match.</p>
 ${data.due.total > due.length ? `<p class="caption">Showing the first ${due.length}. More appear as you sort.</p>` : ""}
 <p class="caption key-hint">J/K move · X select · E archive · P topic first · B explain · Z undo</p>`
     : `<p>Nothing is due. ${data.snoozed.total || data.archived.total ? "Cards you set aside are below." : ""}</p>`
 }
 ${aside("snoozed", "Returning later", data.snoozed, "Bring back", (c) => `<span>returns ${date(c.back)}</span>`)}
 ${aside("archived", "Archived", data.archived, "Return to reviews", () => "")}`);
    scrollTo(0, top);
    for (const d of view.querySelectorAll("details[data-group]"))
      d.ontoggle = () =>
        d.open ? open.add(d.dataset.group) : open.delete(d.dataset.group);
    const rows = [...view.querySelectorAll(".queue-row")];
    const shown = () => rows.filter((r) => !r.hidden);
    function selection() {
      const n = picked.size;
      if (!$("#bulk-actions")) return;
      $("#bulk-actions").hidden = !n;
      $("#picked").textContent = n ? n + " selected" : "Select all shown";
      $("#pick-all").checked =
        !!n && shown().every((r) => picked.has(Number(r.dataset.id)));
    }
    function filter() {
      const q = search.toLowerCase();
      rows.forEach((el, i) => {
        el.hidden = !(due[i].idea + " " + due[i].question)
          .toLowerCase()
          .includes(q);
        // Never act on a selected card that the filter has put out of sight.
        if (el.hidden) {
          picked.delete(due[i].id);
          el.querySelector("[data-pick]").checked = false;
        }
      });
      if ($("#no-match")) $("#no-match").hidden = !!shown().length;
      selection();
    }
    if ($("#queue-search")) {
      $("#queue-search").oninput = (e) => {
        search = e.target.value;
        filter();
      };
      $("#pick-all").onchange = (e) => {
        for (const r of shown()) {
          const box = r.querySelector("[data-pick]");
          box.checked = e.target.checked;
          picked[box.checked ? "add" : "delete"](Number(r.dataset.id));
        }
        selection();
      };
      filter();
    }
    for (const box of view.querySelectorAll("[data-pick]"))
      box.onchange = () => {
        picked[box.checked ? "add" : "delete"](Number(box.dataset.pick));
        selection();
      };
    const act = (el, fn) =>
      el.addEventListener("click", async () => {
        // Disabling the control would drop keyboard focus before the redraw.
        if (busy) return;
        busy = true;
        notice();
        try {
          await fn();
        } catch (error) {
          notice(error.message);
        } finally {
          busy = false;
        }
      });
    rows.forEach((el, i) => {
      const card = due[i];
      for (const b of el.querySelectorAll("[data-do]"))
        act(b, () => {
          const what = b.dataset.do;
          if (what === "bridge") return openBridge(card, draw);
          if (what === "pin")
            return setPin(card.idea_id, !card.pinned, card.idea, draw, card.id);
          return archive([card.id], draw);
        });
    });
    if ($("#archive-picked"))
      act($("#archive-picked"), () => archive([...picked], draw));
    for (const b of view.querySelectorAll("[data-back]"))
      act(b, async () => {
        await v1("triage", {
          restore: [{ id: Number(b.dataset.back), until: 0 }],
        });
        await draw();
      });
    // Keep the keyboard's place: the same control on the card now in that spot.
    const next = [...view.querySelectorAll(".queue-row")];
    const target = next[Math.min(position, next.length - 1)];
    if (position >= 0 && target)
      (
        target.querySelector(`[data-do="${control}"]`) ||
        target.querySelector("a")
      ).focus({ preventScroll: true });
    else if (held)
      (next[0]?.querySelector("a") || view.querySelector("summary, a"))?.focus({
        preventScroll: true,
      });
  }
  await draw();
}
const field = (name, title, value = "", tag = "input") =>
  `<label>${title}${tag === "input" ? `<input class="input" name="${name}" value="${esc(value)}" required>` : `<textarea class="input" name="${name}" required>${esc(value)}</textarea>`}</label>`;
function create(card = {}, notes = "") {
  show(
    heading(card.id ? "Edit card" : "Add cards", library) +
      `
 ${card.id ? "" : `<details class="sheet" ${notes ? "open" : ""}><summary>Draft from a topic or notes</summary>${ai ? `<form id="draft">${field("query", "What would you like to learn?", notes, "textarea")}${button("generate", "Draft cards")}</form><section id="drafts"></section>` : "<p>AI drafting is unavailable right now. Write a card below or choose a starter set.</p>"}</details>`}
 <form id="manual">${field("idea", "Concept", card.idea)}${field("question", "Question", card.question, "textarea")}${field("answer", "Answer", card.answer, "textarea")}
 ${card.id ? "" : `<label class="line"><input type="checkbox" name="exact"> Remember word for word</label>${ai ? "" : '<p class="caption">Only word-for-word checking is available right now.</p>'}`}
 <div class="line">${button("save", "Save card", true)}${card.id ? "" : sets}</div></form>`,
  );
  bind("#manual", async (form) => {
    const data = Object.fromEntries(new FormData(form));
    if (card.id) await v1("items/" + card.id, data, "PATCH");
    else await v1("items", { items: [{ ...data, exact: !!data.exact }] });
    location.assign("/library");
  });
  bind("#draft", async (form) => {
    const generate = $("#generate");
    generate.textContent = "Drafting cards…";
    let items;
    try {
      ({ items } = await request("draft", {
        query: form.elements.query.value,
      }));
    } finally {
      generate.textContent = "Draft cards";
    }
    $("#drafts").innerHTML =
      items
        .map(
          (i) =>
            `<div><strong>${esc(i.question)}</strong><p>${esc(i.answer)}</p></div>`,
        )
        .join("") + button("approve", "Approve all", true);
    bind("#approve", async () => {
      await v1("items", { items });
      location.assign("/library");
    });
  });
}
async function concept(id) {
  const { idea, items } = await v1("ideas/" + id);
  show(
    heading(idea.title, library) +
      `<p>${esc(idea.summary)}</p>
 <div class="line"><a class="btn btn-accent" href="/study?idea=${id}">Study</a>${button("new", "Add card")}</div>
 ${ai && items.some((c) => !c.exact && c.schedule.new) ? `<div class="ways">${placementLink(id)}</div>` : ""}
 <div>${items.map((i) => `<div class="entry"><a href="/library/items/${i.id}"><strong>${esc(i.question)}</strong><small>${esc(i.schedule.due)}</small></a>→</div>`).join("")}</div>
 <button id="remove">Remove from library</button>`,
  );
  bind("#new", () => create({ idea: idea.title }));
  remove("ideas/" + id);
}
function remove(route) {
  bind("#remove", async () => {
    await v1(route, undefined, "DELETE");
    location.assign("/removed");
  });
}
async function item(id) {
  const { item: card, history, resources } = await v1("items/" + id);
  const redraw = () => item(id);
  renderItem(card, history, resources);
  bind("#retire", () => archive([id], redraw));
  bind("#back", async () => {
    await v1("triage", { restore: [{ id, until: 0 }] });
    await redraw();
  });
  bind("#connect-card", () => openBridge(card, redraw));
}
function renderItem(item, history, resources) {
  show(
    heading(item.idea, library) +
      `${passage(item)}${!item.readwise && /^https:\/\/x\.com\/\w+\/status\/\d+$/.test(item.source) ? `<a href="${esc(item.source)}" rel="noopener noreferrer" target="_blank">Open post on X ↗</a>` : ""}<h2>${esc(item.question)}</h2><p class="response">${esc(item.answer)}</p>
 ${resources
   .filter((r) => r.kind === "explainer" && r.body)
   .map(
     (r) =>
       `<aside class="remember"><h3>${esc(r.title)}</h3><p>${esc(r.body)}</p></aside>`,
   )
   .join("")}
 ${item.archived ? "<p><strong>Archived.</strong> It stays out of reviews until you bring it back.</p>" : item.snoozed ? `<p><strong>Returning later</strong> · ${esc(item.schedule.due)}</p>` : ""}
 <div class="card-options item-options">${option("button", 'id="connect-card" class="option" data-key="b"', "explain", explain, !item.archived && !item.snoozed && item.schedule.due === "due today" ? returns : "Shows how this answer links to the rest of your library.")}${item.archived || item.snoozed ? option("button", 'id="back" class="option"', "pin", "Return to reviews", "Scry starts asking this card again.") : option("button", 'id="retire" class="option" data-key="e"', "archive", "Archive this card", "Stops asking it. Bring it back any time.")}</div>
 <div class="line">${button("edit", "Edit card")}<button id="remove">Remove card</button></div>
 <section class="sheet"><h2>Review history</h2>${item.readwise ? `<p>Next review: ${esc(item.schedule.due)} · ${esc(date(item.schedule.due_at))}</p>` : ""}${history.map((r) => `<div><small>${date(r.at)} · ${esc(r.verdict)}</small><p>${esc(r.answer)}</p><p class="caption">${esc(r.reason)}</p></div>`).join("") || "No reviews yet."}</section>`,
  );
  const id = item.id;
  bind("#from-reader", () => {
    const { title, author, summary, note, url } = item.readwise;
    create(
      { idea: item.idea },
      [title, author, url, summary, note].filter(Boolean).join("\n\n"),
    );
    $("#draft textarea").focus();
  });
  bind("#edit", () => create(item));
  remove("items/" + id);
}
async function removed() {
  const { removed } = await v1("removed");
  show(
    heading("Recently removed", library) +
      "<p>Restore cards and concepts within 30 days.</p>" +
      removed
        .map(
          (r, i) =>
            `<div class="entry"><strong>${esc(r.title)}</strong>${button("r" + i, "Restore")}</div>`,
        )
        .join(""),
  );
  removed.forEach((r, i) =>
    bind("#r" + i, async () => {
      await v1(
        (r.kind === "card" ? "items/" : "ideas/") + r.id + "/restore",
        {},
      );
      await topics();
      window.history.replaceState({}, "", "/library");
    }),
  );
}
function passage(card) {
  const h = card.readwise;
  if (!h) return "";
  const article = h.kind === "article";
  return `<section class="paper passage">
    <div class="line"><h2>${article ? "Reader article" : "Readwise highlight"}</h2><a class="end" href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">Open source ↗</a></div>
    ${article ? (h.summary ? `<p>${esc(h.summary)}</p>` : "") : `<blockquote>${esc(h.text)}</blockquote>`}
    <p class="caption">${esc(h.title)}${h.author ? " · " + esc(h.author) : ""}${article ? "" : ` · Highlight #${esc(h.external_id)}`}</p>
    ${h.note ? `<p class="annotation"><strong>Your note</strong>${esc(h.note)}</p>` : ""}
  </section>
  <div class="line"><a class="btn btn-accent" href="/study?idea=${card.idea_id}">Study topic</a>${article && ai ? button("from-reader", "Draft from article") : ""}<a href="/settings#readwise">Import settings</a></div>
  <p class="caption">Word-for-word card</p>`;
}

// One optional connection: closed until it's wanted, its state in view.
const integration = (id, title, note, body, state = "") =>
  `<details class="integration" id="${id}"><summary><span><strong>${title}</strong><small>${note}</small></span><em>${state}</em></summary><div class="integration-body">${body}</div></details>`;
const bookmark = integration(
  "x-post",
  "X bookmarks",
  "Turn a saved post into a card.",
  `<p>Copy a short passage from a post you bookmarked. Scry asks you for the missing words. It never signs in to X or reads your bookmarks.</p>
  <form id="bookmark">
    <label>Post text<textarea class="input" required maxlength="600" name="excerpt" placeholder="Paste the part you want to remember"></textarea></label>
    <label>Post link (optional)<input class="input" type="url" name="link" placeholder="https://x.com/…/status/…"></label>
    <div id="preview-card" hidden><small>Your question</small><p></p><small>Answer</small><p></p></div>
    <div class="line"><button class="btn btn-accent">Add to Study</button></div>
    <div role="status"></div>
  </form>
  <p class="caption">Already saved the post in Readwise Reader? Include saved articles when syncing instead.</p>`,
);

// Only keep the public permalink, never tracking or share parameters.
// The card goes through the same authenticated write as a hand-written card.
function bindBookmark() {
  const form = $("#bookmark"),
    preview = $("#preview-card"),
    status = form.querySelector("[role=status]");
  function draft() {
    const words = form.elements.excerpt.value.trim().split(/\s+/);
    const n = Math.max(1, Math.floor(words.length / 3));
    const question =
      "Complete the post: “" + words.slice(0, -n).join(" ") + " …”";
    const answer = words.slice(-n).join(" ");
    preview.hidden = words.length < 2;
    const lines = preview.querySelectorAll("p");
    lines[0].textContent = question;
    lines[1].textContent = answer;
    return { question, answer };
  }
  form.oninput = () => {
    status.replaceChildren();
    draft();
  };
  bind("#bookmark", async () => {
    const card = draft();
    if (preview.hidden) {
      status.textContent = "Paste at least two words from the post.";
      return;
    }
    const link = form.elements.link.value.trim();
    const post =
      /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/([a-z0-9_]{1,15})\/status\/(\d{1,20})\/?(?:[?#].*)?$/i.exec(
        link,
      );
    if (link && !post) {
      status.textContent =
        "Use the link to an individual X post or leave the link blank.";
      return;
    }
    const source = post
      ? "https://x.com/" + post[1] + "/status/" + post[2]
      : "X bookmarks";
    status.textContent = "Saving…";
    try {
      const { ids } = await v1("items", {
        items: [{ ...card, source, idea: "X bookmarks", exact: true }],
      });
      form.reset();
      preview.hidden = true;
      status.innerHTML = `Added to your study queue. <a href="/library/items/${ids[0]}">View card</a> · <a href="/study">Study</a>`;
    } catch (error) {
      status.textContent = error.message;
    }
  });
}

function readwise(state, message = "", replacing = false) {
  const panel = $("#readwise .integration-body");
  const { connected, preview, synced_at, needs_token, reader } = state;
  const entry = (!connected && !needs_token) || replacing;
  const last = synced_at
    ? "Last synced " +
      esc(
        new Date(synced_at).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      ) +
      "."
    : "";
  panel.innerHTML = `
    ${
      entry
        ? `
    <p>Turn highlights and saved Reader articles into word-for-word cards for daily study. Sync when you’re ready. Your notes stay with each card.</p>
    ${last ? `<p class="caption">${last}</p>` : ""}
    <form method="post" id="connect">
      <label>${replacing ? "New Readwise" : "Readwise"} access token
        <input required class="input" type="password" maxlength="512" name="token" autocomplete="off" spellcheck="false" autocapitalize="off">
      </label>
      <p class="caption">${preview ? "Use a made-up token starting with <strong>demo-</strong>. Never enter a real token here." : '<a href="https://readwise.io/access_token" target="_blank" rel="noopener noreferrer">Get your token from Readwise ↗</a> · Scry encrypts it for your account.'}</p>
      <div class="line">${button("save-token", replacing ? "Save new token" : "Connect Readwise", true)}
        ${replacing ? '<button type="button" id="cancel">Cancel</button>' : ""}</div>
    </form>`
        : `
    ${
      needs_token
        ? ""
        : `<div><p>Highlights sync every time.</p>
    <label class="line"><input type="checkbox" id="reader" ${reader ? "checked" : ""}> Include saved Reader articles</label>
    <p class="caption">Includes X posts saved in Reader’s New, Later or Archive. Unsaved feed posts stay out.</p></div>`
    }
    ${last ? `<p class="caption sync-date">${last}</p>` : ""}
    ${needs_token ? "<p>Readwise access ended. Replace your token to sync again.</p>" : last ? "" : "<p>Syncing keeps your review history and won’t duplicate cards.</p>"}
    <div class="line connection-actions">${needs_token ? "" : button("sync", "Sync now", true)}${needs_token ? button("replace", "Replace token", true) : '<button id="replace">Replace token</button>'}<button id="disconnect">Disconnect</button></div>`
    }
    <div id="import-result" role="status">${message}</div>
    ${preview ? `<details><summary>About this sample library</summary><p class="caption">Sync again to see an edited article, a new note and another highlight. To try an interruption, replace the token with <strong>demo-</strong> followed by one of these endings, include Reader articles and sync:</p><ul><li><strong>reader-limit</strong> — Reader rate limit on page two</li><li><strong>reader-stop</strong> — Reader interruption on page two</li><li><strong>revoked</strong> — access revoked</li></ul><p class="caption">Use a different made-up token to resume.</p></details>` : ""}`;
  $("#readwise summary em").textContent = needs_token
    ? "Reconnect needed"
    : connected
      ? "Connected"
      : "Not connected";
  const run = async (label, action) => {
    const result = $("#import-result");
    const buttons = panel.querySelectorAll("button, input");
    buttons.forEach((b) => (b.disabled = true));
    result.textContent = label;
    try {
      await action();
    } catch (e) {
      result.textContent = e.message;
      result.setAttribute("role", "alert");
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  bind("#connect", (form) => {
    const token = form.elements.token.value;
    form.reset();
    return run("Checking token…", async () => {
      await request("readwise", { token });
      readwise(
        { preview, connected: true, synced_at, reader },
        replacing ? "Token replaced." : "",
      );
      $("#sync").focus();
    });
  });
  bind("#replace", () => {
    readwise(state, "", true);
    $("#connect input").focus();
  });
  bind("#cancel", () => readwise(state));
  bind("#disconnect", () =>
    run("Disconnecting…", async () => {
      await request("readwise", undefined, "DELETE");
      readwise(
        { preview, connected: false },
        "Disconnected. Your cards and review history are still in Scry.",
      );
    }),
  );
  bind("#sync", () =>
    run("Syncing Readwise…", async () => {
      const reader = $("#reader").checked;
      let sync;
      try {
        sync = await request("readwise/sync", { reader });
      } catch (e) {
        const current = await request("readwise");
        if (current.needs_token) {
          readwise({ ...current, reader });
          $("#replace").focus();
          return;
        }
        throw e;
      }
      const highlights = sync.added + sync.updated - sync.articles;
      const changes = [
        sync.articles &&
          `${sync.articles} article${sync.articles === 1 ? "" : "s"}`,
        highlights && `${highlights} highlight${highlights === 1 ? "" : "s"}`,
      ]
        .filter(Boolean)
        .join(" and ");
      const result =
        sync.added || sync.updated
          ? `${sync.added} added · ${sync.updated} updated`
          : "Up to date. No new or changed cards.";
      readwise(
        { ...state, reader, synced_at: sync.synced_at },
        `<strong>${result}</strong><div class="line">${changes ? `<span>${changes}</span>` : ""}${sync.article_id ? `<a href="/library/items/${sync.article_id}">View article</a>` : sync.item_id ? `<a href="/library/items/${sync.item_id}">View ${sync.updated ? "updated " : ""}highlight</a>` : ""}<a href="/library">Browse topics</a><a href="/study">Study</a></div>`,
      );
    }),
  );
}

// The device knows its own time zone. A new library takes it on the first
// visit, before the first day is planned; Settings can change it any time.
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
async function settle() {
  if (!("newcomer" in document.body.dataset) || !deviceZone()) return;
  await request("settings", { tz: deviceZone() }, "PATCH").catch(() => {});
}
const zoneName = (zone) =>
  zone
    .replace(/^Etc\//, "")
    .split("/")
    .slice(-1)[0]
    .replaceAll("_", " ");
function zoneOptions(current) {
  const groups = new Map();
  const zones = new Set([
    ...(Intl.supportedValuesOf?.("timeZone") ?? []),
    deviceZone(),
    current,
    "Etc/UTC",
  ]);
  for (const zone of [...zones].filter((z) => z && z !== "UTC").sort()) {
    const [region, ...rest] = zone.split("/");
    const group = rest.length && region !== "Etc" ? region : "Universal";
    // "Indiana/Knox" and "Knox" are different places; keep the state.
    const name =
      group === "Universal"
        ? zoneName(zone)
        : rest.reverse().join(", ").replaceAll("_", " ");
    groups.set(group, [
      ...(groups.get(group) ?? []),
      `<option value="${esc(zone)}"${zone === current ? " selected" : ""}>${esc(name)}</option>`,
    ]);
  }
  return [...groups]
    .map(
      ([group, options]) =>
        `<optgroup label="${esc(group)}">${options.join("")}</optgroup>`,
    )
    .join("");
}
const setting = (title, note, body) =>
  `<section class="pref"><div><h2>${title}</h2><p class="caption">${note}</p></div><div class="pref-body">${body}</div></section>`;

async function settings() {
  const [account, { keys }, passes, backup, connection] = await Promise.all([
    request("settings"),
    request("keys"),
    request("auth/passkey/list-user-passkeys"),
    request("backup/status"),
    request("readwise"),
  ]);
  // Re-reading the page keeps open what was open.
  const open = [...view.querySelectorAll(".integration[open]")].map(
    (d) => d.id,
  );
  const zone = account.tz === "UTC" ? "Etc/UTC" : account.tz;
  show(
    `<div class="prefs">
 <h1>Settings</h1>
 ${setting(
   "Your study day",
   "Scry plans each day’s cards around midnight where you are.",
   `<label for="tz">Time zone</label>
 <select class="input" id="tz">${zoneOptions(zone)}</select>
 <p class="caption" id="zone-note" role="status"></p>`,
 )}
 ${setting(
   "Appearance",
   "System follows your device as it changes.",
   `<div class="segment" role="group" aria-label="Appearance">${["system", "light", "dark"].map((t) => `<button type="button" data-appearance="${t}">${themeLabels[t]}</button>`).join("")}</div>`,
 )}
 ${setting(
   "Account",
   "How you sign in, and your plan.",
   `<p>${account.email.endsWith("@legacy.invalid") ? "This is an imported test library. To return, choose the same imported library when you sign in from this browser." : account.email.endsWith(".invalid") ? "This is a test library. Save a passkey before you sign out to keep access." : esc(account.email)}</p>
 <div class="line">${button("register", "Save a passkey")}<span class="caption">${passes.length ? count(passes.length, "passkey") + " saved" : "Sign in with your face, fingerprint or PIN"}</span></div>
 <div class="line quiet"><a href="/billing">Plan and billing</a><button id="out">Sign out</button></div>`,
 )}
 ${setting(
   "Your library",
   "Your cards and review history belong to you.",
   `<div class="line"><a class="btn" href="/api/v1/export" download="scry.json">Export library</a>${button("backup", backup.saved ? "Replace backup" : "Save private backup")}</div>
 <p class="caption">${backup.saved ? "Backup saved " + date(backup.saved) + ". It stays as it was, whatever you change later." : "A private backup is a separate copy kept in Scry."}</p>
 ${backup.saved ? '<div class="line quiet"><a href="/api/backup">Download backup</a><button id="discard">Delete backup</button></div>' : ""}
 <div class="line quiet"><a href="/progress">Progress</a><a href="/removed">Recently removed</a></div>`,
 )}
 <section class="integrations" id="integrations" aria-labelledby="integrations-title">
 <h2 id="integrations-title">Optional integrations</h2>
 <p class="caption">Scry works on its own. Connect one of these only if you already use it.</p>
 ${integration("readwise", "Readwise", "Bring in highlights and saved articles.", "")}
 ${bookmark}
 ${integration(
   "api-keys",
   "API keys",
   "Let another tool work with your library.",
   `<p>Each key reaches only your library. <a href="/agents.md">Read the guide</a></p>
 ${keys.map((k) => `<div class="line key"><span><strong>${esc(k.name)}</strong><small>${k.can_add ? "Can read and change" : "Can read"}</small></span>${button("key" + k.id, "Revoke")}</div>`).join("")}
 <form id="newkey">${field("name", "Tool name")}<label class="line"><input type="checkbox" name="write"> Allow changes</label>
 <div class="line">${button("issue", "Create key")}</div></form>`,
   keys.length ? count(keys.length, "key") : "None yet",
 )}
 </section></div>`,
  );
  readwise(connection);
  bindBookmark();
  for (const id of open) $("#" + id).open = true;
  const reveal = (id) => {
    const target =
      ["readwise", "x-post", "api-keys"].includes(id) && $("#" + id);
    if (!target) return;
    target.open = true;
    target.scrollIntoView();
  };
  if (!open.length) reveal(location.hash.slice(1));

  const note = $("#zone-note"),
    select = $("#tz");
  function describe(saved = "") {
    const device = deviceZone(),
      match =
        select.value === device ||
        (device === "UTC" && select.value === "Etc/UTC");
    note.innerHTML =
      saved +
      (match
        ? `Matches this device (${esc(device)}).`
        : `This device is set to ${esc(zoneName(device))}. <button id="use-device">Use it</button>`);
    bind("#use-device", async () => {
      select.value = device === "UTC" ? "Etc/UTC" : device;
      await saveZone();
      select.focus();
    });
  }
  async function saveZone() {
    note.textContent = "Saving…";
    try {
      await request("settings", { tz: select.value }, "PATCH");
      describe("Saved. ");
    } catch (error) {
      note.textContent = error.message;
    }
  }
  describe();
  select.onchange = saveZone;
  markAppearance();
  for (const choice of view.querySelectorAll("[data-appearance]"))
    choice.onclick = async () => {
      appearance(choice.dataset.appearance);
      try {
        await request(
          "settings",
          { theme: choice.dataset.appearance },
          "PATCH",
        );
      } catch (error) {
        notice(error.message);
      }
    };
  bind("#backup", async () => {
    await request("backup", {});
    await settings();
  });
  bind("#discard", async () => {
    await request("backup", undefined, "DELETE");
    await settings();
  });
  bind("#register", async () => {
    await register();
    await settings();
  });
  bind("#out", signOut);
  keys.forEach((k) =>
    bind("#key" + k.id, async () => {
      await request("keys/" + k.id, undefined, "DELETE");
      await settings();
    }),
  );
  bind("#newkey", async (f) => {
    const { key } = await request("keys", {
      name: f.elements.name.value,
      can_add: f.elements.write.checked,
    });
    f.innerHTML =
      "<p>Copy this key now. You won’t see it again.</p><pre>" +
      esc(key) +
      '</pre><a href="/settings">Done</a>';
  });
}
function planDate(plan) {
  const end = date(plan.period_end);
  if (plan.status === "ended") return "Plan ended " + end;
  if (plan.cancels || plan.cancel_at_period_end) return "Access ends " + end;
  if (plan.status === "past_due") return "Payment overdue";
  if (plan.status === "trialing") return "Trial ends " + end;
  return "Current period ends " + end;
}
const money = (cents) => "$" + (cents / 100).toFixed(cents % 100 ? 2 : 0);
const go = async (route) => {
  const { url } = await request(route, {});
  location.assign(url);
};
async function billing(
  wait = new URLSearchParams(location.search).get("checkout"),
) {
  const plan = await request("billing");
  const title = {
    trialing: "Free trial",
    active: "Monthly plan",
    ended: "Plan ended",
    past_due: "Payment needed",
  }[plan.status];
  const confirming = wait === "done" && plan.status !== "active";
  const price = `${money(plan.price_cents)} a month, including AI checks and card drafting`;
  const test = ["test", "fixture"].includes(plan.mode)
    ? '<p class="caption">Test copy: payments go through Scry’s payment simulator, not Stripe. No card is charged.</p>'
    : "";
  const action = plan.checkout
    ? `<div>${button("checkout", plan.status === "ended" ? "Subscribe again" : "Subscribe", true)}</div><p class="caption">Payment is handled securely by Stripe. Cancel any time.</p>`
    : plan.portal
      ? `<div>${button("portal", "Manage plan", true)}</div><p class="caption">Update your card, cancel or resume on Stripe.</p>`
      : '<p class="caption">Plan changes are unavailable right now. You won’t be charged.</p>';
  show(
    heading("Billing", '<a href="/settings">Settings</a>') +
      `<section class="paper"><h2>${esc(title)}</h2><p>${planDate(plan)}</p>
 ${confirming ? "<p>Payment received. Confirming your plan…</p>" : wait === "done" ? "<p>Thanks. Your monthly plan is active.</p>" : ""}
 ${plan.card_error ? `<p role="alert">${esc(plan.card_error)}</p>` : ""}
 <p>${esc(price)}</p>${action}${test}</section>
 <div class="line"><a href="/study">Return to Study</a><a href="/terms">Plan terms</a></div>`,
  );
  if (confirming) return setTimeout(() => billing(wait), 2000);
  if (wait) history.replaceState(null, "", "/billing");
  bind("#checkout", () => go("billing/checkout"));
  bind("#portal", () => go("billing/portal"));
}
// Preview only: stand-ins for Stripe's hosted pages. Each choice is sent as
// signed Stripe events, delivered twice, through the real webhook handler.
const said = {
  "checkout.session.completed": "Checkout completed",
  "customer.subscription.created": "Subscription started",
  "customer.subscription.updated": "Subscription changed",
  "customer.subscription.deleted": "Subscription ended",
  "customer.updated": "Card replaced",
  "invoice.paid": "Monthly payment received",
  "invoice.payment_failed": "Monthly payment failed",
};
function delivered(title, receipts, back) {
  show(
    heading(title) +
      `<section class="paper"><h2>Signed updates Scry received</h2><ol class="flow">${receipts
        .map(
          (r) =>
            `<li><strong>${esc(said[r.type] || r.type)}</strong>: ${r.result === "duplicate" ? "already recorded" : r.result === "ignored" ? "acknowledged, no plan change needed" : "recorded"}. Repeat delivery: ${r.retry === "duplicate" ? "ignored, nothing changed twice" : esc(r.retry)}.</li>`,
        )
        .join("")}</ol>
 <p class="caption">Stripe may send the same update more than once. The simulator sends each one twice to show Scry applies it only once.</p>
 <div><a class="btn btn-accent" href="${back}">Return to Scry</a></div></section>`,
  );
}
function testCheckout() {
  show(
    heading(
      "Simulated checkout",
      '<a href="/billing?checkout=cancelled">Cancel</a>',
    ) +
      `<section class="paper"><h2>Scry monthly plan</h2><p>$5 a month · renews monthly until you cancel</p>
 <p class="caption">Payment simulator: this test copy isn’t connected to Stripe. It sends Scry the same signed updates Stripe would. No card is charged.</p>
 <div class="line">${button("pay", "Pay with test card", true)}${button("decline", "Try a declined card")}</div></section>${signing}`,
  );
  bind("#pay", async () => {
    const { receipts } = await request("preview/stripe/checkout", {
      card: "pay",
    });
    delivered("Payment confirmed", receipts, "/billing?checkout=done");
  });
  bind("#decline", () =>
    request("preview/stripe/checkout", { card: "decline" }),
  );
}
const signing =
  '<p class="caption">Want to check the Stripe signature yourself? <a href="/preview/stripe/webhook">Send your own signed test event</a>.</p>';
async function testWebhook() {
  const hook = await request("preview/stripe/webhook");
  const body = hook.example && JSON.stringify(hook.example);
  show(
    heading(
      "Send a signed test event",
      '<a href="/billing">Return to Scry</a>',
    ) +
      `<section class="paper"><h2>How Scry checks Stripe updates</h2>
 <p>Scry accepts a plan change only when it is signed with the webhook secret. This test copy’s secret is shown below so you can sign an event yourself. A changed body, a wrong secret or a timestamp more than five minutes old is refused. Sending the same event twice changes nothing the second time.</p>
 <p><strong>Endpoint</strong><br><code>${esc(hook.endpoint)}</code></p>
 <p><strong>Test signing secret</strong><br><code>${esc(hook.secret)}</code></p>
 ${
   body
     ? `<p><strong>Example: toggle “cancel at period end” on your subscription</strong></p>
 <pre class="response">SECRET='${esc(hook.secret)}'
BODY='${esc(body)}'
T=$(date +%s)
SIG=$(printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')
curl -X POST '${esc(hook.endpoint)}' -H "Stripe-Signature: t=$T,v1=$SIG" --data-raw "$BODY"</pre>
 <p class="caption">Run it twice: the first reply says “processed”, the second “duplicate”. Then reload Billing to see the change.</p>`
     : "<p>Subscribe first to get a subscription you can change.</p>"
 }</section>`,
  );
}
async function testPortal() {
  const plan = await request("preview/stripe/portal");
  const ended = plan.status === "ended";
  show(
    heading(
      "Simulated billing portal",
      '<a href="/billing">Return to Scry</a>',
    ) +
      `<section class="paper"><h2>Scry monthly plan</h2>
 <p>${ended ? "This plan has ended." : (plan.cancels ? "Cancels on " : "Renews on ") + date(plan.period_end)}${plan.status === "past_due" ? " · last payment failed" : ""}</p>
 <p class="caption">Payment simulator: this test copy isn’t connected to Stripe. It sends Scry the same signed updates Stripe would. No card is charged.</p>
 ${ended ? "" : plan.status === "past_due" ? `<h3>Payment method</h3><p>Test card ending 0341 was declined.</p><div>${button("card", "Replace card and pay now", true)}</div>` : `<h3>Payment method</h3><p>Test card ending 4242</p><div>${button("card", "Replace card")}</div>`}
 ${ended ? "" : `<div class="line">${plan.cancels ? button("resume", "Keep my plan", plan.status !== "past_due") : button("cancel", "Cancel plan", plan.status !== "past_due")}${button("end", "End plan now")}</div>`}</section>
 ${signing}
 ${ended ? "" : `<section class="paper"><h2>Try a future month</h2><p>See what happens at the next renewal.</p><div class="line">${button("renew", "Renew now")}${button("fail", "Fail the next payment")}</div></section>`}`,
  );
  for (const action of ["cancel", "resume", "end", "renew", "fail", "card"])
    bind("#" + action, async () => {
      const { receipts } = await request("preview/stripe/portal", { action });
      delivered("Plan updated", receipts, "/billing");
    });
}
async function progress() {
  const { library: l, reviews, plan } = await v1("stats");
  show(
    heading("Progress", library) +
      `<section class="paper"><h2>${l.due_today} due today</h2><p>${count(l.items, "card")} · ${count(reviews.all.total, "review")}</p><div>${start}</div></section>
 <div class="line"><a href="/billing">Billing</a><span class="caption">${planDate(plan)}</span></div>`,
  );
}
async function openPage() {
  const id = Number(path.split("/").at(-1));
  if (path === "/study") return study();
  if (path === "/create") return create();
  if (path === "/settings") return settings();
  if (path === "/billing") return billing();
  if (path === "/preview/stripe/checkout") return testCheckout();
  if (path === "/preview/stripe/portal") return testPortal();
  if (path === "/preview/stripe/webhook") return testWebhook();
  if (path === "/progress") return progress();
  if (path === "/queue") return queue();
  if (path === "/removed") return removed();
  if (path === "/starter-sets") return shelf();
  if (path.startsWith("/library/ideas/")) return concept(id);
  if (path.startsWith("/library/items/")) return item(id);
  if (path === "/library" || path === "/topics") return topics();
  show("<h1>Page not found.</h1>" + library);
}
bind("#leave", signOut);
async function signOut() {
  await request("auth/sign-out", {});
  tabs.postMessage("signed-out");
  location.assign("/");
}
if (view)
  settle()
    .then(openPage)
    .catch((e) => {
      if (e.message.includes("active plan"))
        return show(
          '<h1>Your plan has ended.</h1><p>Your cards and progress are still here. Choose a plan to study again.</p><a class="btn btn-accent" href="/billing">View billing</a>',
        );
      show("<h1>Could not open this page.</h1>" + library);
      notice(e.message);
    });
