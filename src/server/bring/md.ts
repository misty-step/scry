/** Markdown as people write it in notes, turned into the little HTML the note converter reads. Whatever was typed as a tag is text here, never a tag. */
import { untex } from './tex.ts';

export const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** One run of words: emphasis goes, links keep their words, pictures keep their place. */
export function inline(s: string): string {
  const held: string[] = [], hold = (x: string) => `\ue100${held.push(x) - 1}\ue101`, picture = (src: string) => hold(`<img src="${escape(src.trim())}">`);
  let t = s.replace(/[\ue100\ue101]/g, '').replace(/`([^`\n]+)`/g, (_, c: string) => hold(escape(c))).replace(/\\([\\`*_{}[\]()#+.!|=~$<>-])/g, (_, c: string) => hold(escape(c)))
    .replace(/%%[\s\S]*?%%/g, '').replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, f: string) => picture(f)).replace(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (_, f: string) => picture(f))
    .replace(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi, (_, f: string) => picture(f)).replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, (_, n: string) => n.split('/').at(-1)!.replace(/#.*$/, '')).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\[\^[^\]]+\]/g, '')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, x: string) => hold(escape(untex(x).text))).replace(/(^|[^\w$])\$([^\s$](?:[^$\n]*[^\s$])?)\$(?![\w$])/g, (_, before: string, x: string) => before + hold(escape(untex(x).text)))
    .replace(/<\/?(b|i|em|strong|u|s|sub|sup|br|span|div|p|kbd|mark|small|details|summary)\b[^>]*>/gi, (tag) => (/^<(br|\/p|\/div)/i.test(tag) ? '\n' : ''));
  t = escape(t).replace(/(\*\*\*|\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2').replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2').replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2').replace(/~~([^~\n]+)~~/g, '$1');
  for (let k = 0; k < 3 && t.includes('\ue100'); k++) t = t.replace(/\ue100(\d+)\ue101/g, (_, n: string) => held[Number(n)] ?? ''); return t;
}
/** Paragraphs, lists and quotes. */
export function blocks(s: string): string {
  const out: string[] = []; let code = false;
  for (const raw of s.replace(/\r/g, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { code = !code; continue; } if (code) { out.push(`<pre>${escape(raw)}</pre>`); continue; }
    const l = raw.replace(/^\s*>\s?(\[![a-z]+\][+-]?)?\s*/i, ''), item = /^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ x]\]\s+)?(.*)$/i.exec(l), head = /^\s*#{1,6}\s+(.*?)\s*#*$/.exec(l);
    out.push(item ? `<li>${inline(item[1]!)}</li>` : head ? `<p>${inline(head[1]!)}</p>` : /^\s*([-*_]\s*){3,}$/.test(l) ? '' : /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l) ? '' : l.trim() ? inline(l.trim().replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' · ')) + '<br>' : '<p></p>');
  }
  return out.join('');
}
