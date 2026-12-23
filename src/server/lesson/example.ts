import type { Told } from './check.ts';

/** One lesson as good as they should all be, drawn by hand. Every model that draws is shown it: an example settles more than a page of advice. */
export const LOCK: { idea: string; plan: string; steps: Told[] } = {
  idea: 'A pin lock opens only when every pin is lifted to exactly the right height.',
  plan: 'A lock cut open from the side: case 112,60 to 348,332, cylinder inside it from y 196, four pins on springs in shafts at x 160, 208, 256, 304, the bolt at the right. The accent is the gap at y 196, the one line that matters. 2 marks the gap. 3 slides in a wrong key and the pins rise to wrong heights. 4 reshapes the same blade and every cut comes to the gap. 5 turns the key and draws the bolt.',
  steps: [
    { say: 'Here is a door lock, cut open. The cylinder wants to turn, and four pins stop it.', gone: [], guess: null, draw: [
      '<path id="bolt" class="paper ink" d="M300 112H372L384 124V156H300Z"/><rect id="case" class="soft ink" x="112" y="60" width="236" height="272" rx="18"/><rect id="cylinder" class="paper ink" x="112" y="196" width="236" height="110"/>',
      '<path id="shaft1" class="paper fine" d="M145 74H175V258L160 266L145 258Z"/><path id="shaft2" class="paper fine" d="M193 74H223V258L208 266L193 258Z"/><path id="shaft3" class="paper fine" d="M241 74H271V258L256 266L241 258Z"/><path id="shaft4" class="paper fine" d="M289 74H319V258L304 266L289 258Z"/>',
      '<path id="spring1" class="fine" d="M151 82L169 102L151 121L169 141L151 160L160 180"/><path id="spring2" class="fine" d="M199 82L217 98L199 113L217 129L199 144L208 160"/><path id="spring3" class="fine" d="M247 82L265 103L247 124L265 146L247 167L256 188"/><path id="spring4" class="fine" d="M295 82L313 99L295 116L313 134L295 151L304 168"/>',
      '<g id="pin1"><rect class="solid" x="148" y="180" width="24" height="45"/><path class="paper ink" d="M148 227H172V254L160 262L148 254Z"/></g><g id="pin2"><rect class="solid" x="196" y="160" width="24" height="45"/><path class="paper ink" d="M196 207H220V254L208 262L196 254Z"/></g>',
      '<g id="pin3"><rect class="solid" x="244" y="188" width="24" height="45"/><path class="paper ink" d="M244 235H268V254L256 262L244 254Z"/></g><g id="pin4"><rect class="solid" x="292" y="168" width="24" height="45"/><path class="paper ink" d="M292 215H316V254L304 262L292 254Z"/></g>',
      '<text id="name" class="label" x="230" y="292" text-anchor="middle">cylinder</text>'].join('') },
    { say: 'Each pin is cut in two. Springs push the upper halves down across the gap, and that locks the cylinder to its case.', gone: ['name'], guess: { prompt: 'What must a key do?', options: ['Push the pins out', 'Bring each cut to the gap', 'Squash the springs'], right: 1 }, draw: '<path id="gap" class="spot-line" d="M88 196H348"/><text id="gapname" class="label spot-text" x="80" y="202" text-anchor="end">gap</text>' },
    { say: 'The wrong key lifts some pins too far and others not far enough. One pin across the gap still holds it.', gone: ['gapname'], guess: null, draw: [
      '<g id="key" under="spring1"><path id="blade" class="paper ink" d="M96 212H140L156 216H164L180 212H188L204 270H212L228 212H236L252 224H260L276 212H284L300 232H308L324 212L338 246L322 288H96Z"/><ellipse id="bow" class="paper ink" cx="62" cy="250" rx="40" ry="40"/><ellipse id="hole" class="fine" cx="50" cy="250" rx="11" ry="11"/></g>',
      '<path id="spring1" d="M151 82L169 92L151 103L169 113L151 124L160 134"/><path id="spring2" d="M199 82L217 99L199 116L217 134L199 151L208 168"/><path id="spring3" d="M247 82L265 96L247 109L265 123L247 136L256 150"/><path id="spring4" d="M295 82L313 93L295 104L313 116L295 127L304 138"/>',
      '<g id="pin1" transform="translate(0 -46)"/><g id="pin2" transform="translate(0 8)"/><g id="pin3" transform="translate(0 -38)"/><g id="pin4" transform="translate(0 -30)"/>'].join('') },
    { say: 'The right key lifts each pin by its own amount. Every cut meets the gap, so nothing crosses it.', gone: [], guess: null, draw: [
      '<path id="blade" d="M96 212H140L156 232H164L180 212H188L204 252H212L228 212H236L252 224H260L276 212H284L300 244H308L324 212L338 246L322 288H96Z"/>',
      '<path id="spring1" d="M151 82L169 96L151 109L169 123L151 136L160 150"/><path id="spring2" d="M199 82L217 96L199 109L217 123L199 136L208 150"/><path id="spring4" d="M295 82L313 96L295 109L313 123L295 136L304 150"/>',
      '<g id="pin1" transform="translate(0 -30)"/><g id="pin2" transform="translate(0 -10)"/><g id="pin4" transform="translate(0 -18)"/>'].join('') },
    { say: 'Now the cylinder turns and draws back the bolt. A key is only this: four heights, written in metal.', gone: [], guess: null, draw: '<path id="bolt" d="M260 112H332L344 124V156H260Z"/><ellipse id="bow" ry="14"/><ellipse id="hole" ry="4"/><path id="turn" class="spot-line" d="M34 214C40 176 84 176 90 212M80 202L90 213L98 200"/>' },
  ],
};

/** One thing to play with, for the same reason. */
export const PENDULUM = `const long = scry.slider({ name: 'Length', min: 0.2, max: 2, step: 0.05, value: 0.45, show: (v) => v.toFixed(2) + ' m' });
const bob = scry.pick({ name: 'Weight', options: ['Cork', 'Lead'] });
let angle = 0.55, speed = 0, held = false, trail = [], at = { px: 0, py: 0, x: 0, y: 0 };
scry.drag((x, y, how) => {
  if (how === 'down' && Math.hypot(x - at.x, y - at.y) > 48) return false;
  held = how !== 'up';
  if (held) { angle = Math.max(-0.9, Math.min(0.9, Math.atan2(x - at.px, y - at.py))); speed = 0; }
});
scry.scene(({ c, w, h, dt, ink, paper, line, spot, soft }) => {
  const L = long.value, px = w / 2, py = 34, metre = h * 0.27, floor = py + metre * 2 + 34, before = speed;
  // Gravity pulls it back along its arc. Small steps keep the swing from growing.
  if (!held) for (let i = 0; i < 8; i++) { speed -= (9.81 / L) * Math.sin(angle) * (dt / 8); angle += speed * (dt / 8); }
  const x = px + Math.sin(angle) * L * metre, y = py + Math.cos(angle) * L * metre; at = { px, py, x, y };
  // It leaves its path on a strip of paper that runs away below, with a mark at the far right of every swing.
  for (const p of trail) p.y += dt * 46;
  trail = trail.filter((p) => p.y < h + 20); trail.push({ x, y: floor, mark: before > 0 && speed <= 0 });
  c.strokeStyle = line; c.lineWidth = 1.25;
  c.beginPath(); c.moveTo(px, floor); c.lineTo(px, h); c.moveTo(x, y); c.lineTo(x, floor); c.stroke();
  c.strokeStyle = ink; c.lineWidth = 2.5; c.beginPath();
  trail.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.stroke();
  const marks = trail.filter((p) => p.mark); c.fillStyle = spot;
  for (const p of marks) { c.beginPath(); c.arc(p.x, p.y, 5.5, 0, 7); c.fill(); }
  c.fillStyle = soft; c.fillRect(px - 60, py - 18, 120, 18); c.strokeRect(px - 60, py - 18, 120, 18);
  c.beginPath(); c.moveTo(px, py); c.lineTo(x, y); c.stroke();
  c.fillStyle = bob.value === 'Lead' ? ink : paper; c.beginPath(); c.arc(x, y, 17, 0, 7); c.fill(); c.stroke();
  if (marks.length > 1) scry.label(c, 'one swing', Math.min(w - 50, marks.at(-1).x + 50), (marks.at(-1).y + marks.at(-2).y) / 2, spot);
  const time = 2 * Math.PI * Math.sqrt(L / 9.81);
  scry.say('There and back takes ' + time.toFixed(1) + ' seconds. ' + (bob.value === 'Lead' ? 'Lead keeps the same time as cork.' : L > 1 ? 'Gravity needs longer to bring a long swing round.' : 'A short string turns it back sooner.'));
});`;

/** An engraved lesson as it is written: Scry's own, from How to Remember. */
export const BOOK = { idea: 'Writing down what you remember keeps more of a page than reading it again.', steps: [
  { say: 'You have one page to learn, and twenty minutes to do it. You could read it again and again, and every time it would go by more easily.', draw: 'A young woman in 1920s clothes, with short dark hair, sits at a plain wooden desk, seen from the side. One open book lies in front of her and she leans over it, chin on her left hand. A blank sheet of paper and a pencil lie beside it.', red: 'the cover of the open book', true: 'A person leans over an open book on a desk, with a blank sheet of paper beside it.', from: null, guess: null },
  { say: 'Or you could read it once, shut it, and write down whatever comes back.', draw: 'The book is now firmly shut and pushed to the far side of the desk. She looks up, trying to remember, and writes on the sheet of paper with the pencil in her right hand.', red: 'the cover of the shut book', true: 'The book on the desk is closed, and the person is writing on paper.', from: null, guess: { prompt: 'Which leaves you with more a week from now?', options: ['Reading it again', 'Writing from memory', 'About the same'], right: 1 } },
  { say: 'Five minutes later, readers know more. A week later they have 40 percent left, and those who shut the book have 61.', draw: 'The book is gone from the desk. She writes quickly and confidently, and several sheets already filled with scribbled wavy lines lie around her.', red: 'the pencil', true: 'There is no book on the desk, and the person is writing with several sheets of paper around.', from: null, guess: null },
  { say: 'Bringing something back from memory is what makes it last.', draw: 'Close view of only her hand lying flat on the shut book on the desk, a ribbon marker trailing from its pages.', red: 'the ribbon marker', true: 'A hand rests on a closed book with a ribbon marker.', from: null, guess: null },
] };
