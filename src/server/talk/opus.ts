/**
 * Browsers record WebM, or MP4 with Opus in it, and the listening model opens neither. It does open the same Opus in an Ogg file.
 * So the packets are lifted out of one container and set down in the other. Nothing is decoded and nothing is lost.
 */
type Bytes = Uint8Array<ArrayBuffer>;
export interface Opus { head: Uint8Array; packets: Uint8Array[] }

const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, CLUSTER = 0x1f43b675, TRACKS = 0x1654ae6b, TRACK = 0xae, GROUP = 0xa0, BLOCK = 0xa1, SIMPLE = 0xa3, CODEC = 0x86, HEAD = 0x63a2;
/** Boxes to look inside. Browsers leave the size of these open while they record, so they are entered rather than skipped. */
const INSIDE = new Set([SEGMENT, CLUSTER, TRACKS, TRACK, GROUP]);

export const isWebm = (b: Uint8Array) => b.length > 4 && ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0 === EBML;

/** The Opus packets in a recording, in order, with the header they need. Null when it holds something else. */
export const opusIn = (b: Uint8Array): Opus | null => (isWebm(b) ? inWebm(b) : inMp4(b));

function inWebm(b: Uint8Array): Opus | null {
  let at = 0, head: Uint8Array | null = null, opus = false; const packets: Uint8Array[] = [];
  const width = (first: number) => Math.clz32(first) - 23;                                   // how many bytes a number takes is said by its leading zeros
  while (at < b.length) {
    const n = width(b[at]!); if (n > 4 || at + n >= b.length) break;
    let id = 0; for (let i = 0; i < n; i++) id = id * 256 + b[at + i]!; at += n;
    const m = width(b[at]!); if (m > 8 || at + m > b.length) break;
    let size = b[at]! & (0xff >> m); for (let i = 1; i < m; i++) size = size * 256 + b[at + i]!; at += m;
    if (INSIDE.has(id)) continue;
    const inside = b.subarray(at, at + size);
    if (id === CODEC) opus = new TextDecoder().decode(inside).startsWith('A_OPUS');
    else if (id === HEAD) head = inside;
    else if (id === SIMPLE || id === BLOCK) { const skip = width(inside[0]!) + 2; if (inside[skip]! & 0x06) return null; packets.push(inside.subarray(skip + 1)); }
    at += size;
  }
  return opus && packets.length ? { head: head ?? plainHead(), packets } : null;
}

const BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'moof', 'traf']);
/** A recording is one sound and nothing else, so its packets lie end to end, and only their sizes have to be found. */
function inMp4(b: Uint8Array): Opus | null {
  const v = new DataView(b.buffer, b.byteOffset, b.length), name = (at: number) => String.fromCharCode(...b.subarray(at + 4, at + 8)), sizes: number[] = [], sound: Uint8Array[] = []; let opus = false;
  const walk = (at: number, to: number, deep: number) => {
    while (at + 24 <= to) {
      const long = v.getUint32(at) === 1, from = at + (long ? 16 : 8), end = Math.min(to, at + (long ? Number(v.getBigUint64(at + 8)) : v.getUint32(at) || to - at)), is = name(at); if (end < from) return;
      if (BOXES.has(is) && deep < 8) walk(from, end, deep + 1);
      else if (is === 'mdat') sound.push(b.subarray(from, end));
      else if (is === 'stsd') opus ||= name(from + 8) === 'Opus';
      else if (is === 'stsz' && !v.getUint32(from + 4)) for (let i = from + 12; i + 4 <= end; i += 4) sizes.push(v.getUint32(i));
      else if (is === 'trun') {
        // Each packet has a few numbers, one of them its size; the flags say which are there.
        const has = v.getUint32(from), step = [0x100, 0x200, 0x400, 0x800].filter((f) => has & f).length * 4; if (!(has & 0x200)) return;
        for (let i = from + 8 + (has & 1 ? 4 : 0) + (has & 4 ? 4 : 0) + (has & 0x100 ? 4 : 0); i + 4 <= end; i += step) sizes.push(v.getUint32(i));
      }
      at = end;
    }
  };
  walk(0, b.length, 0); if (!opus) return null;
  const all = new Uint8Array(sound.reduce((n, s) => n + s.length, 0)); sound.reduce((at, s) => (all.set(s, at), at + s.length), 0);
  let at = 0; const packets = sizes.map((n) => all.subarray(at, (at += n))).filter((p) => p.length);
  return packets.length ? { head: plainHead(), packets } : null;
}
const plainHead = () => { const h = new Uint8Array(19); h.set(new TextEncoder().encode('OpusHead')); h[8] = 1; h[9] = 1; new DataView(h.buffer).setUint32(12, 48_000, true); return h; };

/** How long one packet lasts, in samples of 1/48000 s. Its first byte says. */
export function lengthOf(packet: Uint8Array): number {
  const toc = packet[0] ?? 0, c = toc >> 3, frame = c < 12 ? [480, 960, 1920, 2880][c & 3]! : c < 16 ? [480, 960][c & 1]! : [120, 240, 480, 960][c & 3]!;
  return frame * ((toc & 3) === 0 ? 1 : (toc & 3) < 3 ? 2 : (packet[1] ?? 1) & 0x3f);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let r = n << 24; for (let i = 0; i < 8; i++) r = (r << 1) ^ (r & 0x80000000 ? 0x04c11db7 : 0); return r >>> 0; });
function page(packets: Uint8Array[], n: number, samples: number, flag: number): Bytes {
  const lace = packets.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]), out = new Uint8Array(27 + lace.length + packets.reduce((s, p) => s + p.length, 0)), v = new DataView(out.buffer);
  out.set(new TextEncoder().encode('OggS')); out[5] = flag; v.setBigUint64(6, BigInt(samples), true); v.setUint32(14, 1, true); v.setUint32(18, n, true); out[26] = lace.length; out.set(lace, 27);
  let at = 27 + lace.length; for (const p of packets) { out.set(p, at); at += p.length; }
  let crc = 0; for (const x of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ x) & 255]!) >>> 0;
  v.setUint32(22, crc, true); return out;
}

/** The same sound in an Ogg file. */
export function oggOf({ head, packets }: Opus): Bytes {
  const tags = new Uint8Array(20); tags.set(new TextEncoder().encode('OpusTags')); tags[8] = 4; tags.set(new TextEncoder().encode('scry'), 12);
  const pages = [page([head], 0, 0, 2), page([tags], 1, 0, 0)]; let samples = 0, batch: Uint8Array[] = [], laces = 0;
  packets.forEach((p, i) => {
    const need = Math.floor(p.length / 255) + 1;
    if (laces + need > 255 || batch.length === 50) { pages.push(page(batch, pages.length, samples, 0)); batch = []; laces = 0; }
    batch.push(p); laces += need; samples += lengthOf(p);
    if (i === packets.length - 1) pages.push(page(batch, pages.length, samples, 4));
  });
  const out = new Uint8Array(pages.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of pages) { out.set(p, at); at += p.length; }
  return out;
}
