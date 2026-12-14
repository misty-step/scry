// [VOICE-1] One explicit recording, one upload, one editable draft.
// The recorder never submits the answer form or receives the card text.
(() => {
  "use strict";
  const moduleURL = document.currentScript.dataset.recorder;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia ||
      !window.AudioWorkletNode || !window.AudioContext || !window.OfflineAudioContext) return;

  const maxSeconds = 120;
  const silencePeak = 16; // 16-bit PCM, same floor as speech.Inspect
  const silent = "No sound. Check your microphone or choose another.";
  const unheard = "No words recognized. Try speaking closer to the mic.";
  const interrupted = "Recording stopped. Tap the mic to try again.";
  let active;
  let microphone = ""; // This page only. Never send the device ID to Scry.

  // Resample once, after releasing the mic. A two-minute mono recording
  // fits under the server limit even on devices capturing at 96 kHz.
  async function wav(samples, rate) {
    const size = Math.min(maxSeconds * 16000, Math.floor(samples.length * 16000 / rate));
    const ctx = new OfflineAudioContext(1, size, 16000);
    const source = ctx.createBufferSource();
    source.buffer = ctx.createBuffer(1, samples.length, rate);
    source.buffer.copyToChannel(samples, 0);
    source.connect(ctx.destination);
    source.start();
    const pcm = (await ctx.startRendering()).getChannelData(0);
    const data = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    function label(pos, text) {
      for (let i = 0; i < text.length; i++) data.setUint8(pos+i, text.charCodeAt(i));
    }
    label(0, "RIFF");
    data.setUint32(4, data.byteLength - 8, true);
    label(8, "WAVEfmt ");
    data.setUint32(16, 16, true);
    data.setUint16(20, 1, true);
    data.setUint16(22, 1, true);
    data.setUint32(24, 16000, true);
    data.setUint32(28, 32000, true);
    data.setUint16(32, 2, true);
    data.setUint16(34, 16, true);
    label(36, "data");
    data.setUint32(40, data.byteLength - 44, true);
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) {
      const sample = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767);
      peak = Math.max(peak, Math.abs(sample));
      data.setInt16(44 + 2*i, sample, true);
    }
    return peak > silencePeak ? data.buffer : null;
  }

  function attach(input, setAside) {
    const form = input.form;
    const line = input.closest("[data-answer-line]");
    const bar = line.querySelector("[data-voice]");
    const mic = bar.querySelector("[data-mic]");
    const cancel = bar.querySelector("[data-voice-cancel]");
    const label = bar.querySelector("[data-voice-label]");
    const clock = bar.querySelector("[data-voice-clock]");
    const status = form.querySelector("[data-status], [data-learn-status]");
    const asking = form.hasAttribute("data-ask");
    const speak = asking ? "Speak your question" : mic.title;
    const permission = asking ? "Allow microphone access or type your question." : "Allow microphone access or type your answer.";
    mic.title = speak;
    mic.setAttribute("aria-label", speak);
    bar.hidden = false;

    // Only look up input labels to recover from a failed attempt. Choosing
    // one never records. A subsequent press opens just that microphone.
    let picker;
    async function offerInputs() {
      const select = picker = document.createElement("select");
      select.className = "voice-input";
      select.setAttribute("data-voice-input", "");
      select.setAttribute("aria-label", "Microphone");
      let devices;
      try {
        devices = await navigator.mediaDevices.enumerateDevices();
      } catch { return; } // Some browsers expose only the system choice.
      if (picker !== select || !line.isConnected || active) return;
      const inputs = devices.filter(d => d.kind === "audioinput" && d.deviceId);
      if (!inputs.length) return;
      if (!inputs.some(d => d.deviceId === "default")) select.add(new Option("System default", ""));
      for (const d of inputs) {
        const id = d.deviceId === "default" ? "" : d.deviceId;
        select.add(new Option(d.label || "Microphone " + (select.length + 1), id, false, id === microphone));
      }
      select.onchange = () => {
        microphone = select.value;
        status.textContent = "Tap the mic to try again.";
        status.removeAttribute("data-failed");
      };
      line.after(select);
    }

    function clearPicker() {
      picker?.remove();
      picker = null;
    }

    function state(phase, text) {
      line.dataset.voiceState = phase;
      label.textContent = text;
      const listening = phase === "listening";
      bar.querySelector(".voice-wave").classList.toggle("think-wave", !listening);
      mic.hidden = !listening;
      cancel.hidden = false;
      mic.title = "Stop recording";
      mic.setAttribute("aria-label", mic.title);
      clock.textContent = listening ? "0:00" : "";
      if (listening) bar.style.setProperty("--level", 0);
      else bar.style.removeProperty("--level");
      (listening ? mic : cancel).focus({preventScroll: true});
    }

    function release(rec) {
      clearInterval(rec.tick);
      clearTimeout(rec.deadline);
      rec.stream?.getTracks().forEach(track => track.stop());
      rec.source?.disconnect();
      rec.node?.disconnect();
      if (rec.ctx && rec.ctx.state !== "closed") rec.ctx.close().catch(() => {});
    }

    function finish(rec, message = "") {
      if (active !== rec) return;
      active = null;
      rec.abort.abort();
      release(rec);
      rec.enable();
      input.readOnly = false;
      delete line.dataset.voiceState;
      mic.hidden = false;
      mic.title = speak;
      mic.setAttribute("aria-label", mic.title);
      cancel.hidden = true;
      clock.textContent = label.textContent = "";
      status.textContent = message;
      status.toggleAttribute("data-failed", !!message);
      status.toggleAttribute("data-voice-error", !!message);
      if (message === silent || message === unheard || message === interrupted) offerInputs();
      if (bar.contains(document.activeElement) || document.activeElement === document.body) {
        mic.focus({preventScroll: true});
      }
    }

    function listening(rec, track) {
      clearTimeout(rec.deadline);
      state("listening", "Listening");
      rec.started = performance.now();
      rec.tick = setInterval(() => {
        const elapsed = performance.now() - rec.started;
        const s = Math.floor(elapsed/1000);
        const hint = track.muted || (!rec.signal && elapsed >= 1500) ? "No sound" : "Listening";
        if (label.textContent !== hint) label.textContent = hint;
        clock.textContent = Math.floor(s/60) + ":" + String(s%60).padStart(2,"0");
        if (s >= maxSeconds) stop(rec);
      }, 250);
    }

    async function start() {
      if (active || input.readOnly || !form.isConnected || form.closest("[data-unconfirmed-card]")) return;
      const actions = asking ? form.querySelectorAll(".composer-actions button") : document.querySelectorAll("[data-check], [data-reveal], [data-teach], [data-snooze], [data-delete], [data-learn-form] button:not([type=button])");
      const rec = active = {abort: new AbortController(), enable: setAside([...actions]), chunks: [], length: 0};
      rec.cancel = () => finish(rec);
      clearPicker();
      status.textContent = "";
      status.removeAttribute("data-voice-error");
      input.readOnly = true;
      state("requesting", "Starting mic…");
      rec.deadline = setTimeout(() => finish(rec, permission), 30000);
      try {
        // Warm the graph within the user gesture, before opening a live
        // stream. Otherwise the first words can pass while the worklet loads.
        // Request a silent sink on browsers that support capture-only audio.
        const ctx = rec.ctx = new AudioContext({sinkId: {type: "none"}});
        await Promise.all([ctx.resume(), ctx.audioWorklet.addModule(moduleURL)]);
        if (active !== rec) return;
        if (!form.isConnected || document.hidden) return finish(rec);
        // This is dictation with no remote speaker. Avoid call processing
        // that can gate a quiet voice or a virtual input down to silence.
        const audio = {echoCancellation: false, noiseSuppression: false};
        if (microphone) audio.deviceId = {exact: microphone};
        const stream = await navigator.mediaDevices.getUserMedia({audio});
        if (active !== rec) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        rec.stream = stream;
        if (!form.isConnected || document.hidden || !rec.stream.active) return finish(rec, interrupted);
        const track = rec.stream.getAudioTracks()[0];
        track.onended = () => finish(rec, interrupted);
        const node = rec.node = new AudioWorkletNode(ctx, "answer-recorder", {channelInterpretation: "discrete"});
        node.onprocessorerror = () => finish(rec, interrupted);
        node.port.onmessage = ({data}) => {
          if (active !== rec) return;
          if (data === null) return upload(rec);
          if (!rec.length) listening(rec, track);
          rec.chunks.push(data);
          rec.length += data.length;
          let peak = 0;
          for (const sample of data) peak = Math.max(peak, Math.abs(sample));
          if (peak * 32767 > silencePeak) rec.signal = true;
          bar.style.setProperty("--level", Math.min(1, Math.sqrt(peak)*2));
          if (rec.length >= ctx.sampleRate * maxSeconds) stop(rec);
        };
        rec.source = ctx.createMediaStreamSource(rec.stream);
        rec.source.connect(node).connect(ctx.destination);
        clearTimeout(rec.deadline);
        rec.deadline = setTimeout(() => finish(rec, silent), 4000);
      } catch (err) {
        if (active !== rec) return;
        if (microphone && ["OverconstrainedError", "NotFoundError", "NotReadableError"].includes(err.name)) {
          microphone = "";
          return finish(rec, interrupted);
        }
        finish(rec, err.name === "NotAllowedError" ? permission : "Mic unavailable. Try again or type instead.");
      }
    }

    function stop(rec) {
      if (active !== rec || line.dataset.voiceState !== "listening") return;
      rec.elapsed = performance.now() - rec.started;
      state("transcribing", "Transcribing…");
      clearInterval(rec.tick);
      rec.stream.getTracks().forEach(t => t.stop());
      rec.node.port.postMessage("flush");
      rec.deadline = setTimeout(() => finish(rec, interrupted), 1500);
    }

    async function upload(rec) {
      release(rec);
      const rate = rec.ctx.sampleRate;
      if (rec.length < rate/4) return finish(rec, rec.elapsed >= 500 ? silent : "Recording too short. Say a word before stopping.");
      rec.deadline = setTimeout(() => finish(rec, "Transcription timed out. Try again."), 25000);
      try {
        const samples = new Float32Array(rec.length);
        let offset = 0;
        for (const chunk of rec.chunks) { samples.set(chunk, offset); offset += chunk.length; }
        rec.chunks = [];
        const body = await wav(samples, rate);
        if (active !== rec || !input.isConnected) return finish(rec);
        if (!body) return finish(rec, silent);
        const response = await fetch("/study/speech", {
          method: "POST", body, signal: rec.abort.signal, redirect: "error", cache: "no-store",
          headers: {"Content-Type": "audio/wav", "X-CSRF-Token": form.elements.csrf.value}
        });
        const result = await response.json();
        if (active !== rec || !input.isConnected) return finish(rec);
        if (!response.ok) return finish(rec, result.error || "Couldn't transcribe. Try again.");
        const text = result.text?.trim();
        if (!result.caught || !text) return finish(rec, unheard);
        const next = input.value + (input.value && !/\s$/.test(input.value) ? " " : "") + text;
        if (asking && next.length > input.maxLength) return finish(rec, "Too long to add. Shorten the question first.");
        input.value = next;
        finish(rec);
        input.dispatchEvent(new Event("input", {bubbles: true}));
        if (document.activeElement === mic && matchMedia("(hover: hover) and (pointer: fine)").matches) {
          input.focus({preventScroll: true});
          input.setSelectionRange(input.value.length, input.value.length);
        }
        input.scrollTop = input.scrollHeight;
        label.textContent = asking ? "Transcript added. Review your question." : "Transcript added. Review your answer.";
      } catch {
        finish(rec, "Couldn't transcribe. Try again or type instead.");
      }
    }

    mic.addEventListener("click", () => active ? stop(active) : start());
    cancel.addEventListener("click", () => active?.cancel());
    input.addEventListener("input", () => {
      clearPicker();
      if (status.hasAttribute("data-voice-error")) {
        status.textContent = "";
        status.removeAttribute("data-failed");
        status.removeAttribute("data-voice-error");
      }
    });
  }

  const cancel = () => active?.cancel();
  addEventListener("pagehide", cancel);
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancel(); });
  document.addEventListener("keydown", event => {
    if (active && event.key === "Escape") { event.preventDefault(); cancel(); }
  }, true);
  document.addEventListener("submit", event => {
    if (active && event.target.closest("[data-session], [data-fit-form], [data-ask]")) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.scryVoice = {attach, cancel};
})();
