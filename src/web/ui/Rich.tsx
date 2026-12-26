import { Fragment, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { bare, blocks, pieces, type Piece } from '../../shared/rich';
import s from './rich.module.css';

type Typeset = (tex: string, show: boolean) => string | null;
let typeset: Typeset | null = null, asked: Promise<void> | null = null;
const waiting = new Set<() => void>();
/** The first formula brings the code for formulas with it. Until it is here, and without a connection, a formula is plain characters. */
export const readyFormulas = (): Promise<void> => (asked ??= import('./formula').then((m) => { typeset = m.typeset; waiting.forEach((f) => f()); }, () => { asked = null; }));
/** For whoever measures a text: when its formulas have their size. At once when it has none. */
export const settled = async (text: string): Promise<void> => { if (/\$|\\[([]/.test(text)) { await readyFormulas(); await new Promise((r) => requestAnimationFrame(r)); } await document.fonts.ready; };
const subscribe = (f: () => void) => { waiting.add(f); void readyFormulas(); return () => { waiting.delete(f); }; };

function Formula({ tex, show = false }: { tex: string; show?: boolean }) {
  const set = useSyncExternalStore(subscribe, () => typeset), html = useMemo(() => set?.(tex, show) ?? null, [set, tex, show]), box = useRef<HTMLSpanElement>(null);
  // A formula wider than the screen is set smaller, down to a size that can still be read. After that it scrolls.
  useLayoutEffect(() => {
    const el = box.current, room = show ? el : el?.parentElement; if (!el || !room) return;
    const fit = () => { el.style.fontSize = ''; const need = Math.max(...Array.from(el.querySelectorAll<HTMLElement>('.base'), (b) => b.offsetWidth), show ? (el.querySelector<HTMLElement>('.katex-html')?.scrollWidth ?? 0) : 0); if (need > room.clientWidth && room.clientWidth) el.style.fontSize = `${Math.max(0.55, (room.clientWidth / need) * 0.985)}em`; };
    fit(); let wide = room.clientWidth; const watch = new ResizeObserver(() => { if (room.clientWidth !== wide) { wide = room.clientWidth; fit(); } }); watch.observe(room); void document.fonts.ready.then(fit);
    return () => watch.disconnect();
  }, [html, show]);
  return html ? <span ref={box} className={show ? s.show : s.math} dangerouslySetInnerHTML={{ __html: html }} /> : <span className={show ? s.show : undefined}>{bare(`$${tex}$`)}</span>;
}

/** One line of material, with its marks read (shared/rich.ts). Use it for every question, answer, option and claim. */
export const Rich = ({ text, noLinks }: { text: string; noLinks?: boolean }): ReactNode => <Pieces of={useMemo(() => pieces(text), [text])} noLinks={noLinks} />;
/** An ending written on its own, like -ing, never loses its hyphen at the end of a line. */
const whole = (text: string) => (text.includes('-') ? text.replace(/(?<![\p{L}\p{N}-])-(?=\p{L})/gu, '-\u2060') : text);
/** The same, already taken apart. */
export function Pieces({ of: all, noLinks }: { of: Piece[]; noLinks?: boolean }): ReactNode {
  if (all.every((p) => p.is === 'text')) return all.length ? whole(all.map((p) => p.text).join('')) : null;
  return all.map((p, k) => {
    switch (p.is) {
      case 'text': return <Fragment key={k}>{whole(p.text)}</Fragment>;
      case 'math': case 'show': return <Formula key={k} tex={p.text} show={p.is === 'show'} />;
      case 'code': return <code key={k} className={s.code}>{p.text}</code>;
      case 'em': return <em key={k}><Rich text={p.text} noLinks={noLinks} /></em>;
      case 'strong': return <strong key={k} className={s.strong}><Rich text={p.text} noLinks={noLinks} /></strong>;
      case 'ruby': return <ruby key={k} className={s.ruby}>{p.text}<rt>{p.over}</rt></ruby>;
      case 'link': return noLinks ? p.text : <a key={k} className={s.link} href={p.to} target="_blank" rel="noreferrer noopener">{p.text}</a>;
    }
  });
}

const plainLine = (text: string): ReactNode => <Rich text={text} />;
/** Longer material: a lesson, an explanation. Paragraphs, lists, tables, code. Type and size come from around it. `line` shows a line of it in its own way, for example while it is read aloud. */
export function Material({ text, className = '', line = plainLine }: { text: string; className?: string; line?: (text: string) => ReactNode }) {
  const all = useMemo(() => blocks(text), [text]);
  return <div className={`${s.material} ${className}`}>{all.map((b, k) => {
    switch (b.is) {
      case 'p': return <p key={k} dir="auto">{line(b.text)}</p>;
      case 'head': return <h3 key={k} dir="auto">{line(b.text)}</h3>;
      case 'quote': return <blockquote key={k} dir="auto">{line(b.text)}</blockquote>;
      case 'show': return <Formula key={k} tex={b.text} show />;
      case 'code': return <pre key={k} tabIndex={0}><code>{b.text}</code></pre>;
      case 'list': { const items = b.items.map((x, n) => <li key={n} dir="auto">{line(x)}</li>); return b.ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>; }
      case 'table': return <div key={k} className={s.wide} tabIndex={0}><table>
        {b.head.some(Boolean) && <thead><tr>{b.head.map((c, n) => <th key={n} scope="col"><Rich text={c} /></th>)}</tr></thead>}
        <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m} dir="auto"><Rich text={c} /></td>)}</tr>)}</tbody>
      </table></div>;
    }
  })}</div>;
}
