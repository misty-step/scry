(function () {
  "use strict";
  // S113-2: a destination switch cross-fades as a cross-document view
  // transition. One the browser skips (a quick second navigation, a resize)
  // rejects its promises; that is not a failure, so it is handled here
  // rather than reported.
  var settled = function (e) {
    var t = e.viewTransition;
    if (!t) return;
    [t.ready, t.finished, t.updateCallbackDone].forEach(function (p) { if (p) p.catch(function () {}); });
  };
  window.addEventListener("pagereveal", settled);
  window.addEventListener("pageswap", settled);
  // A transition skipped before the new page is revealed (the viewport
  // settling as a slower, service-worker-served navigation commits) reaches
  // pagereveal with no viewTransition, so its rejection is settled here.
  window.addEventListener("unhandledrejection", function (e) {
    var r = e.reason;
    if (r && r.name === "AbortError" && /transition/i.test(String(r.message))) e.preventDefault();
  });
})();
