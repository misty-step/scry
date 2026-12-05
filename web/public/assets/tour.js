"use strict";

const cards = [
  {
    question: "What are the primary duties of the High Priestess?",
    answer: "She interprets divine will, maintains sacred records, and oversees ritual observances across the temple.",
    source: "“She keeps the rites, the records, and the reading of signs.”",
    reference: "The Liturgies of Vel-Mhor · p. 42",
    intervals: ["10m", "2d", "6d", "14d"],
  },
  {
    question: "What symbolic purpose do temple bells serve during evening rites?",
    answer: "They mark the passage from daily work to sacred observance.",
    source: "“At the bell, the day’s work ends and the evening rite begins.”",
    reference: "The Liturgies of Vel-Mhor · p. 51",
    intervals: ["10m", "1d", "4d", "9d"],
  },
  {
    question: "How do the High Priestess and the Oracle differ in counsel?",
    answer: "The Oracle reads signs for particular questions. The High Priestess interprets them within temple tradition.",
    source: "“The Oracle speaks to the question; the Priestess speaks to the rite.”",
    reference: "The Liturgies of Vel-Mhor · p. 63",
    intervals: ["10m", "3d", "8d", "17d"],
  },
];

const byId = (id) => document.getElementById(id);
const study = byId("study");
const visitor = byId("visitor");
const answer = byId("answer");
const flip = byId("flip");
const ratings = byId("ratings");
const status = byId("status");
const theme = byId("theme");
const settings = byId("settings-toggle");
const settingsPanel = byId("settings-panel");
const railToggle = byId("rail-toggle");
const railBody = byId("rail-body");
const modeButtons = document.querySelectorAll("[data-mode]");
const rateButtons = [...ratings.querySelectorAll("button")];

let current = 0;
let expanded = false;

function setMode(mode) {
  const isStudy = mode === "study";
  study.hidden = !isStudy;
  visitor.hidden = isStudy;
  byId("hero-heading").innerHTML = isStudy ? "Make it <em>stick.</em>" : "Remember <em>more.</em>";
  byId("hero-description").textContent = isStudy
    ? "Recall what matters before it slips away."
    : "Scry brings each idea back when it’s time to practice.";
  modeButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.mode === mode)));
  if (isStudy) byId("study-link").setAttribute("aria-current", "page");
  else byId("study-link").removeAttribute("aria-current");
}

function jumpToStudy(moveFocus = false) {
  setMode("study");
  byId("top").scrollIntoView();
  if (moveFocus) (expanded ? rateButtons[0] : flip).focus({preventScroll: true});
}

function showAnswer(revealed, moveFocus = false) {
  expanded = revealed;
  answer.hidden = !revealed;
  flip.hidden = revealed;
  flip.setAttribute("aria-expanded", String(revealed));
  ratings.hidden = !revealed;
  byId("face").textContent = revealed ? "Answer revealed" : "Prompt";
  if (moveFocus) (revealed ? rateButtons[0] : flip).focus({preventScroll: true});
}

function fillList(id, entries) {
  const items = entries.map(({ card, index }) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = card.question;
    button.addEventListener("click", () => {
      showCard(index);
      jumpToStudy(true);
    });
    item.append(button);
    return item;
  });
  byId(id).replaceChildren(...items);
}

function showCard(index, message = "Recall first, then reveal.") {
  current = index;
  const card = cards[index];
  const formatCount = (count) => String(count).padStart(2, "0");
  byId("position").textContent = formatCount(index + 1) + " / " + formatCount(cards.length);
  byId("question").textContent = card.question;
  answer.textContent = card.answer;

  const reference = document.createElement("span");
  reference.className = "mono muted reference";
  reference.textContent = card.reference;
  byId("source").replaceChildren(card.source, reference);

  rateButtons.forEach((button, rating) => {
    button.querySelector("small").textContent = card.intervals[rating];
  });
  const entries = cards.map((card, index) => ({card, index}));
  const alternatives = entries.filter(({ index }) => index !== current);
  const links = alternatives.filter((entry) => entry.index === card.parent || entry.card.parent === current);
  const suggestions = alternatives.filter((entry) => !links.includes(entry));
  fillList("related-list", [...links, ...suggestions.slice(0, Math.max(0, 2 - links.length))]);
  fillList("library-list", entries);
  showAnswer(false);
  status.textContent = message;
}

function rate(index) {
  if (!expanded || study.hidden) return;
  const interval = cards[current].intervals[index];
  const label = ["Again", "Hard", "Good", "Easy"][index];
  showCard((current + 1) % cards.length, label + " · Next review in " + interval);
  flip.focus({preventScroll: true});
}

function setRail(open) {
  railBody.hidden = !open;
  study.classList.toggle("collapsed", !open);
  railToggle.setAttribute("aria-expanded", String(open));
  railToggle.textContent = open ? "−" : "+";
  const label = (open ? "Collapse" : "Expand") + " related materials";
  railToggle.setAttribute("aria-label", label);
  railToggle.title = label;
}

function openBridges() {
  setMode("study");
  setRail(true);
  byId("bridges").scrollIntoView({block: "nearest"});
  railToggle.focus({preventScroll: true});
}

function setSettings(open) {
  settingsPanel.hidden = !open;
  settings.setAttribute("aria-expanded", String(open));
}

flip.addEventListener("click", () => showAnswer(true, true));
rateButtons.forEach((button, index) => button.addEventListener("click", () => rate(index)));
modeButtons.forEach((button) => button.addEventListener("click", () => setMode(button.dataset.mode)));
document.querySelectorAll("[data-start]").forEach((button) => button.addEventListener("click", () => jumpToStudy(true)));
byId("study-link").addEventListener("click", () => setMode("study"));
byId("bridges-link").addEventListener("click", (event) => {
  event.preventDefault();
  openBridges();
});
railToggle.addEventListener("click", () => setRail(railBody.hidden));
byId("bridge").addEventListener("click", () => {
  const parent = cards[current];
  cards.push({
    question: "Which excerpt supports this card? " + parent.question,
    answer: parent.source,
    parent: current,
    source: parent.source,
    reference: parent.reference,
    intervals: ["10m", "1d", "3d", "7d"],
  });
  showCard(cards.length - 1, "Bridge added to the Library.");
  flip.focus();
});

theme.addEventListener("click", () => {
  const dark = document.documentElement.dataset.theme !== "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  theme.setAttribute("aria-pressed", String(dark));
  theme.querySelector("use").setAttribute("href", dark ? "#sun-icon" : "#theme-icon");
});
settings.addEventListener("click", () => setSettings(settingsPanel.hidden));
document.addEventListener("click", (event) => {
  if (!event.target.closest(".settings")) setSettings(false);
});
byId("hints").addEventListener("change", (event) => {
  document.body.classList.toggle("hints-off", !event.target.checked);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !settingsPanel.hidden) {
    setSettings(false);
    settings.focus();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat ||
      event.target.closest("input,textarea,select,[contenteditable]")) return;

  if (event.code === "Space" && !study.hidden &&
      (!event.target.closest("a,button") || ratings.contains(event.target))) {
    event.preventDefault();
    showAnswer(!expanded, true);
  } else if (/^[1-4]$/.test(event.key) && !study.hidden && expanded) {
    event.preventDefault();
    rate(Number(event.key) - 1);
  } else if (event.key.toLowerCase() === "s") {
    jumpToStudy(true);
  } else if (event.key.toLowerCase() === "l") {
    byId("library").scrollIntoView();
    byId("library").querySelector("button").focus({preventScroll: true});
  } else if (event.key.toLowerCase() === "b") {
    openBridges();
  }
});

showCard(0);
