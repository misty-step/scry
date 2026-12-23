/** Keep the app exactly as tall as what can be seen, so the input sits on the keyboard on phones that do not resize the page. */
const v = window.visualViewport;
if (v) { const fit = () => { document.documentElement.style.setProperty('--view', `${Math.round(v.height)}px`); if (v.offsetTop && document.activeElement?.matches('input,textarea')) window.scrollTo(0, 0); }; v.addEventListener('resize', fit); v.addEventListener('scroll', fit); fit(); }
