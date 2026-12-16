(() => {
  "use strict";
  const section = document.querySelector("[data-reminders]");
  const toggle = section?.querySelector("[data-reminders-toggle]");
  const add = section?.querySelector("[data-reminders-add]");
  const test = section?.querySelector("[data-reminders-test]");
  const state = section?.querySelector("#reminders-state");
  const csrf = section?.querySelector("[data-reminder-schedule]").elements.csrf.value;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const needsInstall = ios && !navigator.standalone && !matchMedia("(display-mode: standalone)").matches;
  const supported = !needsInstall && "serviceWorker" in navigator && "Notification" in window && "PushManager" in window;
  const storageKey = "scry.review-reminder-device";
  let registration, key, busy = false, reconciling = false;
  let starting = supported && section?.dataset.configured === "true";
  let on = toggle?.checked, active = false;

  function remembered() {
    try { return JSON.parse(localStorage.getItem(storageKey)); } catch (_) { return null; }
  }
  function remember(device) {
    try {
      if (device) localStorage.setItem(storageKey, JSON.stringify(device));
      else localStorage.removeItem(storageKey);
    } catch (_) { /* permission changes still reach the worker/provider */ }
  }
  function deviceData(device) {
    return { endpoint: device.endpoint, auth: device.auth };
  }
  async function post(path, body, token) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers["X-CSRF-Token"] = token;
    const response = await fetch(path, {
      method: "POST", headers, body: JSON.stringify(body),
      credentials: token ? "same-origin" : "omit", redirect: "error", signal: AbortSignal.timeout(12000)
    });
    if (response.status === 204) return;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || "Couldn't change reminders. Try again.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function reconcile() {
    const device = remembered();
    if (!device || !registration || busy || reconciling) return;
    reconciling = true;
    try {
      const sub = await registration.pushManager.getSubscription();
      const current = () => !busy && remembered()?.endpoint === device.endpoint;
      if (!current()) return;
      if (Notification.permission === "granted" && sub?.endpoint === device.endpoint) {
        if (section && device.account === section.dataset.account) {
          const status = await post("/settings/reminders/device", deviceData(device), csrf);
          if (!current()) return;
          const changed = status.active !== active || status.enabled !== on;
          active = status.active;
          on = status.enabled;
          if (changed) update();
        }
        return;
      }
      await post("/settings/reminders/revoke", deviceData(device));
      if (!current()) return;
      if (sub?.endpoint === device.endpoint) await sub.unsubscribe().catch(() => {});
      if (!current()) return;
      remember(null);
      if (section && device.account === section.dataset.account) {
        // Other devices can remain on after this device loses permission.
        location.reload();
      }
    } catch (_) { /* retry on focus/visibility/online or provider expiry */ }
    finally { reconciling = false; }
  }

  function update(message) {
    const blocked = supported && Notification.permission === "denied";
    toggle.checked = on;
    toggle.disabled = busy || (!on && (!key || blocked));
    add.disabled = busy;
    add.hidden = !(key && on && !active && !blocked);
    test.disabled = busy || !key || !on || !active || blocked;
    if (message) {
      state.textContent = message;
    } else if (!supported) {
      state.textContent = (needsInstall
        ? "In Safari, tap Share → Add to Home Screen, then open Scry from its icon to enable notifications."
        : "This browser doesn’t support Web Push.") + (on ? " Reminders are on for your account." : "");
    } else if (blocked) {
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

  async function enableDevice() {
    if (!key || !registration) throw new Error("Reminders aren't available here.");
    // The permission prompt starts directly inside the switch or button gesture.
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error("Notifications weren't allowed on this device.");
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
        if (device?.endpoint === sub.endpoint) {
          await post("/settings/reminders/revoke", deviceData(device));
          remember(null);
        }
        await sub.unsubscribe();
        sub = null;
      }
    }
    const created = !sub;
    sub ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    try {
      const data = sub.toJSON();
      await post("/settings/reminders", { enabled: true, endpoint: data.endpoint, keys: data.keys }, csrf);
      remember({ account: section.dataset.account, endpoint: data.endpoint, auth: data.keys.auth });
      on = active = true;
    } catch (error) {
      if (created) await sub.unsubscribe().catch(() => {});
      throw error;
    }
  }

  async function disableAccount() {
    await post("/settings/reminders", { enabled: false }, csrf);
    on = active = false;
    const device = remembered();
    if (device?.account !== section.dataset.account) return;
    remember(null);
    const sub = await registration?.pushManager.getSubscription().catch(() => null);
    if (sub?.endpoint === device.endpoint) await sub.unsubscribe().catch(() => {});
  }

  async function sendTest() {
    const device = remembered();
    if (!active || device?.account !== section.dataset.account) throw new Error("Enable reminders on this device to send a test.");
    await post("/settings/reminders/test", deviceData(device), csrf);
  }

  async function change(action, pending, success) {
    if (busy) return;
    busy = true;
    update(pending);
    let message = success;
    try { await action(); }
    catch (error) {
      if (error.status === 410) active = false;
      message = error.name === "Error" ? error.message : "Couldn't change reminders. Try again.";
    } finally {
      busy = false;
      update(message);
      reconcile();
    }
  }

  if (section) {
    const mode = section.querySelector("#reminder-mode");
    const time = section.querySelector("#reminder-time");
    function showTiming() {
      const due = mode.value === "due";
      mode.setAttribute("aria-describedby", due ? "reminder-estimate" : "reminder-window");
      time.disabled = due;
      time.closest(".field").hidden = due;
      section.querySelector("#reminder-threshold").closest(".field").classList.toggle("reminder-zone", due);
      section.querySelector("#reminder-window").hidden = due;
      section.querySelector("#reminder-estimate").hidden = !due;
    }
    mode.addEventListener("change", showTiming);
    showTiming();
    toggle.addEventListener("change", () => toggle.checked
      ? change(enableDevice, "Turning on…")
      : change(disableAccount, "Turning off…"));
    add.addEventListener("click", () => change(enableDevice, "Turning on…"));
    test.addEventListener("click", () => change(sendTest, "Sending test reminder…", "Test reminder sent."));
    const zones = Intl.supportedValuesOf?.("timeZone") || [];
    const list = section.querySelector("#reminder-zones");
    for (const zone of zones) list.appendChild(new Option("", zone));
    update();
  }
  if (!supported || (!section && !remembered())) return;

  (async () => {
    try {
      const worker = await window.scryWorker;
      if (worker) {
        registration = worker.active ? worker : await navigator.serviceWorker.ready;
        if (section?.dataset.configured === "true") {
          const res = await fetch("/settings/reminders/key", { redirect: "error", signal: AbortSignal.timeout(12000) });
          if (res.ok) key = (await res.json()).public_key;
        }
      }
    } catch (_) { /* unsupported or offline: no opt-in initiated */ }
    starting = false;
    if (section) update();
    reconcile();
    window.addEventListener("focus", reconcile);
    window.addEventListener("online", reconcile);
    window.addEventListener("storage", event => { if (event.key === storageKey) reconcile(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) reconcile(); });
    navigator.permissions?.query({ name: "notifications" }).then(p => {
      p.addEventListener("change", () => {
        if (section && !busy) update();
        reconcile();
      });
    }).catch(() => {});
  })();
})();
