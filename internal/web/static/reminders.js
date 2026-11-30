(() => {
  "use strict";
  const section = document.querySelector("[data-reminders]");
  const toggle = section && section.querySelector("[data-reminders-toggle]");
  const add = section && section.querySelector("[data-reminders-add]");
  const state = section && section.querySelector("#reminders-state");
  const supported = "serviceWorker" in navigator && "Notification" in window && "PushManager" in window;
  const storageKey = "scry.review-reminder-device";
  let registration, busy = false, reconciling = false, key;
  let starting = supported && section?.dataset.configured === "true";
  let on = toggle && toggle.checked;

  function remembered() {
    try { return JSON.parse(localStorage.getItem(storageKey)); } catch (_) { return null; }
  }
  function remember(device) {
    try {
      if (device) localStorage.setItem(storageKey, JSON.stringify(device));
      else localStorage.removeItem(storageKey);
    } catch (_) { /* permission changes still reach the worker/provider */ }
  }
  async function post(path, body, csrf) {
    const headers = { "Content-Type": "application/json" };
    if (csrf) headers["X-CSRF-Token"] = csrf;
    const response = await fetch(path, {
      method: "POST", headers, body: JSON.stringify(body),
      credentials: csrf ? "same-origin" : "omit", redirect: "error", signal: AbortSignal.timeout(12000)
    });
    if (response.status === 409) throw new Error("This browser already receives reminders for another Scry account.");
    if (!response.ok) throw new Error("Couldn't change reminders. Try again.");
  }
  async function reconcile() {
    const device = remembered();
    if (!device || !registration || busy || reconciling) return;
    reconciling = true;
    try {
      const sub = await registration.pushManager.getSubscription();
      if (Notification.permission === "granted" && sub && sub.endpoint === device.endpoint) return;
      if (busy || remembered()?.endpoint !== device.endpoint) return;
      await post("/settings/reminders/revoke", { endpoint: device.endpoint, auth: device.auth });
      if (sub && sub.endpoint === device.endpoint) await sub.unsubscribe().catch(() => {});
      if (remembered()?.endpoint !== device.endpoint) return;
      remember(null);
      if (section && device.account === section.dataset.account) {
        // Fetch the server-rendered preference again: other devices may
        // still be opted in. Never turn them off on this device's behalf.
        location.reload();
      }
    } catch (_) { /* retry on focus/visibility/online or provider expiry */ }
    finally { reconciling = false; }
  }

  function update() {
    toggle.checked = on;
    toggle.disabled = busy || (!key && !on);
    add.disabled = busy;
    add.hidden = !(key && on && remembered()?.account !== section.dataset.account);
    if (!supported) {
      state.textContent = "Notifications aren’t available here. On iPhone or iPad, add Scry to your Home Screen first." +
        (on ? " Reminders are on for your account." : "");
    } else if (Notification.permission === "denied") {
      state.textContent = "Notifications are blocked on this device. Allow them in your browser or system settings." +
        (on ? " Reminders are on for your account." : "");
    } else if (starting) {
      state.textContent = "Checking notification support…";
    } else if (!key) {
      state.textContent = "Reminders aren't available on this Scry server." +
        (on ? " Turn them off to remove existing subscriptions." : "");
    } else {
      state.textContent = on ? "On for your account. Turning off stops reminders on all devices." :
        "Off. Turn on to allow notifications on this device.";
    }
  }

  async function change(enable) {
    if (busy) return;
    busy = true;
    toggle.disabled = add.disabled = true;
    toggle.setAttribute("aria-busy", "true");
    state.textContent = enable ? "Turning on…" : "Turning off…";
    let message, created;
    try {
      const csrf = document.querySelector("[data-feedback-form]").elements.csrf.value;
      if (enable) {
        if (!key || !registration) throw new Error("Reminders aren't available here.");
        // Request directly in the switch's click/change gesture (iOS PWA).
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("Notifications weren't allowed. Reminders weren't enabled on this device.");
        const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
        const applicationServerKey = Uint8Array.from(raw, c => c.charCodeAt(0));
        let sub = await registration.pushManager.getSubscription();
        const device = remembered();
        if (sub && device?.endpoint === sub.endpoint && device.account !== section.dataset.account) {
          throw new Error("This browser already receives reminders for another Scry account.");
        }
        const currentKey = sub?.options?.applicationServerKey;
        if (currentKey) {
          const current = new Uint8Array(currentKey);
          if (current.length !== applicationServerKey.length || current.some((byte, i) => byte !== applicationServerKey[i])) {
            // Key rotations require a new browser subscription. Remove the old
            // server registration, if this device still holds its capability.
            if (device?.endpoint === sub.endpoint) {
              await post("/settings/reminders/revoke", { endpoint: device.endpoint, auth: device.auth });
              remember(null);
            }
            await sub.unsubscribe();
            sub = null;
          }
        }
        if (!sub) {
          sub = created = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
        }
        const data = sub.toJSON();
        await post("/settings/reminders", { enabled: true, endpoint: data.endpoint, keys: data.keys }, csrf);
        remember({ account: section.dataset.account, endpoint: data.endpoint, auth: data.keys.auth });
      } else {
        // Server teardown first, even when this device can't use Web Push.
        await post("/settings/reminders", { enabled: false }, csrf);
        const device = remembered();
        if (device?.account === section.dataset.account) {
          remember(null);
          try {
            const sub = await registration?.pushManager.getSubscription();
            if (sub && sub.endpoint === device.endpoint) await sub.unsubscribe();
          } catch (_) { /* server is already off */ }
        }
      }
      on = enable;
    } catch (err) {
      if (created) await created.unsubscribe().catch(() => {});
      message = err.name === "Error" ? err.message : "Couldn't change reminders. Try again.";
    } finally {
      busy = false;
      toggle.removeAttribute("aria-busy");
      update();
      if (message) state.textContent = message;
      reconcile();
    }
  }

  if (section) {
    toggle.addEventListener("change", () => change(toggle.checked));
    add.addEventListener("click", () => change(true));
    // An existing opt-in can be disabled from any browser, even without SW.
    update();
  }
  if (!supported || (!section && !remembered())) return;

  (async () => {
    try {
      if (section?.dataset.configured === "true") {
        await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
        registration = await navigator.serviceWorker.ready;
        const res = await fetch("/settings/reminders/key", { redirect: "error", signal: AbortSignal.timeout(12000) });
        if (res.ok) key = (await res.json()).public_key;
      } else {
        registration = await navigator.serviceWorker.getRegistration("/");
      }
    } catch (_) { /* unsupported or offline: no opt-in initiated */ }
    starting = false;
    if (section) update();
    reconcile();
    window.addEventListener("focus", reconcile);
    window.addEventListener("online", reconcile);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) reconcile(); });
    navigator.permissions?.query({ name: "notifications" }).then(p => {
      p.addEventListener("change", () => {
        if (section && !busy) update();
        reconcile();
      });
    }).catch(() => {});
  })();
})();
