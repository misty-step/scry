/** Just enough of protocol buffers to read and write Anki's small settings: fields by number, nested messages as bytes. */
export type Fields = Map<number, (number | Uint8Array)[]>;

export function fields(b: Uint8Array): Fields {
  const out: Fields = new Map(); let i = 0;
  const varint = () => { let v = 0, m = 1; for (let k = 0; k < 10; k++) { const x = b[i++]; if (x === undefined) throw new Error('short'); v += (x & 127) * m; if (x < 128) return v; m *= 128; } throw new Error('long'); };
  while (i < b.length) {
    const tag = varint(), n = Math.floor(tag / 8), kind = tag % 8; let v: number | Uint8Array;
    if (kind === 0) v = varint();
    else if (kind === 2) { const size = varint(); if (i + size > b.length) throw new Error('short'); v = b.subarray(i, i + size); i += size; }
    else if (kind === 5) { v = new DataView(b.buffer, b.byteOffset + i, 4).getFloat32(0, true); i += 4; }
    else if (kind === 1) { v = new DataView(b.buffer, b.byteOffset + i, 8).getFloat64(0, true); i += 8; }
    else throw new Error('kind ' + kind);
    const list = out.get(n); if (list) list.push(v); else out.set(n, [v]);
  }
  return out;
}
const text = new TextDecoder();
export const str = (f: Fields, n: number) => { const v = f.get(n)?.at(-1); return v instanceof Uint8Array ? text.decode(v) : ''; };
export const num = (f: Fields, n: number) => { const v = f.get(n)?.at(-1); return typeof v === 'number' ? v : 0; };
export const bin = (f: Fields, n: number) => { const v = f.get(n)?.at(-1); return v instanceof Uint8Array ? v : new Uint8Array(); };
export const many = (f: Fields, n: number) => (f.get(n) ?? []).filter((v) => v instanceof Uint8Array);
