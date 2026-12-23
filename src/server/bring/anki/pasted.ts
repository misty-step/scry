/** Pictures pasted into a note's own text, spelled out in letters, instead of being kept beside it. They become files like the others. */
import { hex } from '../bytes.ts';
import { shows, sniff } from '../file.ts';
import type { Media } from '../pictures.ts';

const PASTED = /\bsrc\s*=\s*(?:"\s*data:([^,"]{0,200}),([^"]*)"|'\s*data:([^,']{0,200}),([^']*)'|data:([^,\s"'>]{0,200}),([^\s"'>]*))/gi;
/** The fields with a name where each picture was. `found` gains the pictures by that name; `odd` is told of what is no picture. */
export async function unpaste(fields: string[], found: Map<string, Media>, odd: (type: string) => void): Promise<string[]> {
  if (!fields.some((f) => f.includes('data:'))) return fields;
  return Promise.all(fields.map(async (field) => {
    const names: string[] = [];
    for (const m of field.matchAll(PASTED)) {
      const how = m[1] ?? m[3] ?? m[5] ?? '', bytes = /;\s*base64\s*$/i.test(how) ? letters(m[2] ?? m[4] ?? m[6] ?? '') : null, type = bytes ? sniff(bytes) : '';
      if (!bytes || !shows(type)) { odd(how.split(';')[0]!); names.push(''); continue; }
      const mark = hex(new Uint8Array(await crypto.subtle.digest('SHA-1', bytes as BufferSource))), name = `pasted-${mark.slice(0, 12)}.${type.split('/')[1]}`;
      found.set(name, { name, size: bytes.length, packed: bytes.length, mark, bytes: async () => bytes, here: bytes }); names.push(name);
    }
    let i = 0; return field.replace(PASTED, () => { const name = names[i++]; return name ? `src="${name}"` : 'src=""'; });
  }));
}
function letters(text: string): Uint8Array | null { try { return Uint8Array.from(atob(text.replace(/%([0-9a-f]{2})/gi, (_, x: string) => String.fromCharCode(parseInt(x, 16))).replace(/\s+/g, '')), (c) => c.charCodeAt(0)); } catch { return null; } }
