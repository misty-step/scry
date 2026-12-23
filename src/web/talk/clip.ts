/** Packs speech into a small sound file to send: Opus where the browser can make it, a tenth of the size, and WAV where it cannot. */
import { RATE } from './voice';

export interface Clip { audio: string; format: 'ogg' | 'wav' }
let able: Promise<boolean> | undefined;

/** Quiet speech is brought up to a good level first. */
export async function clip(samples: Float32Array): Promise<Clip> {
  let peak = 0; for (const v of samples) if (Math.abs(v) > peak) peak = Math.abs(v);
  const loud = samples.map((v) => v * Math.min(16, 0.7 / (peak || 1)));
  // An encoder that does not answer is not asked again.
  const small = await Promise.race([opus(loud).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1500))]); if (!small) able = Promise.resolve(false);
  return small ? { audio: base64(small), format: 'ogg' } : { audio: base64(wav(loud)), format: 'wav' };
}

export function base64(bytes: Uint8Array): string {
  let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export function wav(samples: Float32Array): Uint8Array {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2)), word = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  word(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); word(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); word(36, 'data'); v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return new Uint8Array(v.buffer);
}

const OPUS = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: 28_000 };
async function opus(samples: Float32Array): Promise<Uint8Array | null> {
  able ??= typeof AudioEncoder === 'undefined' ? Promise.resolve(false) : AudioEncoder.isConfigSupported(OPUS).then((r) => !!r.supported, () => false);
  if (!(await able)) return null;
  const packets: Uint8Array[] = []; let failed: unknown;
  const encoder = new AudioEncoder({ output(c) { const bytes = new Uint8Array(c.byteLength); c.copyTo(bytes); packets.push(bytes); }, error(e) { failed = e; } });
  encoder.configure(OPUS);
  // A little silence at the end pushes the last sound out of the encoder.
  const data = new Float32Array(samples.length + RATE / 25); data.set(samples);
  const sound = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfChannels: 1, numberOfFrames: data.length, timestamp: 0, data }); encoder.encode(sound); sound.close();
  await encoder.flush(); encoder.close();
  if (failed || !packets.length) return null;
  return ogg(packets);
}

/** How long a packet lasts, at 48,000 samples a second, from its own first byte (RFC 6716, 3.1). What Safari says about it can be off by half an hour. */
function lasts(packet: Uint8Array): number {
  const kind = packet[0]! >> 3, one = kind < 12 ? [480, 960, 1920, 2880][kind & 3]! : kind < 16 ? [480, 960][kind & 1]! : [120, 240, 480, 960][kind & 3]!, frames = packet[0]! & 3;
  return one * (frames === 0 ? 1 : frames < 3 ? 2 : (packet[1] ?? 0) & 63);
}
/** An Ogg file around Opus packets (RFC 7845). */
export function ogg(packets: Uint8Array[]): Uint8Array {
  const text = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0)), le = (n: number, size: number) => Uint8Array.from({ length: size }, (_, i) => Math.floor(n / 256 ** i) & 255), join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const pages: Uint8Array[] = []; let played = 0;
  const page = (inside: Uint8Array[], kind: number) => {
    const sizes = inside.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
    const out = join(text('OggS'), new Uint8Array([0, kind]), le(played, 8), le(1, 4), le(pages.length, 4), le(0, 4), new Uint8Array([sizes.length, ...sizes]), ...inside);
    new DataView(out.buffer).setUint32(22, checksum(out), true); pages.push(out);
  };
  page([join(text('OpusHead'), new Uint8Array([1, 1]), le(312, 2), le(RATE, 4), new Uint8Array([0, 0, 0]))], 2);
  page([join(text('OpusTags'), le(4, 4), text('scry'), le(0, 4))], 0);
  for (let i = 0; i < packets.length; i += 40) { const some = packets.slice(i, i + 40); for (const p of some) played += lasts(p); page(some, i + 40 >= packets.length ? 4 : 0); }
  return join(...pages);
}
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let r = n << 24; for (let i = 0; i < 8; i++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
const checksum = (bytes: Uint8Array) => { let c = 0; for (const b of bytes) c = ((c << 8) ^ TABLE[((c >>> 24) ^ b) & 255]!) >>> 0; return c; };
