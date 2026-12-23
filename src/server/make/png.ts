/** Just enough PNG for picture sheets: decode 8-bit images, cut out a square, encode it again. */
export interface Pixels { width: number; height: number; /** RGBA */ data: Uint8Array }

const pipe = async (bytes: Uint8Array, through: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(through as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer());

export async function decode(png: Uint8Array): Promise<Pixels> {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (view.getUint32(0) !== 0x89504e47) throw new Error('not a PNG');
  let at = 8, width = 0, height = 0, type = 6; const parts: Uint8Array[] = []; let palette: Uint8Array | null = null, clear: Uint8Array | null = null;
  while (at < png.length) {
    const size = view.getUint32(at), name = String.fromCharCode(...png.subarray(at + 4, at + 8)), body = png.subarray(at + 8, at + 8 + size);
    if (name === 'IHDR') { width = view.getUint32(at + 8); height = view.getUint32(at + 12); type = body[9]!; if (body[8] !== 8 || body[12]) throw new Error('unsupported PNG'); }
    else if (name === 'PLTE') palette = body; else if (name === 'tRNS') clear = body; else if (name === 'IDAT') parts.push(body); else if (name === 'IEND') break;
    at += size + 12;
  }
  const raw = await pipe(join(parts), new DecompressionStream('deflate')), step = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]!, row = width * step, data = new Uint8Array(width * height * 4);
  let before = new Uint8Array(row);
  for (let y = 0; y < height; y++) {
    const from = y * (row + 1), filter = raw[from]!, line = raw.subarray(from + 1, from + 1 + row);
    for (let i = 0; i < row; i++) {
      const a = i >= step ? line[i - step]! : 0, b = before[i]!, c = i >= step ? before[i - step]! : 0;
      if (filter === 1) line[i]! += a; else if (filter === 2) line[i]! += b; else if (filter === 3) line[i]! += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); line[i]! += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4, i = x * step;
      if (type === 3) { const k = line[i]!; data[o] = palette![k * 3]!; data[o + 1] = palette![k * 3 + 1]!; data[o + 2] = palette![k * 3 + 2]!; data[o + 3] = clear?.[k] ?? 255; }
      else if (type === 6 || type === 2) { data[o] = line[i]!; data[o + 1] = line[i + 1]!; data[o + 2] = line[i + 2]!; data[o + 3] = type === 6 ? line[i + 3]! : 255; }
      else { data[o] = data[o + 1] = data[o + 2] = line[i]!; data[o + 3] = type === 4 ? line[i + 1]! : 255; }
    }
    before = line as Uint8Array<ArrayBuffer>;
  }
  return { width, height, data };
}

export function cut({ width, data }: Pixels, x: number, y: number, size: number): Pixels {
  const out = new Uint8Array(size * size * 4);
  for (let r = 0; r < size; r++) out.set(data.subarray(((y + r) * width + x) * 4, ((y + r) * width + x + size) * 4), r * size * 4);
  return { width: size, height: size, data: out };
}

/** The same picture at a whole fraction of its size: every pixel the mean of those it stands for. */
export function shrink({ width, height, data }: Pixels, by: number): Pixels {
  const W = Math.floor(width / by), H = Math.floor(height / by), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) { const o = ((y * by + j) * width + x * by + i) * 4, q = data[o + 3]!; r += data[o]! * q; g += data[o + 1]! * q; b += data[o + 2]! * q; a += q; }
    const o = (y * W + x) * 4; if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; } out[o + 3] = a / (by * by);
  }
  return { width: W, height: H, data: out };
}

export async function encode({ width, height, data }: Pixels): Promise<Uint8Array> {
  const raw = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) { const to = y * (width * 4 + 1), from = y * width * 4; raw[to] = y ? 2 : 0; for (let i = 0; i < width * 4; i++) raw[to + 1 + i] = data[from + i]! - (y ? data[from + i - width * 4]! : 0); }
  const head = new Uint8Array(13), v = new DataView(head.buffer); v.setUint32(0, width); v.setUint32(4, height); head.set([8, 6, 0, 0, 0], 8);
  return join([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', await pipe(raw, new CompressionStream('deflate'))), chunk('IEND', new Uint8Array())]);
}
/** A picture of few colours: one number for each pixel, which says its place among `colours` (red, green, blue, and so on). */
export async function encodeIndexed(pixels: Uint8Array, width: number, height: number, colours: Uint8Array): Promise<Uint8Array> {
  const raw = new Uint8Array(height * (width + 1)); for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const head = new Uint8Array(13), v = new DataView(head.buffer); v.setUint32(0, width); v.setUint32(4, height); head.set([8, 3, 0, 0, 0], 8);
  return join([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('PLTE', colours), chunk('IDAT', await pipe(raw, new CompressionStream('deflate'))), chunk('IEND', new Uint8Array())]);
}
function join(parts: Uint8Array[]) { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(name: string, body: Uint8Array) {
  const out = new Uint8Array(body.length + 12), v = new DataView(out.buffer); v.setUint32(0, body.length); out.set([...name].map((c) => c.charCodeAt(0)), 4); out.set(body, 8);
  let c = 0xffffffff; for (let i = 4; i < body.length + 8; i++) c = TABLE[(c ^ out[i]!) & 255]! ^ (c >>> 8);
  v.setUint32(body.length + 8, (c ^ 0xffffffff) >>> 0); return out;
}
