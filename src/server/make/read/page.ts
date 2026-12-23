/** Taking the article out of a web page, and the words out of a book's pages. Plain text with `## Heading` lines; nothing from the page is ever shown as HTML. */

export interface Node { tag: string; at: Record<string, string>; kids: (Node | string)[]; up: Node | null; /** How many it stands inside. */ deep: number }
export interface Page { title: string; author: string; text: string; /** The address it gives for itself. */ at: string }

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
/** Their content is not text to read. Skipped whole, so a stray "<" inside cannot confuse the rest. */
const RAW = new Set('script style noscript template svg iframe textarea select math canvas video audio object'.split(' '));
const BLOCK = new Set('address article aside blockquote body dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html li main nav ol p pre section table tbody td tfoot th thead tr ul'.split(' '));
/** What an opening tag closes when its author did not: `<li>` ends the `<li>` before it. */
const ENDS: Record<string, string[]> = { li: ['li'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], option: ['option'] };

const LATIN = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const NAMED: Record<string, string> = { ...Object.fromEntries(LATIN.map((n, i) => [n, String.fromCharCode(160 + i)])), amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', hellip: '…', bull: '•', prime: '′', Prime: '″', trade: '™', euro: '€', rarr: '→', larr: '←', minus: '−', infin: '∞', asymp: '≈', ne: '≠', le: '≤', ge: '≥', thinsp: ' ', ensp: ' ', emsp: ' ', zwj: '', zwnj: '', oelig: 'œ', OElig: 'Œ', scaron: 'š', Scaron: 'Š', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', omega: 'ω', Delta: 'Δ', Omega: 'Ω' };
export const decode = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z][a-z0-9]{1,8}));?/gi, (whole, d: string, h: string, name: string) => { if (name) return NAMED[name] ?? whole; const n = d ? Number(d) : Number.parseInt(h, 16); return n > 0 && n < 0x110000 && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : ''; });

/** Past this, what is opened inside goes beside. Some old pages never close a tag, and every step in is one more to climb out of. */
const DEEPEST = 250;
/** A forgiving tree. Runs once along the text, so a hostile page costs no more than a plain one of its size. */
export function parse(html: string): Node {
  const root: Node = { tag: '', at: {}, kids: [], up: null, deep: 0 }, lower = html.toLowerCase(); let here = root, i = 0;
  const text = (s: string) => { if (s) here.kids.push(decode(s)); };
  while (i < html.length) {
    const open = html.indexOf('<', i); if (open < 0) { text(html.slice(i)); break; }
    text(html.slice(i, open));
    if (html.startsWith('<!--', open)) { const end = html.indexOf('-->', open + 4); i = end < 0 ? html.length : end + 3; continue; }
    if (html[open + 1] === '!' || html[open + 1] === '?') { const end = html.indexOf('>', open); i = end < 0 ? html.length : end + 1; continue; }
    const name = /^<\/?([a-zA-Z][\w:-]*)/.exec(html.slice(open, open + 60)); if (!name) { text('<'); i = open + 1; continue; }
    const tag = name[1]!.toLowerCase(); let j = open + name[0].length, quote = '';
    while (j < html.length && (quote || html[j] !== '>')) { const c = html[j]!; if (quote) { if (c === quote) quote = ''; } else if ((c === '"' || c === "'") && html[j - 1] === '=') quote = c; j++; }
    const inside = html.slice(open + name[0].length, j); i = j + 1;
    if (html[open + 1] === '/') { for (let n: Node | null = here; n; n = n.up) if (n.tag === tag) { here = n.up ?? root; break; } continue; }
    if (tag === 'p' || (BLOCK.has(tag) && tag !== 'td' && tag !== 'th')) { let n: Node | null = here; while (n && !BLOCK.has(n.tag)) n = n.up; if (n?.tag === 'p') here = n.up ?? root; }
    if (ENDS[tag]) { let n: Node | null = here; while (n && !['table', 'ul', 'ol', 'dl', 'select'].includes(n.tag) && !ENDS[tag]!.includes(n.tag)) n = n.up; while (n && ENDS[tag]!.includes(n.tag)) { here = n.up ?? root; n = here; } }
    const at: Record<string, string> = {}; for (const m of inside.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) at[m[1]!.toLowerCase()] ??= decode(m[2] ?? m[3] ?? m[4] ?? '');
    const node: Node = { tag, at, kids: [], up: here, deep: here.deep + 1 };
    if (RAW.has(tag) && !inside.endsWith('/')) {
      const end = lower.indexOf('</' + tag, i), stop = end < 0 ? html.length : end;
      if (tag === 'script' && at.type === 'application/ld+json') { node.kids.push(html.slice(i, stop)); here.kids.push(node); }
      const close = html.indexOf('>', stop); i = close < 0 ? html.length : close + 1; continue;
    }
    here.kids.push(node); if (!VOID.has(tag) && !inside.endsWith('/') && node.deep < DEEPEST) here = node;
  }
  return root;
}

/** Everything inside, in the order it was written. */
export function* all(n: Node): Generator<Node> { const next = n.kids.toReversed(); for (let k = next.pop(); k !== undefined; k = next.pop()) { if (typeof k === 'string') continue; yield k; for (let i = k.kids.length; i--;) next.push(k.kids[i]!); } }
/** All its words as they stand, '' for nothing. */
export const raw = (n: Node | string | undefined): string => (n === undefined ? '' : typeof n === 'string' ? n : n.kids.map(raw).join(''));
const named = (n: Node) => `${n.at.class ?? ''} ${n.at.id ?? ''}`;

const JUNK = /\b(?:comments?|disqus|sidebar|side-bar|footer|masthead|menu|nav|navbar|navbox|breadcrumbs?|pagination|pager|related|recommend\w*|share|sharing|social|promo\w*|sponsor\w*|advert\w*|ad|ads|cookie\w*|consent|banner|popup|modal|subscribe|newsletter|signup|toolbar|toc|reflist|references|reference|mw-editsection|noprint|hatnote|metadata|infobox|sidebar|catlinks|printfooter|authority-control|skip-link|visually-hidden|sr-only|screen-reader-text)\b/i;
const SKIP = new Set(['nav', 'aside', 'footer', 'form', 'button', 'dialog', 'label', 'input']);
/** Class names say what something is for, but some sites wrap the whole article in one that sounds like junk, so long prose is kept whatever it is called. */
const drop = (n: Node) => SKIP.has(n.tag) || (n.tag === 'a' && /^#/.test(n.at.href ?? '') && /^\s*(?:skip|jump) to/i.test(raw(n))) || n.at.hidden !== undefined || n.at['aria-hidden'] === 'true' || /display:\s*none/.test(n.at.style ?? '') || ['navigation', 'banner', 'contentinfo', 'complementary', 'search'].includes(n.at.role ?? '') || (JUNK.test(named(n)) && !(prose(n) > 1500 && links(n) < 0.2));

const prose = (n: Node) => { let s = 0; for (const k of all(n)) if (k.tag === 'p') s += raw(k).length; return s; };
const links = (n: Node) => { let a = 0; for (const k of all(n)) if (k.tag === 'a') a += raw(k).length; return a / Math.max(1, raw(n).length); };

/** Words in reading order: headings marked, one line a line, a blank line between paragraphs, table cells side by side. */
export function words(n: Node, keep = false): string {
  // Only the end of it is ever looked at again, so what is before that is put away: a whole book can stand on one page.
  const done: string[] = []; let out = '';
  const line = () => { if (out && !out.endsWith('\n')) out += '\n'; }, gap = () => { line(); if (out && !out.endsWith('\n\n')) out += '\n'; };
  const walk = (n: Node | string, pre: boolean) => {
    if (out.length > 5000) { done.push(out.slice(0, -100)); out = out.slice(-100); }
    if (typeof n === 'string') { if (pre) { out += n; return; } const s = n.replace(/[\s\u00a0]+/g, ' '); out += /\s$/.test(out) || !out ? s.replace(/^ /, '') : s; return; }
    if (n.tag === 'script' || (!keep && drop(n))) return;
    const h = /^h([1-6])$/.exec(n.tag);
    if (n.tag === 'br') { out = out.replace(/ +$/, ''); out += '\n'; return; }
    if (h) { const s = raw(n).replace(/\s+/g, ' ').trim(); if (s) { gap(); out += `${Number(h[1]) <= 2 ? '##' : '###'} ${s}`; gap(); } return; }
    if (n.tag === 'td' || n.tag === 'th') { if (out && !out.endsWith('\n')) out = out.trimEnd() + ' | '; for (const k of n.kids) walk(k, false); return; }
    const para = ['p', 'blockquote', 'pre', 'ul', 'ol', 'table', 'dl', 'figure', 'section', 'article'].includes(n.tag), block = BLOCK.has(n.tag);
    if (para) gap(); else if (block) line();
    if (n.tag === 'li') out += '- ';
    for (const k of n.kids) walk(k, pre || n.tag === 'pre');
    if (para) gap(); else if (block) line();
  };
  walk(n, false); done.push(out);
  return done.join('').replace(/[ \t]+\n/g, '\n').replace(/^- *\n+(?=\S)/gm, '- ').replace(/\n{3,}/g, '\n\n').trim();
}

/** The part of the page someone came to read. */
function article(root: Node): Node {
  const nodes = [...all(root)], body = nodes.find((n) => n.tag === 'body') ?? root;
  const marked = nodes.filter((n) => n.tag === 'article' || n.tag === 'main' || n.at.role === 'main' || n.at.itemprop === 'articleBody' || n.at.id === 'mw-content-text' || /\b(?:article-body|article__body|post-content|entry-content|story-body)\b/i.test(named(n))).map((n) => ({ n, size: prose(n) })).filter((m) => m.size > 400);
  // The tightest marked part that still holds most of the prose.
  if (marked.length) { const most = Math.max(...marked.map((m) => m.size)); return marked.filter((m) => m.size > most * 0.75).sort((a, b) => raw(a.n).length - raw(b.n).length)[0]!.n; }
  const score = new Map<Node, number>(), add = (n: Node | null, v: number) => { if (n && n !== root) score.set(n, (score.get(n) ?? 0) + v); };
  for (const p of nodes) { if (!['p', 'pre', 'blockquote', 'td'].includes(p.tag)) continue; const t = raw(p).trim(); if (t.length < 25) continue; const v = 1 + (t.match(/[,，、]/g) ?? []).length + Math.min(3, t.length / 100); add(p.up, v); add(p.up?.up ?? null, v / 2); }
  const best = [...score].map(([n, v]) => [n, v * (1 - links(n)) * (JUNK.test(named(n)) ? 0.3 : 1)] as const).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 3 ? best[0] : body;
}

/** Where the article ends and its lists of links begin. */
const TAIL = /^###? (?:references|see also|external links|further reading|notes(?: and references)?|bibliography|sources|citations|footnotes|related (?:articles|stories|reading|content|posts)|more from .*|read more|referencias|véase también|enlaces externos|einzelnachweise|weblinks|siehe auch|notes et références|voir aussi|liens externes)$/gim;
const tidy = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
/** What a site shows instead of its page: a check for robots, a wall, or nothing. */
export const refused = (p: Page) => p.text.length < 1500 && /checking your browser|just a moment|are you (?:a )?(?:human|robot)|verify (?:that )?you|captcha|enable (?:javascript|cookies)|access (?:denied|to this page)|page (?:not found|(?:doesn['’]t|does not) exist)|\b(?:error )?40[34]\b|subscribe to (?:continue|read)|sign in to (?:continue|read)/i.test(`${p.title} ${p.text}`);

/** A page as something to learn from. */
export function readPage(html: string): Page {
  const root = parse(html), nodes = [...all(root)], meta = (...names: string[]) => { for (const name of names) { const m = nodes.find((n) => n.tag === 'meta' && (n.at.property === name || n.at.name === name) && n.at.content); if (m) return tidy(m.at.content); } return ''; };
  const data = nodes.filter((n) => n.tag === 'script').flatMap((n) => { try { const j = JSON.parse(raw(n)) as unknown; const list = Array.isArray(j) ? j : [j, ...((j as { '@graph'?: unknown[] })['@graph'] ?? [])]; return list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object'); } catch { return []; } });
  const part = article(root), heading = nodes.find((n) => n.tag === 'h1' && tidy(raw(n)).length > 1), whole = tidy(raw(nodes.find((n) => n.tag === 'title')));
  const site = meta('og:site_name'), top = heading ? tidy(raw(heading)) : '', shared = meta('og:title'), title = tidy((shared && !(top.length > 3 && shared.startsWith(top)) ? shared : top || whole).replace(site ? new RegExp(`\\s*[|–—-]\\s*${site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') : /$^/, ''));
  const by = data.map((d) => d.author).flatMap((a) => (Array.isArray(a) ? a : [a])).map((a) => (typeof a === 'string' ? a : (a as { name?: unknown } | undefined)?.name)).filter((a): a is string => typeof a === 'string' && !/^https?:/.test(a));
  const line = nodes.find((n) => n.at.rel === 'author' || n.at.itemprop === 'author' || /\b(?:byline|author-name|c-byline)\b/i.test(named(n)));
  const author = tidy(meta('author', 'article:author', 'parsely-author', 'dc.creator', 'citation_author').replace(/^https?:\S+$/, '') || [...new Set(by)].slice(0, 3).join(', ') || (line ? raw(line).replace(/^\s*(?:by|von|por|par)\s+/i, '') : '')).slice(0, 120) || site;
  let text = words(part); const tail = [...text.matchAll(TAIL)].find((m) => m.index > text.length * 0.4); if (tail) text = text.slice(0, tail.index).trim(); const full = data.map((d) => d.articleBody).find((b): b is string => typeof b === 'string');
  if (text.length < 600 && full && full.length > text.length) text = decode(full).trim();
  // Its name is kept beside it, so it is not also the heading that everything before the first real one stands under.
  const own = /^## (.+)\n+/.exec(text); if (own && [title, top].some((t) => t.toLowerCase() === own[1]!.toLowerCase())) text = text.slice(own[0].length);
  const self = nodes.find((n) => n.tag === 'link' && n.at.rel === 'canonical')?.at.href ?? meta('og:url'), host = (/^https?:\/\/([^/]+)/.exec(self)?.[1] ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  // "Tides | Britannica", on britannica.com: the name of the site says nothing about the page.
  const known = title.replace(/^Full text of "(.+)"$/, '$1').replace(/^(.{4,}?)\s+[|–—·•-]\s+([^|–—]{2,40})$/, (whole, name: string, last: string) => (host && host.includes(last.replace(/[^a-z0-9]/gi, '').toLowerCase() || '?') ? name : whole));
  return { at: self, title: known.slice(0, 200), author: /wikimedia/i.test(author) ? /[-–—] ([^-–—,]+?)(?:, .*)?$/.exec(whole)?.[1] ?? 'Wikipedia' : author, text };
}

/** Part of an address as its owner wrote it. One with a stray "%" in it stays as it is. */
export const unescaped = (part: string) => { try { return decodeURIComponent(part); } catch { return part; } };
/** Added to an address on the way here, and nothing to do with the page. */
const ADDED = /^(?:utm_\w+|fbclid|gclid|msclkid|mc_[ce]id|igshid|error|code|ref|ref_src|source|share|cookieConsent)$/i, site = (host: string) => host.replace(/^(?:www|m|en\.m)\./, '');
/** The address to keep: the page's own name for itself when that is on the same site, otherwise the one it was opened at, without what was added on the way. */
export function homeOf(page: Page, opened: string): string {
  const u = new URL(opened); try { const own = page.at ? new URL(page.at, u) : null; if (own && /^https?:$/.test(own.protocol) && site(own.hostname) === site(u.hostname) && (own.pathname.length > 1 || u.pathname.length <= 1)) return own.href; } catch { /* not an address */ }
  for (const k of [...u.searchParams.keys()]) if (ADDED.test(k)) u.searchParams.delete(k); return u.href;
}
