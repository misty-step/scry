import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { call, now, Problem, type Out } from '../lib/api';
import { client, tellProblem, useMe } from '../lib/data';
import { isStill } from '../study/keys';
import { Button, IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { Frame, Gone } from './Frame';
import { useKept } from './kept';
import { apart, draft, partOf, topicsOf, Twin, whole, type Named, type Part } from './twin';
import s from './declaration.module.css';

type Plan = Out<'plan'>;
const failed = (e: unknown) => (e instanceof Problem && e.code === 'offline' ? toast({ say: 'You are offline. What you wrote is kept here.', bad: true }) : tellProblem(e));
/** What stands in an empty document, as an example of how one is written. */
const example = () => { const d = new Date(now()); return `# Thunderstorms\nby: 1 ${new Date(d.getFullYear(), d.getMonth() + 3, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}\n\n- [ ] What thunder is\n- [ ] Why some lightning never reaches the ground`; };
const ALL = { peek: true } as const;

/** Everything you want to know, as a document you can edit. */
export function Declaration() {
  const { data, error, offline } = useKept('declaration', ALL), who = useMe().data?.email;
  if (!data || !who) return error || offline ? <Gone what="document" error={error} /> : <Frame home="/library" wide ready={false} />;
  return <Paper key={who} who={who} pulled={data.markdown} />;
}

function Paper({ who, pulled }: { who: string; pulled: string }) {
  const box = useRef<HTMLTextAreaElement>(null), back = useRef<HTMLDivElement>(null), twin = useRef<Twin>(null), on = useRef({ body: '', foot: '' }), pause = useRef(0), full = useRef(false), part = useRef<Part>({ from: 0, before: '', body: '', after: '', topic: -1 });
  const [changed, setChanged] = useState(false), [plain, setPlain] = useState(false), [topics, setTopics] = useState<Named[]>([]), [one, setOne] = useState(-1), [names, setNames] = useState(false), [plan, setPlan] = useState<Plan | null>(null), [busy, setBusy] = useState(false), [ask, setAsk] = useState('');

  // ── The words in the box ──
  /** All of the document, of which the box may hold one topic. */
  const all = () => part.current.before + box.current!.value + part.current.after;
  const keep = () => { clearTimeout(pause.current); if (!box.current) return; const body = all(); if (body === on.current.body) { draft.drop(); full.current = false; } else full.current = !draft.keep({ who, body, foot: on.current.foot }); };
  const rest = () => { keep(); twin.current!.rest(); setTopics(topicsOf(all())); };
  const written = () => { twin.current!.set(box.current!.value); setPlain(twin.current!.plain); setChanged(all() !== on.current.body); clearTimeout(pause.current); pause.current = window.setTimeout(rest, 400); };
  /** Have the box hold this text, or the topic at this line of it. */
  const show = (body: string, line: number, names = topicsOf(body)) => { const p = part.current = partOf(body, names, line); box.current!.value = p.body; twin.current!.set(p.body); setPlain(twin.current!.plain); setTopics(names); setOne(p.topic); };
  /** Put a whole text there, written on this version of everything. They stay at the topic they were at. */
  const put = (body: string, version: { body: string; foot: string }) => { const n = part.current.topic, at = topics[n]?.name, names = topicsOf(body); on.current = version; twin.current!.from(version.body); show(body, n < 0 ? 0 : ((names.find((t) => t.name === at) ?? names[n])?.line ?? 0), names); setChanged(body !== version.body); };
  useLayoutEffect(() => {
    twin.current ??= new Twin(back.current!, box.current!); const fresh = apart(pulled), held = draft.read(who), typed = all();
    // What someone is writing is never replaced. It stays on the version it was begun on, and Scry sees what others changed since.
    if (typed !== on.current.body) return;
    if (held && held.body !== fresh.body) { put(held.body, { ...fresh, foot: held.foot }); toast({ say: 'Your changes are still here.', act: { label: 'Start over', run: over } }); } else { draft.drop(); if (typed !== fresh.body) put(fresh.body, fresh); else on.current = fresh; }
  }, [pulled]);
  useEffect(() => {
    let wide = box.current!.clientWidth; const measure = () => { if (!box.current) return; twin.current!.fit(); setPlain(twin.current!.plain); }, size = () => { if (box.current && box.current.clientWidth !== wide) { wide = box.current.clientWidth; measure(); } }, leave = (e: BeforeUnloadEvent) => { keep(); if (full.current) e.preventDefault(); };
    addEventListener('pagehide', keep); document.addEventListener('visibilitychange', keep); addEventListener('beforeunload', leave); addEventListener('resize', size); document.fonts.addEventListener('loadingdone', measure);
    return () => { keep(); removeEventListener('pagehide', keep); document.removeEventListener('visibilitychange', keep); removeEventListener('beforeunload', leave); removeEventListener('resize', size); document.fonts.removeEventListener('loadingdone', measure); };
  }, []);
  const over = () => { if (!box.current) return; const typed = all(), was = on.current; draft.drop(); put(apart(pulled).body, apart(pulled)); toast({ say: 'Your changes are gone.', act: { label: 'Undo', run: () => { if (box.current) { put(typed, was); keep(); } } } }); };

  // ── What it would change ──
  const see = async () => {
    if (busy || all() === on.current.body) return; keep(); setBusy(true); setAsk('');
    try { const p = await call('plan', { markdown: whole(all(), on.current.foot) }); if (p.changes.length || p.problems.length) setPlan(p); else toast({ say: 'That changes nothing.' }); } catch (e) { failed(e); } finally { setBusy(false); }
  };
  /** The document as it is now, with IDs for what is new. Until it is here nothing can be typed, or a new idea would be added twice. */
  const pull = async (body?: string) => {
    try { const { markdown } = await call('declaration', ALL), fresh = apart(markdown); if (box.current) put(body ?? fresh.body, fresh); client.setQueryData(['declaration', ALL], { markdown }); if (body) keep(); } catch { if (!body) on.current = { body: box.current ? all() : '', foot: '' }; void client.resetQueries({ queryKey: ['declaration'] }); }
    void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'declaration' });
  };
  const apply = async (sure: boolean) => {
    const body = all(); setBusy(true);
    try {
      const out = await call('apply', { markdown: whole(body, on.current.foot), sure }), more = out.doubts.find((d) => !d.idea)?.say; draft.drop(); await pull(); setPlan(null); setAsk('');
      toast({ say: [`${out.say}.`, more].filter(Boolean).join(' '), ...(out.did.event ? { act: { label: 'Undo', run: () => void undo(out.did.event, body) } } : {}) });
    } catch (e) { if (e instanceof Problem && e.code === 'clash') setAsk(e.message.replace(/, because .*$/, '.')); else failed(e); } finally { setBusy(false); }
  };
  /** Everything is as it was, and what they wrote is still in the box. */
  const undo = async (event: number, body: string) => { setBusy(true); try { await call('undo', { event }); await pull(body); } catch (e) { tellProblem(e); } finally { setBusy(false); } };

  // ── Getting about ──
  const go = (line: number, choose: boolean) => {
    const p = part.current, el = box.current!, turn = p.topic >= 0 && (line < p.from || line >= p.from + el.value.split('\n').length); if (turn) show(all(), line); line -= part.current.from;
    const lines = el.value.split('\n'), from = lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0), at = twin.current!.place(line);
    if (choose || !at) { el.setSelectionRange(from, from + (lines[line]?.length ?? 0)); el.blur(); el.focus({ preventScroll: !!at }); }
    if (at) scrollTo({ top: scrollY + at.top - (choose ? innerHeight * 0.3 : 84), behavior: turn || isStill() ? 'auto' : 'smooth' });
  };
  /** A name on a line of its own is enough: Scry writes the rest. */
  const add = () => { const el = box.current!; if (part.current.after) show(all(), Infinity); el.focus({ preventScroll: true }); el.setSelectionRange(el.value.trimEnd().length, el.value.length); const words = `${el.value.trim() ? '\n\n' : ''}# `; if (!document.execCommand('insertText', false, words)) { el.setRangeText(words, el.selectionStart, el.selectionEnd, 'end'); written(); } scrollTo({ top: document.documentElement.scrollHeight }); };
  const copy = () => void navigator.clipboard.writeText(whole(all(), on.current.foot)).then(() => toast({ say: 'Copied.' }), () => toast({ say: 'This browser did not allow copying.', bad: true }));
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void see(); } }, soon = (f: () => void) => () => { setTimeout(f, 40); };

  return <Frame home="/library" wide box={changed ? <div className={s.see}><Button look="main" wide busy={busy && !plan} onClick={() => void see()}>See what changes</Button></div> : undefined}
    end={<>{one >= 0 && <span className={s.find}><IconButton icon="search" label="Go to a topic" onClick={() => setNames(true)} /></span>}<Menu items={[topics.length > 2 && one < 0 && !matchMedia('(min-width: 900px)').matches && { label: 'Go to a topic', icon: 'search', run: () => setNames(true) }, { label: 'Add a topic', icon: 'add', run: soon(add) }, { label: 'Copy all', icon: 'copy', run: copy }, changed && { label: 'Start over', icon: 'undo', run: over, apart: true }]}><IconButton icon="more" label="More" /></Menu></>}>
    <h1 className="sr">Everything as text</h1>
    <div className={s.desk}>
      <Outline topics={topics} one={one} onGo={(line) => go(line, false)} top={(line) => twin.current?.place(line)?.top ?? Infinity} />
      <div className={s.paper} data-plain={plain || undefined}>
        <div ref={back} className={s.twin} aria-hidden />
        <textarea ref={box} className={s.box} aria-label="Everything as text" spellCheck={false} autoCapitalize="off" readOnly={busy} placeholder={example()} onInput={written} onKeyDown={keys} />
      </div>
      {one >= 0 && <nav className={s.pages} aria-label="Other topics">{([[one - 1, 'back'], [one + 1, 'forward']] as const).map(([n, icon]) => (topics[n] ? <button key={icon} type="button" data-to={icon} onClick={() => go(topics[n]!.line, false)}><Icon name={icon} size={20} /><span>{topics[n]!.name}</span></button> : <span key={icon} />))}</nav>}
    </div>
    <Sheet open={names} onClose={() => setNames(false)} title="Go to a topic"><Names className={s.names} topics={topics} here={one} onGo={(line) => { setNames(false); soon(() => go(line, false))(); }} /></Sheet>
    <Sheet open={!!plan} onClose={() => { setPlan(null); setAsk(''); }} title={plan ? titleOf(plan) : ''}>{plan && <Changes plan={plan} ask={ask} busy={busy} onApply={() => void apply(!!ask)} onGo={(line) => { setPlan(null); soon(() => go(line - 1, true))(); }} />}</Sheet>
  </Frame>;
}

const stops = (p: Plan) => p.problems.filter((x) => x.stops);
function titleOf(p: Plan) { const n = stops(p).length; return n ? (n === 1 ? 'One line to fix first' : `${n} lines to fix first`) : p.changes.length ? p.say.replace(/\. \d+ lines? to look at$/, '').replace(/\b1 /g, 'one ').replace(/^one/, 'One') : 'Nothing changes'; }

/** What will happen, a sentence for each thing. A line that is in the way comes first. */
function Changes({ plan, ask, busy, onApply, onGo }: { plan: Plan; /** Said when it would put a lot away. */ ask: string; busy: boolean; onApply(): void; onGo(line: number): void }) {
  const wrong = stops(plan), left = plan.problems.filter((x) => !x.stops), shown = plan.changes.slice(0, 200), more = plan.changes.length - shown.length;
  const at = (key: number, line: number, say: string) => <li key={key}>{line > 0 ? <button type="button" onClick={() => onGo(line)}>{say}</button> : <p>{say}</p>}</li>;
  if (wrong.length) return <div className={s.plan}><ul>{wrong.map((x, n) => at(n, x.line, x.say))}</ul><div className={s.act}><Button look="main" wide onClick={() => onGo(wrong[0]!.line)}>Go there</Button></div></div>;
  return <div className={s.plan}>
    {plan.changes.length > 0 && <ul>{shown.map((c, n) => at(n, c.line, c.say))}{more > 0 && <li><p>And {more.toLocaleString()} more.</p></li>}</ul>}
    {left.length > 0 && <>{plan.changes.length > 0 && <h3>Left as it is</h3>}<ul>{left.map((x, n) => at(n, x.line, x.say))}</ul></>}
    {plan.changes.length > 0 && <div className={s.act}>{ask && <p role="alert">{ask}</p>}<Button look="main" wide busy={busy} onClick={onApply}>{ask ? 'Put them away' : 'Apply'}</Button></div>}
  </div>;
}

const Names = ({ topics, here = -1, onGo, className, words }: { topics: Named[]; here?: number; onGo(line: number): void; className?: string; words?: Ref<HTMLElement> }) =>
  <nav ref={words} className={className} aria-label="Topics">{topics.map((t, n) => <button key={n} type="button" aria-current={n === here ? 'true' : undefined} onClick={() => onGo(t.line)}>{t.name || 'No name'}</button>)}</nav>;

/** On a desktop, the topics by name beside a long document. The one being read is dark. */
function Outline({ topics, one, onGo, top }: { topics: Named[]; /** The only one that is shown, or -1. */ one: number; onGo(line: number): void; top(line: number): number }) {
  const [near, setHere] = useState(0), here = one < 0 ? near : one, list = useRef<HTMLElement>(null);
  useEffect(() => {
    if (one >= 0) return; let frame = 0; const look = () => { frame = 0; if (!list.current?.offsetParent) return; let a = 0, b = topics.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (top(topics[m]!.line) < innerHeight * 0.3) a = m; else b = m - 1; } setHere(a); }, on = () => { frame ||= requestAnimationFrame(look); };
    look(); addEventListener('scroll', on, { passive: true }); return () => { removeEventListener('scroll', on); cancelAnimationFrame(frame); };
  }, [topics, one]);
  useEffect(() => { const el = list.current, b = el?.querySelector<HTMLElement>('[aria-current]'); if (el && b) { if (b.offsetTop < el.scrollTop + 40) el.scrollTop = b.offsetTop - 80; else if (b.offsetTop + b.offsetHeight > el.scrollTop + el.clientHeight - 40) el.scrollTop = b.offsetTop - el.clientHeight + 120; } }, [here]);
  return topics.length < 3 ? <span /> : <Names words={list} className={s.outline} topics={topics} here={here} onGo={onGo} />;
}
