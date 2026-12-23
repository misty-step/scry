import { useEffect, useMemo, useRef, useState, type PointerEvent as Pointer } from 'react';
import { createPortal } from 'react-dom';
import { away as awayFrom } from '../../../shared/earth';
import { toMap, toScreen } from '../../map/camera';
import { inksOf, isTouch, useMode } from '../../lib/look';
import { Button } from '../../ui/Button';
import { useKeys } from '../keys';
import { share, TRAVEL } from '../moment';
import { Board, type Edges } from '../place/board';
import { Chart, line } from '../place/chart';
import { groundOf, type Ground } from '../place/ground';
import { country } from '../place/stipple';
import s from '../study.module.css';
import { Done } from './Done';
import type { Kind } from './kind';
import c from './place.module.css';

type Point = [number, number];
/** How far above a finger the point of the pin floats, so that it can be seen. */
const LIFT = 46;

/** Point at it: on a map of the world or on a picture. Tap roughly and the map comes closer; then drag the pin, or tap somewhere better. */
export function Place({ body, it, v, told, aside }: Kind<'place'>) {
  const mode = useMode(), ink = v.step?.topic.ink, world = body.on === 'world', [tries, setTries] = useState(0), [ground, setGround] = useState<Ground | null>(null), [failed, setFailed] = useState(false), [set, setSet] = useState(false), [close, setClose] = useState(false);
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), photo = useRef<HTMLImageElement>(null), pinEl = useRef<HTMLButtonElement>(null), trueEl = useRef<HTMLSpanElement>(null), mineEl = useRef<HTMLSpanElement>(null), awayEl = useRef<HTMLElement>(null);
  const chart = useRef<Chart>(null), board = useRef<Board>(null), pin = useRef<Point | null>(null), latest = useRef({ told, ground }); latest.current = { told, ground };
  useEffect(() => { let live = true; setFailed(false); groundOf(body, mode).then((g) => { if (live) setGround(g); }, () => { if (live) setFailed(true); }); return () => { live = false; }; }, [body, mode, tries]);

  /** The turn of the world that is on screen: the map goes round, a point on it does not. */
  const near = ([x, y]: Point): Point => [latest.current.ground?.extent.round ? x + Math.round(chart.current!.view.x - x) : x, y];
  /** What lies on top moves with the map on every frame, outside React. */
  const settle = () => {
    const k = chart.current, g = latest.current.ground; if (!k || !g) return; const put = (el: HTMLElement | null, at: Point | null) => { if (el && at) { const [x, y] = toScreen(k.view, k.box, ...near(at)); el.style.transform = `translate(${x}px, ${y}px)`; } };
    put(pinEl.current, pin.current); put(mineEl.current, pin.current); put(trueEl.current, g.to(body.at));
    if (awayEl.current && pin.current) {
      // The distance stands on the line if the line is long enough for it, and under it if not.
      const [ax, ay] = toScreen(k.view, k.box, ...near(pin.current)), [bx, by] = toScreen(k.view, k.box, ...near(g.to(body.at))), on = Math.abs(ax - bx) > 150 || Math.abs(ay - by) > 80;
      awayEl.current.style.transform = `translate(${(ax + bx) / 2}px, ${on ? (ay + by) / 2 : Math.max(ay, by) + 24}px) translate(-50%, -50%)`;
    }
    if (photo.current) { const [x, y] = toScreen(k.view, k.box, 0, 0); photo.current.style.transform = `translate(${x}px, ${y}px) scale(${k.view.scale / 1000})`; }
    const is = !!board.current && k.view.scale > board.current.whole().scale * 1.25; setClose((was) => (was === is ? was : is));
  };
  useEffect(() => {
    if (!ground) return;
    // A map runs on under the fades at its edges. A picture seen whole stands clear of them.
    const el = host.current!, edges = (): Edges => { const p = getComputedStyle(el); return [parseFloat(p.paddingTop), parseFloat(p.paddingRight), parseFloat(p.paddingBottom), parseFloat(p.paddingLeft)]; }; let clear = edges();
    const k = (chart.current = new Chart(canvas.current!, (ms) => board.current?.step(ms) ?? false, settle, () => { clear = edges(); const b = board.current; if (b && !latest.current.told) k.look(pin.current ? b.within(k.view) : b.whole()); }));
    const b = (board.current = new Board(el, ground.extent, { view: () => k.view, box: () => k.box, look: (to) => k.look(to), clear: ground.outline ? undefined : () => clear, tap: (x, y) => { if (!latest.current.told) drop([x, y]); } }));
    k.look(b.whole()); k.show(ground);
    return () => { b.stop(); k.stop(); chart.current = board.current = null; };
  }, [ground]);
  useEffect(() => { chart.current?.colour(inksOf(ink)); }, [mode, ink, ground]);

  /** Put the pin there, and come close enough that the accepted area is wider than a fingertip. */
  const drop = ([x, y]: Point) => {
    const k = chart.current!, b = board.current!, e = ground!.extent, at = (pin.current = [e.round ? x : Math.min(1, Math.max(0, x)), Math.min(e.y1, Math.max(e.y0, y))] as Point), need = Math.min((isTouch() ? 30 : 20) / ground!.reach(body.within, at), b.whole().scale * e.most); setSet(true);
    if (k.view.scale > need * 0.7) { k.wake(); return; }
    // Where they tapped stays near where they tapped, a little nearer the middle.
    const [sx, sy] = toScreen(k.view, k.box, ...near(at)), to = near(at), put = (p: number, room: number) => p + (room / 2 - p) * 0.55 - room / 2; b.fly({ x: to[0] - put(sx, k.box.w) / need, y: to[1] - put(sy, k.box.h) / need, scale: need });
  };
  const grab = (e: Pointer<HTMLButtonElement>) => {
    if (e.button || told) return; const el = e.currentTarget, k = chart.current!, r = host.current!.getBoundingClientRect(), tip = toScreen(k.view, k.box, ...near(pin.current!)), from: Point = [tip[0] - (e.clientX - r.left), tip[1] - (e.clientY - r.top)], lift = e.pointerType !== 'mouse', id = e.pointerId, began = e.timeStamp, inside = (p: number, room: number) => Math.min(room - 4, Math.max(4, p));
    el.setPointerCapture(id); el.dataset.held = '';
    const move = (m: PointerEvent) => { if (m.pointerId !== id) return; const q = lift ? 1 - (1 - Math.min(1, (m.timeStamp - began) / 160)) ** 3 : 0; pin.current = toMap(k.view, k.box, inside(m.clientX - r.left + from[0] * (1 - q), k.box.w), inside(m.clientY - r.top + from[1] + (-LIFT - from[1]) * q, k.box.h)); k.wake(); };
    const up = (m: PointerEvent) => { if (m.pointerId !== id) return; delete el.dataset.held; el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); drop(pin.current!); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const nudge = (dx: number, dy: number) => () => {
    const k = chart.current; if (!k) return; if (!pin.current) { drop([k.view.x, k.view.y]); return; }
    const { x0, y0, x1, y1, round } = ground!.extent, [x, y] = near(pin.current); pin.current = [round ? x + dx / k.view.scale : Math.min(x1, Math.max(x0, x + dx / k.view.scale)), Math.min(y1, Math.max(y0, y + dy / k.view.scale))]; k.wake();
    const [px, py] = toScreen(k.view, k.box, ...pin.current); if (px < 40 || py < 60 || px > k.box.w - 40 || py > k.box.h - 40) board.current!.fly({ ...k.view, x: pin.current[0], y: pin.current[1] }, 200);
  };
  const whole = () => { const b = board.current; if (b) b.fly({ ...b.whole(), x: ground!.extent.round ? Math.round(chart.current!.view.x - 0.5) + 0.5 : b.whole().x }); }, zoom = (by: number) => () => board.current?.zoom(by);
  useKeys(told || !ground ? {} : { ArrowLeft: nudge(-7, 0), ArrowRight: nudge(7, 0), ArrowUp: nudge(0, -7), ArrowDown: nudge(0, 7), '+': zoom(1.6), '=': zoom(1.6), '-': zoom(1 / 1.6), Escape: close ? whole : undefined });

  // Afterwards the country and the accepted area gather in the topic's colour, and a few grains lead from their pin to the place.
  const theirs = told?.reply.pick?.length === 2 ? (told.reply.pick as Point) : null, mine = useMemo(() => (ground && theirs ? ground.to(theirs) : null), [ground, told?.key]);
  const off = theirs && world ? awayFrom(body, theirs) : 0, away = off ? `${(off < 100 ? Math.max(1, Math.round(off)) : Math.round(off / 10) * 10).toLocaleString('en-US')} km away` : '';
  useEffect(() => {
    const k = chart.current, b = board.current; if (!told || !ground || !k || !b) return; k.measure(); const spot = near(ground.to(body.at)), r = ground.reach(body.within, spot), round = !!ground.extent.round;
    // The short way round the world.
    if (mine) pin.current = round ? [mine[0] + Math.round(spot[0] - mine[0]), mine[1]] : mine; const at = mine ? pin.current! : spot, half = (a: number, z: number, room: number, least: number) => Math.max(Math.abs(a - z) / 2 + r * 0.3, r * room, least);
    const both = Math.min((k.box.w - 72) / 2 / half(at[0], spot[0], 2.1, round ? 0.028 : 0), (k.box.h - 104) / 2 / half(at[1], spot[1], 1.7, round ? 0.02 : 0));
    // A map comes closer to the two of them. A picture is seen whole, unless the place would be too small to see.
    const scale = round ? both : Math.max(b.whole().scale, Math.min(both, 28 / r)), to = b.within({ x: (at[0] + spot[0]) / 2, y: (at[1] + spot[1]) / 2 - 14 / scale, scale });
    const count = Math.max(24, Math.round((2 * Math.PI * r * to.scale) / 7)), ring = body.land ? [] : [body.at, ...(body.along ?? [])].flatMap((p) => { const [x, y] = near(ground.to(p)), r = ground.reach(body.within, [x, y]); return Array.from({ length: count }, (_, i): Point => [x + r * Math.cos((i / count) * 2 * Math.PI), y + r * ground.tall * Math.sin((i / count) * 2 * Math.PI)]); });
    const long = Math.hypot(at[0] - spot[0], at[1] - spot[1]) * to.scale, trail: Point[] = []; for (let d = 14; d < long - 12; d += 7) trail.push([at[0] + ((spot[0] - at[0]) * d) / long, at[1] + ((spot[1] - at[1]) * d) / long]);
    const land = ground.outline && country(ground.outline, body.shape, ground.to(body.at), to, k.box);
    k.light([...(land ? [{ set: land, size: 2.5, share: 0.45 + 0.55 * share(told.judged, v.step), turn: Math.round(spot[0] - ground.to(body.at)[0]) }] : []), ...[line(ring, [0.35, 1]), line(trail, [0.35, 0])].map((set) => ({ set, size: 2.4, share: 1, rim: !!ground.photo }))], TRAVEL[told.judged.outcome]); b.fly(to, 760);
  }, [told?.key, ground]);

  return <>
    <div ref={host} data-board data-picture={(ground && !ground.outline) || undefined} className={c.board} role="img" aria-label={told ? [body.name, away && `Your pin is ${away}`].filter(Boolean).join('. ') : `${world ? 'A map of the world' : 'A picture'}. The arrow keys move the pin, plus and minus come closer and go back.`}>
      {ground?.photo && <img ref={photo} src={ground.photo} alt="" className={c.photo} style={{ height: 1000 * ground.tall }} />}
      <canvas ref={canvas} className={c.canvas} />
      {!told && <button ref={pinEl} type="button" tabIndex={-1} hidden={!set} className={c.pin} aria-label="Your pin" onPointerDown={grab}><i /></button>}
      {told && mine && <span ref={mineEl} className={c.mark}><i className={s.dot} data-hollow /></span>}
      {told && ground && <span ref={trueEl} className={c.mark}><i className={s.dot} /></span>}
      {told && mine && away && <b ref={awayEl} className={c.away}>{away}</b>}
      {failed && <p className={c.failed}>{!navigator.onLine ? 'This map is not on this device yet.' : 'The map did not load.'}<Button size="small" onClick={() => setTries((n) => n + 1)}>Try again</Button></p>}
    </div>
    {!told && aside && close && createPortal(<Button look="bare" size="small" onClick={whole}>{world ? 'Whole map' : 'Whole picture'}</Button>, aside)}
    {!told && <Done ready={set} send={() => it.answer({ how: 'pointed', pick: ground!.from(pin.current!), text: ground!.says(pin.current!) })} />}
  </>;
}
