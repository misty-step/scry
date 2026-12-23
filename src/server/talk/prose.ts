/** Quotes and apostrophes as they are printed. Models write the straight ones. */
export const curly = (s: string) => s.replace(/(^|[\s([—–“])"/g, '$1“').replace(/"/g, '”').replace(/(^|[\s([—–“])'(?=\p{L})/gu, '$1‘').replace(/'/g, '’');

/** Takes out what a page would format and a person would not say: asterisks, headings, bullets. Works on words as they arrive. */
export class Prose {
  private held = '';
  private fresh = true;
  /** What can be shown of everything so far. A word is kept back until it is whole, and a new line until something is on it. */
  push(more: string): string {
    const all = this.held + more, whole = all.slice(0, Math.max(all.lastIndexOf(' '), all.lastIndexOf('\n')) + 1).replace(/\s*\n\s*$/, '');
    this.held = all.slice(whole.length); return this.clean(whole);
  }
  end(): string { const rest = this.clean(this.held); this.held = ''; return rest.trimEnd(); }
  private clean(s: string): string {
    if (!s) return '';
    const out = (this.fresh ? '\n' : '') + s, plain = out.replace(/(\n)[ \t]*(?:#{1,6}|[-*•])[ \t]+/g, '$1').replace(/\*\*|__|`/g, '').replace(/(^|\s)\*(?=\S)|(?<=\S)\*(?=\W|$)/g, '$1').replace(/\n{3,}/g, '\n\n');
    const show = curly(this.fresh ? plain.slice(1) : plain); this.fresh &&= !s.trim(); return show;
  }
}
