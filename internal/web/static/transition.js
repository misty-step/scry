(function () {
  "use strict";
  // Loaded without defer so these listeners exist before the first
  // pagereveal. S113-2: a destination switch cross-fades as a cross-document view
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
})();
