// The anchors and relationship descriptions are server-rendered. Fit
// the decorative SVG edges to their actual boxes, including wrapped titles.
const board = document.querySelector("[data-knowledge-map]");
if (board) {
  const nodes = new Map(Array.from(board.querySelectorAll("[data-map-node]"), node => [node.dataset.mapNode, node]));
  const edges = Array.from(board.querySelectorAll("[data-map-from]"), path => ({
    path, from: path.dataset.mapFrom, to: path.dataset.mapTo
  }));
  function draw() {
    const origin = board.getBoundingClientRect();
    const boxes = new Map();
    for (const [id, node] of nodes) {
      const r = node.getBoundingClientRect();
      boxes.set(id, {x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height});
    }
    const columns = new Map();
    const rows = new Map();
    for (const box of boxes.values()) {
      columns.set(box.x, box.w);
      rows.set(box.y, box.h);
    }
    const xs = [...columns.keys()].sort((a, b) => a - b);
    const ys = [...rows.keys()].sort((a, b) => a - b);
    const corridors = [xs[0] / 2, ...xs.map((x, i) => (
      (x + columns.get(x) + (xs[i + 1] ?? origin.width)) / 2
    ))];
    for (const { path, from, to } of edges) {
      let a = boxes.get(from), b = boxes.get(to);
      if (a.y === b.y) {
        if (a.x > b.x) [a, b] = [b, a];
        if (xs.indexOf(b.x) - xs.indexOf(a.x) === 1) {
          path.setAttribute("d", `M${a.x + a.w},${a.y + a.h / 2} H${b.x}`);
        } else {
          // Route across the gutter above the row, not through a third node.
          const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2, y = a.y - 10;
          path.setAttribute("d", `M${x1},${a.y} V${y} H${x2} V${b.y}`);
        }
        continue;
      }
      if (a.y > b.y) [a, b] = [b, a];
      const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2;
      const y1 = a.y + a.h, y2 = b.y, mid = (y1 + y2) / 2;
      const first = ys.indexOf(a.y), last = ys.indexOf(b.y);
      if (last - first === 1) {
        path.setAttribute("d", `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`);
      } else {
        // A link across multiple rows stays in a column gutter until the last row.
        const distance = x => Math.abs(x - x1) + Math.abs(x - x2);
        const x = corridors.reduce((best, next) => distance(next) < distance(best) ? next : best);
        const top = (y1 + ys[first + 1]) / 2;
        const bottom = (ys[last - 1] + rows.get(ys[last - 1]) + y2) / 2;
        path.setAttribute("d", `M${x1},${y1} V${top} H${x} V${bottom} H${x2} V${y2}`);
      }
    }
  }

  let hovered, focused;
  function highlight() {
    const active = focused || hovered;
    const adjacent = new Set();
    if (active) adjacent.add(active);
    for (const { path, from, to } of edges) {
      const linked = active === from || active === to;
      path.classList.toggle("is-linked", linked);
      if (linked) adjacent.add(from === active ? to : from);
    }
    board.classList.toggle("has-active-node", Boolean(active));
    for (const [id, node] of nodes) node.classList.toggle("is-linked", adjacent.has(id));
  }

  const observer = new ResizeObserver(draw);
  observer.observe(board);
  for (const [id, node] of nodes) {
    observer.observe(node);
    node.addEventListener("focus", () => { focused = id; highlight(); });
    node.addEventListener("blur", () => { focused = null; highlight(); });
    node.addEventListener("pointerenter", e => {
      if (e.pointerType === "mouse") { hovered = id; highlight(); }
    });
    node.addEventListener("pointerleave", () => { hovered = null; highlight(); });
  }
  draw();
}
