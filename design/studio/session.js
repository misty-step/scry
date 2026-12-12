// Each preview holds its own draft, pending state and place in the sample session.
const find = (selector) => document.querySelector(selector);
const views = [...document.querySelectorAll("[data-view]")];
const field = find("textarea");
const reveal = find("#show");
const example = find("#example");
const root = document.documentElement;
let reviewY = 0;
let pending;

function cancelSignIn() {
  clearTimeout(pending);
  const button = find("#try");
  button.disabled = false;
  button.removeAttribute("aria-busy");
  button.firstElementChild.hidden = false;
  button.lastElementChild.hidden = true;
}

function showScreen(name, focus = false) {
  const next = views.find((view) => view.dataset.view === name);
  if (!next) return;
  const previous = root.dataset.screen;
  if (previous === "review") reviewY = scrollY;
  cancelSignIn();
  root.dataset.screen = name;
  find("[data-study]").hidden = name === "signin";
  for (const view of views) view.hidden = view !== next;
  const n = name === "recall" ? 7 : 6;
  find("[data-position]").setAttribute("aria-label", "Card " + n + " of 8");
  find("[data-current]").textContent = n;
  window.scrollTo(0, name === "review" ? reviewY : 0);
  if (focus) {
    const target = name === "review" ? next.querySelector('[data-go="' + previous + '"]') : null;
    const heading = next.querySelector("h1");
    heading.tabIndex = -1;
    (target || heading).focus({ preventScroll: true });
    document.dispatchEvent(new Event("screenchange"));
  }
}
window.showScreen = showScreen;

find("#try").onclick = ({ currentTarget: button }) => {
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.firstElementChild.hidden = true;
  button.lastElementChild.hidden = false;
  pending = setTimeout(() => showScreen("recall", true), 780);
};
for (const button of document.querySelectorAll("[data-go]")) {
  button.onclick = () => showScreen(button.dataset.go, true);
}

field.oninput = () => (reveal.disabled = !field.value.trim());
reveal.onclick = () => {
  example.hidden = !example.hidden;
  field.readOnly = !example.hidden;
  reveal.textContent = example.hidden ? "Show example" : "Edit answer";
  if (example.hidden) field.focus();
  else reveal.scrollIntoView({ block: "nearest" });
};

const simpler = find("#simpler");
if (simpler) {
  simpler.onclick = () => {
    const brief = simpler.getAttribute("aria-pressed") !== "true";
    simpler.setAttribute("aria-pressed", String(brief));
    find("#intro").hidden = brief;
    find("#brief").hidden = !brief;
  };
  find("#replay").onclick = () => {
    for (const animation of find("#timeline").getAnimations({ subtree: true })) {
      animation.currentTime = 0;
      animation.play();
    }
  };
}

document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key === "Escape") {
    if (root.dataset.screen === "signin") cancelSignIn();
    else if (root.dataset.screen !== "review") showScreen("review", true);
  }
  if (e.key !== "Enter") return;
  if (e.target === field && !field.readOnly) {
    e.preventDefault();
    reveal.click();
  } else if (e.target.tagName !== "BUTTON" && root.dataset.screen === "review") {
    showScreen("recall", true);
  }
});
