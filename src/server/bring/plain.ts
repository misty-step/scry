/**
 * Someone's HTML in, plain words out. Decks come from strangers: whatever a field or template holds, only text leaves this file.
 * Nothing here is ever given back to a page as HTML.
 */
import { lowered, raised, untex } from './tex.ts';

export interface Plain {
  text: string;
  /** Items of the lists in it, in order. */
  items: string[];
  /** File names. */ pictures: string[]; sounds: string[];
  /** Things that could not come along, by what they were. */ lost: Set<'script' | 'web' | 'formula'>;
}

const NAMED: Record<string, string> = Object.fromEntries('amp & lt < gt > quot " apos \' nbsp \u00a0 ensp \u2002 emsp \u2003 thinsp \u2009 zwnj \u200c zwj \u200d shy \u00ad ndash – mdash — lsquo ‘ rsquo ’ ldquo “ rdquo ” sbquo ‚ bdquo „ laquo « raquo » lsaquo ‹ rsaquo › hellip … bull • middot · deg ° plusmn ± times × divide ÷ minus − frac12 ½ frac14 ¼ frac34 ¾ sup1 ¹ sup2 ² sup3 ³ micro µ para ¶ sect § copy © reg ® trade ™ euro € pound £ yen ¥ cent ¢ larr ← uarr ↑ rarr → darr ↓ harr ↔ rArr ⇒ lArr ⇐ hArr ⇔ infin ∞ ne ≠ le ≤ ge ≥ asymp ≈ equiv ≡ sum ∑ prod ∏ int ∫ radic √ part ∂ nabla ∇ isin ∈ notin ∉ sub ⊂ sup ⊃ cup ∪ cap ∩ and ∧ or ∨ not ¬ forall ∀ exist ∃ empty ∅ prime ′ Prime ″ dagger † Dagger ‡ permil ‰ alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ omicron ο pi π rho ρ sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Phi Φ Psi Ψ Omega Ω agrave à aacute á acirc â atilde ã auml ä aring å aelig æ ccedil ç egrave è eacute é ecirc ê euml ë igrave ì iacute í icirc î iuml ï eth ð ntilde ñ ograve ò oacute ó ocirc ô otilde õ ouml ö oslash ø ugrave ù uacute ú ucirc û uuml ü yacute ý thorn þ yuml ÿ szlig ß Agrave À Aacute Á Acirc Â Atilde Ã Auml Ä Aring Å AElig Æ Ccedil Ç Egrave È Eacute É Ecirc Ê Euml Ë Iacute Í Icirc Î Ntilde Ñ Oacute Ó Ocirc Ô Ouml Ö Oslash Ø Uacute Ú Uuml Ü Yacute Ý iexcl ¡ iquest ¿ oelig œ OElig Œ scaron š Scaron Š'.split(' ').reduce<[string, string][]>((all, x, i, a) => (i % 2 ? all : [...all, [x, a[i + 1]!]]), []));
export const decode = (s: string) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,30});?/gi, (all, e: string) => {
  if (e[0] !== '#') return NAMED[e] ?? NAMED[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : '';
});

const BLOCK = /^(address|article|aside|center|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|header|hr|li|main|nav|ol|pre|section|summary|table|tbody|tfoot|thead|tr|ul)$/, APART = /^(p|h[1-6]|blockquote)$/;
const SILENT = /^(script|style|head|title|template|textarea|select|noscript|iframe|object|embed|svg|math|canvas|audio|video|rp)$/;
/** Marks that survive the journey: a picture's or sound's place, a list item, a blank to fill. Private characters are taken out of the input first, so nobody can forge one. */
const ITEM = '\ue010', RAISE = '\ue011', LOWER = '\ue012', END = '\ue013', LINE = '\ue014', PARA = '\ue015', INDENT = '\ue016';
export const BLANK = '\ue001', SHUT = '\ue002';
const FORGED = /[\ue010-\ue0ff]/g;
/** Enough for any note a person wrote. Past it a field is somebody's attempt to keep us busy. */
const MOST = 120_000, TAG = 20_000;

export function plain(html: string): Plain {
  const out: Plain = { text: '', items: [], pictures: [], sounds: [], lost: new Set() }; let s = html.replace(FORGED, '').replace(/\r\n?/g, '\n').replace(/\bsrc\s*=\s*(["']?)data:[^"'\s>]*\1/gi, 'src=""').slice(0, MOST);
  s = s.replace(/\[sound:([^\]\n]{1,400})\]/gi, (_, name: string) => { out.sounds.push(decode(name).normalize('NFC')); return ' '; }).replace(/\[anki:play:[^\]]*\]/gi, ' ');
  // Formulas first: inside one, "<" may be a sign and not a tag.
  const tex = (source: string) => { const t = untex(decode(source.replace(/<br\s*\/?>|<\/?(div|p)[^>]*>/gi, ' ').replace(/<[^>]*>/g, ''))); if (!t.whole) out.lost.add('formula'); return t.text.replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
  s = s.replace(/\[latex\]([\s\S]{0,4000}?)\[\/latex\]/gi, (_, x: string) => tex(x)).replace(/\[\$\$\]([\s\S]{0,4000}?)\[\/\$\$\]/g, (_, x: string) => tex(x)).replace(/\[\$\]([\s\S]{0,4000}?)\[\/\$\]/g, (_, x: string) => tex(x))
    .replace(/<anki-mathjax[^>]*>([\s\S]{0,4000}?)<\/anki-mathjax>/gi, (_, x: string) => tex(x)).replace(/\\\(([\s\S]{0,4000}?)\\\)/g, (_, x: string) => tex(x)).replace(/\\\[([\s\S]{0,4000}?)\\\]/g, (_, x: string) => tex(x));
  let text = '', i = 0, kept = 0, low: string | undefined; const quiet: string[] = [];                               // inside something that is not to be read
  const say = (t: string) => { if (!quiet.length) text += t; }, words = (t: string) => say(kept ? indented(t, /(^|[\n\ue014-\ue016])$/.test(text)) : t.replace(/[ \t]*\n[ \t]*/g, ' '));   // a line break in the source is only a space, except in code
  while (i < s.length) {
    const lt = s.indexOf('<', i); if (lt < 0) { words(decode(s.slice(i))); break; }
    if (lt > i) words(decode(s.slice(i, lt)));
    if (s.startsWith('<!--', lt)) { const end = s.indexOf('-->', lt + 4); i = end < 0 ? s.length : end + 3; continue; }
    const m = /^<(\/?)([a-z][a-z0-9:-]{0,40})/i.exec(s.slice(lt, lt + 50));
    if (!m) { if (/^<[!?]/.test(s.slice(lt, lt + 2))) { const end = s.indexOf('>', lt); i = end < 0 ? s.length : end + 1; } else { say('<'); i = lt + 1; } continue; }
    const end = closes(s, lt + m[0].length), tag = m[2]!.toLowerCase(), shut = m[1] === '/', inner = s.slice(lt + m[0].length, end); i = end + 1;
    if (quiet.length) {
      if (tag === quiet.at(-1)) { if (shut) quiet.pop(); else if (!/\/\s*$/.test(inner) && !/^(img|br|input|hr)$/.test(tag)) quiet.push(tag); }
      if (/^(script|style)$/.test(quiet[0] ?? '') && !shut) continue;
      if (tag !== 'img') continue;                                                          // a drawing may be wrapped in something odd; its picture still counts below
    }
    if (!shut && SILENT.test(tag)) {
      if (tag === 'script') out.lost.add('script'); if (tag === 'math') out.lost.add('formula'); if (/^(iframe|object|embed|video|audio)$/.test(tag)) out.lost.add('web');
      if (/^(script|style)$/.test(tag)) { const at = (low ??= s.toLowerCase()).indexOf('</' + tag, i); i = at < 0 ? s.length : Math.max(i, s.indexOf('>', at) + 1 || s.length); } else if (!/\/\s*$/.test(inner)) quiet.push(tag);
      continue;
    }
    if (!shut && /\bstyle\s*=\s*("[^"]*|'[^']*)display\s*:\s*none/i.test(inner) && !/^(img|br|input|hr)$/.test(tag)) { quiet.push(tag); continue; }
    if (tag === 'img') { const src = attribute(inner, 'src'); if (src && !quiet.length) { if (/^(https?:)?\/\//i.test(src)) out.lost.add('web'); else if (!/^[a-z][a-z0-9+.-]*:/i.test(src)) out.pictures.push(name(src)); } continue; }
    if (tag === 'pre') kept = Math.max(0, kept + (shut ? -1 : 1));
    if (tag === 'li' && !shut) say(LINE + ITEM); else if (tag === 'br') say('\n'); else if (APART.test(tag)) say(PARA); else if (BLOCK.test(tag)) say(LINE); else if (tag === 'td' || tag === 'th') { if (shut) say('  '); }
    else if (tag === 'sup') say(shut ? END : RAISE); else if (tag === 'sub') say(shut ? END : LOWER);
    else if (tag === 'rt') say(shut ? ')' : '(');
  }
  text = text.replace(/\ue011([^\ue011-\ue013]{0,40})\ue013/g, (_, t: string) => raised(t.trim())).replace(/\ue012([^\ue011-\ue013]{0,40})\ue013/g, (_, t: string) => lowered(t.trim())).replace(/[\ue011-\ue013]/g, '');
  text = text.replace(/[\n\ue014\ue015 \t\u00a0]*[\n\ue014\ue015][\n\ue014\ue015 \t\u00a0]*/g, (run) => (run.includes(PARA) || run.split('\n').length - 1 + (/[\ue014][\s\S]*\n/.test(run) ? 1 : 0) >= 2 ? '\n\n' : '\n'));
  const lines = text.replace(/[\u00a0\u2000-\u200a\t\f\v]/g, ' ').replace(/[\u200b\u2060\ufeff\u00ad]/g, '').replace(/[\0-\x08\x0e-\x1f\x7f]/g, '').split('\n').map((l) => l.replace(/ {2,}/g, (gap, at: number, all: string) => (at && all.slice(at).trim() ? (gap.length > 2 ? '  ' : ' ') : ' ')).trim());
  out.items = lines.filter((l) => l.startsWith(ITEM)).map((l) => l.slice(1).trim()).filter(Boolean);
  out.text = lines.map((l) => (l.startsWith(ITEM) ? (l.slice(1).trim() ? '• ' + l.slice(1).trim() : '') : l)).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n\n(?=• )/g, '\n').trim().replaceAll(INDENT, ' ');
  return out;
}

/** How far in a line of code begins is part of what it says. */
const indented = (t: string, begins: boolean) => t.replace(/\t/g, '    ').replace(/(^|\n)( +)/g, (all, line: string, gap: string) => (line || begins ? line + INDENT.repeat(gap.length) : all));

/** Where a tag ends: the first ">" outside quotes. An unfinished one swallows no more than it must. */
function closes(s: string, i: number): number { let q = ''; const far = Math.min(s.length, i + TAG); for (let k = i; k < far; k++) { const c = s[k]!; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") { if (s[k - 1] === '=' || /=\s*$/.test(s.slice(Math.max(i, k - 8), k))) q = c; } else if (c === '>') return k; } const end = s.indexOf('>', i); return end < 0 ? s.length : end; }
function attribute(inner: string, key: string): string { const m = new RegExp(`(?:^|[\\s"'/])${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(inner); return m ? decode(m[1] ?? m[2] ?? m[3] ?? '').trim() : ''; }
/** A media file's name as the package lists it. */
function name(src: string): string { let n = src; try { n = decodeURIComponent(src); } catch { /* a stray % */ } return n.replace(/^\.\//, '').normalize('NFC').slice(0, 400); }

/** Cut at a word, never in the middle of a character. */
export function clip(s: string, most: number): string {
  const line = s.replace(/\s+/g, ' ').trim(); if (line.length <= most) return line;
  const cut = [...line.slice(0, most)].slice(0, -1).join(''), at = cut.lastIndexOf(' '); return (at > most * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.–—-]+$/, '') + '…';
}
