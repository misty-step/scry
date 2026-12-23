import { marks, type Mark } from '../../shared/lesson.ts';

/**
 * A lesson as it is written: the first drawing whole, then for each step only what changes. An element written again under its `id` takes the attributes
 * it is given and keeps the rest, so a group is moved by naming it and saying where. What is not mentioned stays exactly where it was, which is what
 * makes the movement explain something, and it costs half as much to write.
 */
export interface Written { draw: string; gone: string[] }

const GEOMETRY = new Set(['d', 'points', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2']);
interface Found { list: Mark[]; at: number; mark: Mark; top: number }
function find(scene: Mark[], id: string): Found | null {
  const look = (list: Mark[], top: number | null): Found | null => { for (let at = 0; at < list.length; at++) { const mark = list[at]!, t = top ?? at; if (mark.a.id === id) return { list, at, mark, top: t }; const deeper = look(mark.kids, t); if (deeper) return deeper; } return null; };
  return look(scene, null);
}
const remove = (scene: Mark[], id: string) => { const f = find(scene, id); if (f) f.list.splice(f.at, 1); return !!f; };

function change(scene: Mark[], m: Mark) {
  const { under, ...a } = m.a, old = a.id ? find(scene, a.id) : null;
  const put = (mark: Mark) => { const below = under ? find(scene, under) : null; if (below) scene.splice(below.top, 0, mark); else scene.push(mark); };
  if (!old) { put({ ...m, a }); return; }
  // `<g id="wing" transform="…"/>` moves the wing, whatever kind of thing it was when it was drawn.
  const only = !m.kids.length && !Object.keys(a).some((k) => GEOMETRY.has(k));
  if (only) Object.assign(old.mark.a, a);
  else if (old.mark.tag !== m.tag) { const { class: paint, transform } = old.mark.a; Object.assign(old.mark, { tag: m.tag, a: { ...(paint ? { class: paint } : {}), ...(transform ? { transform } : {}), ...a }, kids: m.kids }); }
  else {
    Object.assign(old.mark.a, a);
    const named = m.kids.filter((k) => k.a.id), bare = m.kids.filter((k) => !k.a.id && (k.tag || k.said.trim()));
    // Things without a name inside a group can only be told apart as a set, so a new set replaces the old one.
    if (bare.length) old.mark.kids = [...old.mark.kids.filter((k) => k.a.id && !bare.includes(k)), ...bare];
    for (const k of named) change(old.mark.kids, k);
  }
  if (under) { old.list.splice(old.at, 1); put(old.mark); }
}

export function compose(steps: Written[]): { marks: Mark[]; odd: string[] }[] {
  let scene: Mark[] = [];
  return steps.map(({ draw, gone }) => {
    const { marks: said, odd } = marks(draw); scene = structuredClone(scene);
    for (const id of gone) remove(scene, id);
    // A model likes to wrap its drawing in the sheet itself. Its contents are what changes.
    for (const m of said.flatMap((x) => (x.tag === 'svg' && !x.a.viewbox?.trim().match(/^(?!0 0 400 400$)/) ? x.kids : [x]))) change(scene, m);
    return { marks: scene, odd };
  });
}
