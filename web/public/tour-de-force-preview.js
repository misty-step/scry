"use strict";

const get = id => document.getElementById(id);
const cards = [
  ["What are the primary duties of the High Priestess?", "She interprets divine will, maintains sacred records, and oversees the temple’s rituals.", "42"],
  ["Why do bells ring during evening rites?", "They mark the transition from ordinary time to ritual time.", "44"],
  ["How does the Oracle differ from the High Priestess?", "The Oracle delivers counsel, while the High Priestess directs religious observance.", "47"],
];
const bridgeCards = new Map([
  [0, ["How do records and rites support each other?", "The records preserve ritual precedent, and the rites put it into practice.", "42"]],
  [1, ["What do bells and processions have in common?", "Both mark a passage from ordinary life into a sacred observance.", "44"]],
  [2, ["How does counsel become a temple practice?", "The Oracle offers counsel, and the High Priestess interprets it for the rites.", "47"]],
]);

let current = 0;
let revealed = false;
let landing = false;
let showHints = true;
const ratings = [...document.querySelectorAll("[data-rating]")];

function renderFace() {
  get("card").setAttribute("aria-expanded", String(revealed));
  get("answer").hidden = !revealed;
  get("flip-hint").replaceChildren();
  if (showHints) {
    const key = document.createElement("kbd");
    key.textContent = "Space";
    get("flip-hint").append(key, " ");
  }
  get("flip-hint").append(revealed ? "Hide answer" : "Reveal answer");
  ratings.forEach(button => { button.disabled = !revealed; });
}

function loadCard(index, message) {
  current = index;
  revealed = false;
  const [question, answer, page] = cards[index];
  get("counter").textContent = [index + 1, cards.length].map(value => String(value).padStart(2, "0")).join(" / ");
  get("question").textContent = question;
  get("answer").textContent = answer;
  get("source-reference").textContent = `Page ${page} · Excerpt 2`;
  get("status").textContent = message;
  get("related").replaceChildren();
  cards.slice(0, 3).map((card, i) => [card, i]).filter(([, i]) => i !== index).slice(0, 2).forEach(([card, i]) => {
    const button = document.createElement("button");
    button.className = "related-card";
    button.type = "button";
    const glyph = document.createElement("span");
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = "↳";
    button.append(glyph, card[0]);
    button.addEventListener("click", () => {
      loadCard(i, "Related card opened");
      get("card").focus();
    });
    get("related").append(button);
  });
  renderFace();
}

function flip() {
  revealed = !revealed;
  renderFace();
}

function rate(button) {
  if (!revealed) return;
  const [label, interval] = [...button.children].map(node => node.textContent);
  loadCard((current + 1) % cards.length, `${label} · Due in ${interval}`);
  get("card").focus();
}

function setRail(open) {
  get("rail-content").hidden = !open;
  get("workspace").classList.toggle("rail-collapsed", !open);
  const control = get("rail-toggle");
  const label = open ? "Collapse bridges" : "Expand bridges";
  control.setAttribute("aria-expanded", String(open));
  control.setAttribute("aria-label", label);
  control.title = label;
  control.firstElementChild.textContent = open ? "−" : "+";
}

function setView(showLanding) {
  landing = showLanding;
  get("workspace").hidden = landing;
  get("landing").hidden = !landing;
  get("study-link").toggleAttribute("aria-current", !landing);
  if (!landing) get("study-link").setAttribute("aria-current", "page");
  get("view-switch").firstChild.textContent = landing ? "Start reviewing " : "View landing ";
  get("lede").textContent = landing
    ? "Remember what you learn with flashcards that come back just before you forget."
    : "Bring the ideas you care about back to mind, right when you need them.";
}

function openStudy(focus) {
  setView(false);
  window.scrollTo(0, 0);
  get(focus).focus({preventScroll: true});
  if (get(focus).getBoundingClientRect().bottom > innerHeight) get(focus).scrollIntoView({block: "nearest"});
}

function setSettings(open) {
  get("preferences").hidden = !open;
  get("settings").setAttribute("aria-expanded", String(open));
}

get("card").addEventListener("click", flip);
ratings.forEach(button => button.addEventListener("click", () => rate(button)));
get("rail-toggle").addEventListener("click", () => setRail(get("rail-content").hidden));
get("view-switch").addEventListener("click", () => setView(!landing));
get("study-link").addEventListener("click", event => {
  event.preventDefault();
  openStudy("card");
});
get("footer-study").addEventListener("click", () => openStudy("card"));
get("open-bridges").addEventListener("click", () => {
  setRail(true);
  openStudy("rail-toggle");
});

get("bridge").addEventListener("click", () => {
  const idea = bridgeCards.get(current) ?? bridgeCards.get(0);
  const existing = cards.indexOf(idea);
  if (existing < 0) cards.push(idea);
  loadCard(existing < 0 ? cards.length - 1 : existing, existing < 0 ? "Bridge card created" : "Bridge card opened");
  get("card").focus();
});

get("settings").addEventListener("click", () => setSettings(get("preferences").hidden));
get("hints").addEventListener("change", event => {
  showHints = event.target.checked;
  get("key-guide").hidden = !showHints;
  renderFace();
});
document.addEventListener("click", event => {
  if (!event.target.closest(".utilities")) setSettings(false);
});

get("theme").addEventListener("click", () => {
  const dark = document.documentElement.dataset.theme !== "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  get("theme").setAttribute("aria-pressed", String(dark));
  document.querySelector('meta[name="theme-color"]').content = dark ? "#171b19" : "#f6f4ee";
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !get("preferences").hidden) {
    setSettings(false);
    get("settings").focus();
    return;
  }
  if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest("input, textarea, select, [contenteditable]") || !get("preferences").hidden) return;
  if (event.code === "Space" && !landing && !event.target.closest("button, a, summary")) {
    event.preventDefault();
    flip();
    get("card").focus();
  } else if (/^[1-4]$/.test(event.key) && !landing && revealed) {
    rate(ratings[Number(event.key) - 1]);
  } else if (event.key.toLowerCase() === "s") {
    openStudy("card");
  } else if (["l", "b"].includes(event.key.toLowerCase())) {
    const section = get(event.key.toLowerCase() === "l" ? "library" : "bridges");
    section.focus();
  }
});

loadCard(0, "Ready to review");
