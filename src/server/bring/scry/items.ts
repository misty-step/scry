import { Fault } from '../../env.ts';
import { join } from '../bytes.ts';

const QUOTE = 34, BACK = 92, OPEN = 123, LIST = 91, SHUT = 125, END = 93, LONGEST = 32 << 20;
/** The things in a JSON list one at a time, however long the list. The first `skip` go by unread. */
export async function* items(from: AsyncIterable<Uint8Array>, skip = 0): AsyncIterable<string> {
  const read = new TextDecoder(); let depth = 0, quoted = false, escaped = false, n = 0, size = 0; const held: Uint8Array[] = [];
  for await (const b of from) {
    let start = depth > 1 ? 0 : -1;
    for (let i = 0; i < b.length; i++) {
      const c = b[i]!;
      if (quoted) { if (escaped) escaped = false; else if (c === BACK) escaped = true; else if (c === QUOTE) quoted = false; continue; }
      if (c === QUOTE) quoted = true;
      else if (c === OPEN || c === LIST) { if (++depth === 2) start = i; }
      else if (c === SHUT || c === END) { if (--depth === 1) { if (++n > skip) { held.push(b.subarray(start, i + 1)); yield read.decode(join(held)); } held.length = 0; size = 0; start = -1; } else if (!depth) return; }
    }
    if (start >= 0 && n >= skip) { held.push(b.slice(start)); size += b.length - start; if (size > LONGEST) throw new Fault('too_much', 'One thing in that file is far larger than anything Scry writes.', 'Export it again, and send the new file.'); }
  }
}
