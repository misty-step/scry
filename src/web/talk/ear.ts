/** The microphone. Opened when someone is about to speak, released the moment they are done, so the red dot never lingers. */
import { Problem } from '../lib/api';
import worklet from './ear.worklet.js?url';
import { downTo16k } from './voice';

export interface Ear {
  /** Everything it hears from now on: 16,000 samples a second, one channel. Returns how to stop. */
  on(f: (samples: Float32Array) => void): () => void;
  /** Where Scry can make a sound of its own while listening. */
  readonly context: AudioContext;
  /** Let go of the microphone. */
  close(): void;
}

/** A device that has its own rules for permission: an iPhone or iPad. */
export const isApplePhone = () => CSS.supports('-webkit-touch-callout', 'none');
const installed = () => matchMedia('(display-mode: standalone)').matches;

/** What went wrong with the microphone, and what to do about it on the device in hand. */
function why(e: unknown): Problem {
  const { name = '', message = '' } = (e ?? {}) as { name?: string; message?: string }, touch = matchMedia('(pointer: coarse)').matches;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new Problem('microphone', 'No microphone was found.', 'Connect one and try again.');
  if (name === 'NotReadableError' || name === 'AbortError') return new Problem('microphone', 'Something else is using the microphone.', 'Close it and try again.');
  if (/system/i.test(message)) return new Problem('microphone', 'This computer keeps the microphone from your browser.', 'Allow it in the system settings, under Privacy.');
  const how = isApplePhone() ? (installed() ? 'Close Scry, open it again, and tap Allow.' : 'Tap the button beside the address, then Website Settings, and allow it.')
    : touch ? (installed() ? 'Hold Scry’s icon, tap App info, then Permissions, and allow it.' : 'Tap the icon beside the address, then Permissions, and allow it.')
      : 'GestureEvent' in window ? 'Choose Settings for This Website in the Safari menu, and allow it.' : 'Click the icon beside the address, and allow it.';
  return new Problem('microphone', 'Scry may not use the microphone.', how);
}

/**
 * Open it. Call this from a tap the first time: the device asks for permission then, and only then.
 * `beside`: Scry may be speaking at the same time, so its own voice is taken out of what is heard.
 * `lost`: something took the microphone away, such as a call or a headset that was switched off.
 */
export async function openEar({ beside = false, lost }: { beside?: boolean; lost?(): void } = {}): Promise<Ear> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Problem('microphone', 'This address may not use the microphone.', 'Open Scry at an address that starts with https.');
  const context = new AudioContext({ latencyHint: 'interactive' }); void context.resume();
  let stream: MediaStream | undefined, open = true; const listeners = new Set<(samples: Float32Array) => void>();
  const close = () => { for (const t of stream?.getTracks() ?? []) t.stop(); if (!open) return; open = false; listeners.clear(); void context.close().catch(() => {}); };
  try {
    const asked = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: beside, noiseSuppression: beside, autoGainControl: beside } }).then((s) => { stream = s; }, (e: unknown) => { throw why(e); }); asked.catch(() => {});
    await context.audioWorklet.addModule(worklet).catch((e: unknown) => { void asked.then(close); throw e; }); await asked;
    if (context.state !== 'running') await context.resume();
    const node = new AudioWorkletNode(context, 'ear', { channelCount: 1, channelCountMode: 'explicit' }), down = downTo16k(context.sampleRate), track = stream!.getAudioTracks()[0]!;
    // Its output is silence, but a sound that goes nowhere is not computed everywhere.
    context.createMediaStreamSource(stream!).connect(node).connect(context.destination);
    const gone = () => { if (open) { close(); lost?.(); } };
    track.addEventListener('ended', gone); track.addEventListener('mute', gone);
    await new Promise<void>((ready, never) => {
      const late = setTimeout(() => never(new Problem('microphone', 'The microphone is not sending anything.', 'Check that it is switched on, and try again.')), 5000);
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => { clearTimeout(late); ready(); const samples = down(data); for (const f of [...listeners]) f(samples); };
    });
  } catch (e) { close(); throw e; }
  return { context, close, on(f) { listeners.add(f); return () => { listeners.delete(f); }; } };
}
