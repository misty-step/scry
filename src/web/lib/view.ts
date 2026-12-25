/** Keep the app aligned with what can actually be seen, so the input sits on the keyboard on phones that pan instead of resizing the page. */
const v = window.visualViewport;
if (v) {
  const root = document.documentElement.style;
  const fit = () => {
    root.setProperty('--view', `${Math.round(v.height * v.scale)}px`);
    if (v.offsetTop && document.activeElement?.matches('input,textarea')) window.scrollTo(0, 0);
    const top = Math.abs(v.scale - 1) < 0.02 ? Math.max(0, Math.min(v.offsetTop, Math.max(0, window.innerHeight - v.height))) : 0;
    root.setProperty('--view-top', `${Math.round(top)}px`);
  };
  v.addEventListener('resize', fit); v.addEventListener('scroll', fit);
  addEventListener('focusout', () => setTimeout(fit, 60));
  fit();
}
