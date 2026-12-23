import type { Calibration } from '../../shared/types';
import { useGet } from '../lib/data';
import { Page } from '../ui/Page';
import s from './predictions.module.css';

type Bin = Pick<Calibration['bins'][number], 'expected' | 'actual' | 'n'>;
/** Fewer answers than this say more about luck than about the predictions. */
const ENOUGH = 40, W = 56, H = 280, MOST = 1100;
const share = (x: number) => `${Math.round(x * 100)}%`;

/** At most five columns, however finely the answers were counted. What is left empty is not shown. */
function columns(bins: Calibration['bins']): Bin[] {
  return [[0, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1.01]].flatMap(([from, to]) => {
    const mine = bins.filter((b) => b.n && b.expected >= from! && b.expected < to!), n = mine.reduce((t, b) => t + b.n, 0), mean = (k: 'expected' | 'actual') => mine.reduce((t, b) => t + b[k] * b.n, 0) / n;
    return n ? [{ n, expected: mean('expected'), actual: mean('actual') }] : [];
  });
}
/** Always the same scatter for the same grain. */
const nudge = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) - 0.5; };
/** A full column is every answer. The ones they had lie at the bottom, so where the black ends is the share they remembered. */
function grains(n: number) {
  const all = Math.min(n, MOST), across = Math.max(1, Math.round(W / Math.sqrt((W * H) / all))), rows = Math.ceil(all / across), dx = W / across, dy = H / rows, r = Math.min(2.6, Math.max(1.1, Math.min(dx, dy) * 0.36));
  return Array.from({ length: all }, (_, k) => { const row = Math.floor(k / across), last = row === rows - 1 ? all - row * across : across, x = (k % across) + (across - last) / 2; return { x: (x + 0.5 + (across > 2 ? (row % 2 ? 0.22 : -0.22) : 0) + nudge(k) * 0.3) * dx, y: H - (row + 0.5 + nudge(k + 0.5) * 0.3) * dy, r: r * (1 + nudge(k + 0.25) * 0.3) }; });
}
const Column = ({ n, expected, actual }: Bin) => {
  const all = grains(n), had = Math.round(actual * all.length), y = H * (1 - expected), CLEAR = 3.5;
  // A grain in the way of the line steps aside. Cut in half it would look like something else.
  for (const g of all) { const near = g.y - y, want = g.r + CLEAR; if (Math.abs(near) < want) g.y = y + (near < 0 ? -want : want); }
  return <svg className={s.column} viewBox={`0 0 ${W} ${H}`} aria-hidden>
    {all.map((g, k) => <circle key={k} className={k < had ? s.had : s.missed} cx={g.x.toFixed(1)} cy={g.y.toFixed(1)} r={g.r.toFixed(2)} />)}
    <path className={s.line} d={`M-3 ${y}H${W + 3}`} />
  </svg>;
};

/** How good Scry's predictions have been. One grain is one answer. */
export function Predictions() {
  const { data } = useGet('calibration', {}); if (!data) return <Page back="/settings" />;
  const cols = columns(data.bins), few = data.answers < ENOUGH;
  return <Page back="/settings" title={!data.answers ? 'No prediction has been tested yet' : few ? 'Too few answers to tell' : `Scry expected ${share(data.expected)} right. You got ${share(data.actual)}.`}>
    {!data.answers && <p className={s.note}>The first one is tested when an idea comes back.</p>}
    {data.learned && <p className={s.note}>It has learned how you remember from {data.learned.answers.toLocaleString()} of your answers.</p>}
    {!!cols.length && <table className={s.chart}>
      <colgroup><col className={s.names} />{cols.map((_, k) => <col key={k} />)}</colgroup>
      <tbody>
        <tr><td />{cols.map((c, k) => <td key={k}><Column {...c} /></td>)}</tr>
        <tr><th scope="row"><i className={s.key} data-is="line" />Expected</th>{cols.map((c, k) => <td key={k}>{share(c.expected)}</td>)}</tr>
        <tr><th scope="row"><i className={s.key} data-is="had" />You got</th>{cols.map((c, k) => <td key={k}>{share(c.actual)}</td>)}</tr>
        <tr><th scope="row"><i className={s.key} data-is="none" />Answers</th>{cols.map((c, k) => <td key={k}>{c.n.toLocaleString()}</td>)}</tr>
      </tbody>
    </table>}
  </Page>;
}
