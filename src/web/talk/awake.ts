/** Keeps the screen on and lets the buttons of a headset work, for as long as a walk lasts. */
export interface Buttons { play(): void; pause(): void; next(): void; again(): void; stop(): void }
export interface Awake {
  /** Whether it is going on or waiting, for the lock screen and the headset. */ playing(on: boolean): void;
  /** What it is about, where the device shows what is playing. */ about(title: string): void;
  end(): void;
}

/** Six seconds of nothing. A device only sends a headset's buttons to something that is playing, and Scry is quiet while it listens. */
const silence = () => {
  const rate = 8000, n = rate * 6, v = new DataView(new ArrayBuffer(44 + n)), word = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  word(0, 'RIFF'); v.setUint32(4, 36 + n, true); word(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); word(36, 'data'); v.setUint32(40, n, true);
  new Uint8Array(v.buffer, 44).fill(128); return URL.createObjectURL(new Blob([v], { type: 'audio/wav' }));
};

/** Call this from the tap that begins it. `dims`: the device will not keep its screen on by itself. */
export function awake(on: Buttons, dims: () => void): Awake {
  const media = 'mediaSession' in navigator ? navigator.mediaSession : null, route = (navigator as { audioSession?: { type: string } }).audioSession, quiet = Object.assign(new Audio(silence()), { loop: true });
  let lock: WakeLockSentinel | null = null, live = true;
  const hold = async () => {
    if (!live || document.hidden || lock) return;
    try { const it = await navigator.wakeLock.request('screen'); if (!live) return void it.release(); lock = it; it.addEventListener('release', () => { if (lock === it) lock = null; }); } catch { if (live && !document.hidden) dims(); }
  };
  // The device lets the screen go whenever the page is hidden, so it is asked again each time the page is back.
  const back = () => void hold(); document.addEventListener('visibilitychange', back); void hold();
  // An iPhone treats sound that comes with a microphone as a call unless it is told what this is.
  if (route) try { route.type = 'play-and-record'; } catch { /* it decides for itself */ }
  void quiet.play().catch(() => {});
  const acts: [MediaSessionAction, () => void][] = [['play', on.play], ['pause', on.pause], ['nexttrack', on.next], ['previoustrack', on.again], ['stop', on.stop]], set = (all: boolean) => { for (const [name, act] of acts) try { media?.setActionHandler(name, all ? act : null); } catch { /* a button this device does not have */ } };
  set(true);
  return {
    playing(yes) { if (!live) return; if (media) media.playbackState = yes ? 'playing' : 'paused'; if (yes) void quiet.play().catch(() => {}); else quiet.pause(); },
    about(title) { if (media && live) media.metadata = new MediaMetadata({ title, artist: 'Scry' }); },
    end() { if (!live) return; live = false; document.removeEventListener('visibilitychange', back); void lock?.release().catch(() => {}); lock = null; quiet.pause(); URL.revokeObjectURL(quiet.src); set(false); if (media) { media.metadata = null; media.playbackState = 'none'; } if (route) try { route.type = 'auto'; } catch { /* it decided for itself */ } },
  };
}
