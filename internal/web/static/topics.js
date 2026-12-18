// Keep the next topic under the learner's hand when a priority change moves
// the current row. The server still owns ranking, counts and page boundaries.
(() => {
  const board = document.querySelector(".topic-board");
  if (!board || !window.fetch) return;
  const results = board.querySelector(".topic-results");
  const notice = board.querySelector(".topic-notice");
  board.addEventListener("submit", async event => {
    const form = event.target, button = event.submitter;
    if (!form.matches(".topic-actions") || !button) return;
    event.preventDefault();
    if (results.hasAttribute("aria-busy")) return;
    const data = new FormData(form);
    data.set("preference", button.value);
    const row = form.closest("li");
    const neighbor = row.nextElementSibling || row.previousElementSibling;
    const hadFocus = document.activeElement === button;
    const label = button.lastChild.textContent;
    const timer = setTimeout(() => { button.lastChild.textContent = "Saving…"; }, 400);
    notice.textContent = "";
    results.querySelector(".topic-entry [role=alert]")?.remove();
    results.setAttribute("aria-busy", "true");
    button.setAttribute("aria-busy", "true");
    button.disabled = true;
    try {
      const res = await fetch(form.action, {
        method: "POST", body: new URLSearchParams(data), signal: window.AbortSignal?.timeout?.(15000)
      });
      if (!res.ok) throw new Error();
      const doc = new DOMParser().parseFromString(await res.text(), "text/html");
      const next = doc.querySelector(".topic-page");
      if (!next || !doc.querySelector(".topic-notice")?.textContent) throw new Error();
      const previous = board.querySelector(".topic-page");
      for (const open of previous.querySelectorAll("details[open]")) {
        const replacement = next.querySelector("#" + open.closest("li").id + " details");
        if (replacement) replacement.open = true;
      }
      const anchor = neighbor && next.querySelector("#" + neighbor.id) ? neighbor : row;
      const top = anchor.getBoundingClientRect().top;
      const restoreFocus = document.activeElement === document.body || form.contains(document.activeElement);
      board.querySelector(".topic-groups").replaceWith(doc.querySelector(".topic-groups"));
      previous.replaceWith(next);
      notice.classList.add("sr");
      notice.textContent = row.querySelector(".topic-subject a").textContent + ". " + doc.querySelector(".topic-notice").textContent;
      const ref = document.getElementById(anchor.id);
      if (ref) window.scrollBy(0, ref.getBoundingClientRect().top - top);
      if (restoreFocus) {
        const current = document.getElementById(row.id);
        const visible = current && current.getBoundingClientRect().top > 45 && current.getBoundingClientRect().bottom < innerHeight;
        const target = visible ? current : ref || next;
        const control = button.value === "resume" || button.value === "pause" ? "button:last-child" : "button";
        (target.querySelector(control) || target.querySelector("a") || board.querySelector(".search input")).focus({preventScroll:true});
      }
    } catch {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.lastChild.textContent = label;
      const error = document.createElement("p");
      error.setAttribute("role", "alert");
      error.textContent = "Couldn’t confirm the change. Try again or refresh.";
      row.append(error);
      if (hadFocus && document.activeElement === document.body) button.focus({preventScroll:true});
      if (document.activeElement === button || document.activeElement === document.body) {
        error.scrollIntoView({block:"nearest"});
      }
    } finally {
      clearTimeout(timer);
      results.removeAttribute("aria-busy");
    }
  });
})();
