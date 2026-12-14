// Keep an in-progress form intact. A new plan replaces the page only
// when the learner hasn't started editing it or opening its disclosures.
(() => {
  const status = document.querySelector('[data-plan-running]');
  if (!status) return;
  let touched = false;
  for (const event of ['input', 'pointerdown', 'keydown']) {
    window.addEventListener(event, () => { touched = true; }, {once:true});
  }
  async function poll() {
    if (document.hidden) return setTimeout(poll, 5000);
    try {
      const res = await fetch('/settings/practice', {cache:'no-store',redirect:'error'});
      if (!res.ok) return;
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const next = doc.querySelector('[data-plan-running]');
      if (!next) {
        if (!touched) location.reload();
        else status.textContent = 'Analysis ended. Refresh to see suggestions.';
        return;
      }
      if (next.textContent !== status.textContent) status.textContent = next.textContent;
      setTimeout(poll, 5000);
    } catch { /* The form includes a manual refresh. */ }
  }
  setTimeout(poll, 5000);
})();
