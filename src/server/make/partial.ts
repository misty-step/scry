/** Reads JSON while it is still being written: hands over each finished object of the first array called `list`, and the plain fields before it. */
export class Partial<T> {
  private text = '';
  private at = -1;
  private taken = 0;
  constructor(private list: string) {}
  /** Add more text, get back whatever objects just became complete. */
  push(more: string): T[] {
    this.text += more;
    if (this.at < 0) { const m = new RegExp(`"${this.list}"\\s*:\\s*\\[`).exec(this.text); if (!m) return []; this.at = m.index + m[0].length; }
    const out: T[] = []; let depth = 0, start = -1, quoted = false, i = this.at;
    for (; i < this.text.length; i++) {
      const c = this.text[i];
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
      if (c === '"') quoted = true;
      else if (c === '{') { if (!depth++) start = i; }
      else if (c === '}') { if (!--depth) { try { out.push(JSON.parse(this.text.slice(start, i + 1)) as T); this.taken++; } catch { /* not whole yet */ } this.at = i + 1; } }
      else if (c === ']' && !depth) break;
    }
    return out;
  }
  /** Fields written before the list. */
  head(): Record<string, unknown> { const cut = this.text.search(new RegExp(`,?\\s*"${this.list}"\\s*:`)); try { return cut > 0 ? (JSON.parse(this.text.slice(0, cut) + '}') as Record<string, unknown>) : {}; } catch { return {}; } }
  get count() { return this.taken; }
}
/** One text field of JSON that is still being written, once the field itself is whole. */
export function field(json: string, name: string): string { const m = new RegExp(`"${name}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(json); try { return m ? (JSON.parse(m[1]!) as string).trim() : ''; } catch { return ''; } }
