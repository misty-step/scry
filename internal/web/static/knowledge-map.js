const map = document.querySelector("[data-knowledge-map]");
if (map?.querySelector("[data-map-board]")) initKnowledgeMap(map);

function initKnowledgeMap(map) {
  const find = name => map.querySelector(`[data-map-${name}]`);
  const toolbar = find("toolbar");
  const board = find("board");
  const graph = find("graph");
  const camera = find("camera");
  const workspace = find("workspace");
  const outline = find("outline");
  const inspector = find("inspector");
  const details = find("inspector-content");
  const viewButton = find("view");
  const filter = find("filter");
  const search = find("search");
  const query = find("query");
  const results = find("results");
  const caption = find("caption");
  const count = find("count");
  const totalCount = count.textContent;
  const announcement = find("announcement");
  const phone = matchMedia("(max-width: 760px)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const canHover = matchMedia("(hover: hover) and (pointer: fine)");
  const styles = getComputedStyle(map);
  const motion = { duration: parseFloat(styles.getPropertyValue("--motion-arrive")), easing: styles.getPropertyValue("--ease").trim() };
  const drawerTravel = styles.getPropertyValue("--rise-card").trim();
  const box = value => {
    const [x, y, w, h] = value.split(" ").map(Number);
    return { x, y, w, h };
  };
  const rect = ({ x, y, w, h }) => [x, y, w, h];
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const links = new Map(Array.from(outline.querySelectorAll("[data-map-outline-node]"), link => [link.dataset.mapOutlineNode, link]));
  const templates = new Map(Array.from(map.querySelectorAll("[data-map-detail]"), template => [template.dataset.mapDetail, template]));
  const nodes = new Map(Array.from(graph.querySelectorAll("[data-map-node]"), link => {
    const tile = link.closest(".map-tile");
    const id = link.dataset.nodeId;
    return [id, {
      link, tile, desktop: box(["x", "y", "width", "height"].map(key => tile.getAttribute(key)).join(" ")),
      phone: box(tile.dataset.phoneBox), outline: links.get(id), template: templates.get(id),
      title: link.querySelector(".map-name").textContent, mastery: link.dataset.mastery
    }];
  }));
  const edges = Array.from(graph.querySelectorAll("[data-edge]"), path => ({
    path, from: path.dataset.mapFrom, to: path.dataset.mapTo, kind: path.dataset.edge,
    desktop: path.getAttribute("d"), phone: path.dataset.phonePath, marker: path.getAttribute("marker-end")
  }));
  const incoming = new Map(), outgoing = new Map(), neighbors = new Map();
  function linkEdge(list, id, edge) {
    if (!list.has(id)) list.set(id, []);
    list.get(id).push(edge);
  }
  for (const edge of edges) {
    if (edge.kind === "bridge" || edge.kind === "source") {
      linkEdge(incoming, edge.to, edge);
      linkEdge(outgoing, edge.from, edge);
    } else {
      linkEdge(neighbors, edge.from, edge);
      linkEdge(neighbors, edge.to, edge);
    }
  }

  let selected, hovered, focused, currentTab;
  let world, home, cameraState, cameraAnimation, inspectorAnimation;
  let outlineMode = false, keyboard = false, atOverview = "home";
  let matches = new Set(nodes.keys());

  function setKeyboard(value) {
    keyboard = value;
    workspace.classList.toggle("map-instant", value);
    if (value) hovered = null;
  }

  function viewport(respectInspector = true) {
    const w = board.clientWidth, h = board.clientHeight;
    if (!respectInspector || !selected || inspector.hidden) return { w, h };
    return phone.matches
      ? { w, h: Math.max(100, h - inspector.offsetHeight) }
      : { w: w - inspector.offsetWidth, h };
  }

  function scaleTo(bounds, space) {
    return Math.min(space.w / bounds.w, space.h / bounds.h, 1.15);
  }

  function centered(bounds, space, scale = scaleTo(bounds, space)) {
    return { scale, x: (space.w - bounds.w * scale) / 2 - bounds.x * scale,
      y: (space.h - bounds.h * scale) / 2 - bounds.y * scale };
  }

  function boundsOf(ids) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const id of ids) {
      const { x, y, w, h } = nodes.get(id).position;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + w); bottom = Math.max(bottom, y + h);
    }
    return { x: left - 22, y: top - 22, w: right - left + 44, h: bottom - top + 44 };
  }

  function stopCamera() {
    if (!cameraAnimation) return;
    const rendered = new DOMMatrixReadOnly(getComputedStyle(camera).transform);
    cameraAnimation.cancel();
    cameraAnimation = null;
    paint({ x: rendered.e, y: rendered.f, scale: rendered.a });
  }

  function paint(next, animate = false) {
    const before = animate && !keyboard && !reduced.matches && cameraState ? getComputedStyle(camera).transform : null;
    cameraAnimation?.cancel();
    cameraAnimation = null;
    cameraState = next;
    const transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    camera.style.transform = transform;
    if (before && before !== "none") {
      const motionAnimation = camera.animate([{ transform: before }, { transform }], motion);
      cameraAnimation = motionAnimation;
      motionAnimation.onfinish = () => { if (cameraAnimation === motionAnimation) cameraAnimation = null; };
    }
    find("scale").textContent = Math.max(1, Math.round(next.scale * 100)) + "%";
  }

  function fit(animate, all = true) {
    if (outlineMode) return;
    const space = viewport();
    let bounds = all || scaleTo(world, space) > .78 ? world : home;
    if (filter.value !== "all" && matches.size) bounds = boundsOf(matches);
    atOverview = all ? "all" : "home";
    paint(centered(bounds, space), animate);
  }

  function fitAll(animate) {
    closeInspector(false);
    if (filter.value !== "all") {
      filter.value = "all";
      refreshFilter();
    }
    fit(animate);
  }

  function zoom(factor, point, animate) {
    if (!cameraState) return;
    const space = viewport();
    point ??= { x: space.w / 2, y: space.h / 2 };
    const { x, y, scale } = cameraState;
    const next = clamp(scale * factor, Math.min(.38, scaleTo(world, space)), 3);
    const ratio = next / scale;
    atOverview = false;
    paint({ x: point.x - (point.x - x) * ratio, y: point.y - (point.y - y) * ratio, scale: next }, animate);
  }

  function reveal(id, animate, center = false) {
    if (outlineMode || !cameraState) return;
    const { w, h } = viewport();
    const { x, y, scale } = cameraState;
    const position = nodes.get(id).position;
    const left = position.x * scale + x, top = position.y * scale + y;
    const inset = 9;
    if (!center && left >= inset && top >= inset && left + position.w * scale <= w - inset &&
      top + position.h * scale <= h - inset && scale >= .63) return;
    const next = Math.min(Math.max(scale, .88), (w - inset * 2) / position.w, (h - inset * 2) / position.h);
    atOverview = false;
    paint(centered(position, { w, h }, next), animate);
  }

  function layout() {
    const mobile = phone.matches;
    world = box(mobile ? graph.dataset.phoneWorld : graph.dataset.world);
    home = box(mobile ? graph.dataset.phoneHome : graph.dataset.home);
    for (const node of nodes.values()) {
      node.position = mobile ? node.phone : node.desktop;
      rect(node.position).forEach((value, i) => node.tile.setAttribute(["x", "y", "width", "height"][i], value));
    }
    for (const edge of edges) edge.path.setAttribute("d", mobile ? edge.phone : edge.desktop);
    if (!outlineMode) {
      fit(false, atOverview === "all");
      if (selected) reveal(selected, false);
    }
  }

  function highlight() {
    const active = hovered || focused || selected;
    const litNodes = new Set(active ? [active] : []);
    const litEdges = new Set();
    function trace(list, start, end) {
      const seen = new Set([active]), queue = [active];
      for (let i = 0; i < queue.length; i++) {
        for (const edge of list.get(queue[i]) || []) {
          const id = edge[end];
          if (!matches.has(id) || !matches.has(edge[start])) continue;
          litEdges.add(edge);
          litNodes.add(id);
          if (!seen.has(id)) { seen.add(id); queue.push(id); }
        }
      }
    }
    if (active) {
      trace(incoming, "to", "from");
      trace(outgoing, "from", "to");
      for (const edge of neighbors.get(active) || []) {
        const id = edge.from === active ? edge.to : edge.from;
        if (matches.has(id)) { litNodes.add(id); litEdges.add(edge); }
      }
    }
    for (const [id, node] of nodes) {
      node.link.classList.toggle("is-linked", litNodes.has(id));
      node.link.classList.toggle("is-dim", Boolean(active) && !litNodes.has(id));
    }
    for (const edge of edges) {
      const linked = litEdges.has(edge);
      edge.path.classList.toggle("is-linked", linked);
      edge.path.classList.toggle("is-dim", Boolean(active) && !linked);
      if (edge.marker) edge.path.setAttribute("marker-end", linked ? "url(#map-arrow-active)" : edge.marker);
    }
    return litNodes;
  }

  function tabStop(id) {
    currentTab = id;
    for (const [key, node] of nodes) node.link.tabIndex = id === key ? 0 : -1;
  }

  function refreshFilter() {
    matches = new Set();
    for (const [id, node] of nodes) {
      const shown = filter.value === "all" || filter.value === node.mastery;
      node.tile.toggleAttribute("hidden", !shown);
      node.outline.closest("[data-map-row]").hidden = !shown;
      if (shown) matches.add(id);
    }
    for (const { path, from, to } of edges) path.toggleAttribute("hidden", !matches.has(from) || !matches.has(to));
    if (!matches.has(currentTab)) tabStop(matches.values().next().value);
    if (!matches.has(hovered)) hovered = null;
    if (!matches.has(focused)) focused = null;
    if (selected && !matches.has(selected)) closeInspector(false, true);
    find("empty").hidden = matches.size > 0;
    workspace.classList.toggle("has-no-matches", matches.size === 0);
    count.textContent = filter.value === "all" ? totalCount : `${matches.size} of ${nodes.size} concepts`;
    announcement.textContent = matches.size ? `${matches.size} concepts shown.` : "No concepts match this mastery filter.";
    highlight();
  }

  function linkFor(id) {
    return outlineMode ? nodes.get(id).outline : nodes.get(id).link;
  }

  function hideInspector() {
    inspector.hidden = true;
    details.replaceChildren();
  }

  function animateInspector(open, instant = false) {
    const rest = { opacity: 1, transform: "none" };
    const away = { opacity: 0, transform: `translate${phone.matches ? "Y" : "X"}(${drawerTravel})` };
    let from = open ? away : rest;
    if (inspectorAnimation) {
      const current = getComputedStyle(inspector);
      from = { opacity: Number(current.opacity), transform: current.transform };
      inspectorAnimation.cancel();
      inspectorAnimation = null;
    }
    if (instant || keyboard || reduced.matches) {
      if (!open) hideInspector();
      return;
    }
    const animation = inspector.animate([from, open ? rest : away], motion);
    inspectorAnimation = animation;
    animation.onfinish = () => {
      if (inspectorAnimation !== animation) return;
      inspectorAnimation = null;
      if (!open) hideInspector();
    };
  }

  function select(id, focusDetails = false, center = false) {
    if (!matches.has(id)) {
      filter.value = "all";
      refreshFilter();
    }
    if (selected) {
      nodes.get(selected).link.setAttribute("aria-expanded", "false");
      nodes.get(selected).outline.setAttribute("aria-expanded", "false");
    }
    selected = id;
    const node = nodes.get(id);
    tabStop(id);
    node.link.setAttribute("aria-expanded", "true");
    node.outline.setAttribute("aria-expanded", "true");
    const opening = inspector.inert;
    details.replaceChildren(node.template.content.cloneNode(true));
    inspector.scrollTop = 0;
    inspector.hidden = false;
    inspector.inert = false;
    if (opening) animateInspector(true);
    hovered = null;
    focused = null;
    const linked = highlight();
    if (outlineMode) node.outline.scrollIntoView({ block: "nearest" });
    else {
      const space = viewport();
      const bounds = boundsOf(linked);
      const scale = scaleTo(bounds, space);
      if (!phone.matches && linked.size > 1 && scale >= .7) {
        atOverview = false;
        paint(centered(bounds, space, Math.min(scale, Math.max(.85, cameraState.scale))), true);
      } else reveal(id, true, center);
    }
    if (focusDetails) details.querySelector("h3").focus({ preventScroll: true });
    else announcement.textContent = `${node.title} details opened.`;
  }

  function closeInspector(restoreFocus, instant = false) {
    if (!selected) return;
    const id = selected;
    selected = null;
    nodes.get(id).link.setAttribute("aria-expanded", "false");
    nodes.get(id).outline.setAttribute("aria-expanded", "false");
    inspector.inert = true;
    animateInspector(false, instant);
    if (restoreFocus && matches.has(id)) linkFor(id).focus({ preventScroll: true });
    highlight();
  }

  function setView(toOutline) {
    outlineMode = toOutline;
    board.hidden = toOutline;
    outline.hidden = !toOutline;
    caption.hidden = toOutline;
    viewButton.setAttribute("aria-pressed", String(toOutline));
    for (const control of toolbar.querySelectorAll("[data-map-zoom], [data-map-fit]")) control.disabled = toOutline;
    if (!toOutline) layout();
    else if (selected) nodes.get(selected).outline.scrollIntoView({ block: "nearest" });
  }

  function step(id, axis, sign) {
    const center = ({ x, y, w, h }) => [x + w / 2, y + h / 2];
    const current = center(nodes.get(id).position);
    let next, best = Infinity;
    for (const other of matches) {
      const p = center(nodes.get(other).position);
      const forward = (p[axis] - current[axis]) * sign;
      const across = p[1 - axis] - current[1 - axis];
      if (forward <= 1) continue;
      const score = Math.hypot(forward, across) + Math.abs(across) * .85;
      if (score < best) { next = other; best = score; }
    }
    if (next) nodes.get(next).link.focus({ preventScroll: true });
  }

  function graphKeys(event, id) {
    const arrows = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, -1], ArrowDown: [1, 1] };
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (Object.hasOwn(arrows, event.key)) step(id, ...arrows[event.key]);
    else if (event.key === "+" || event.key === "=") zoom(1.22, null, false);
    else if (event.key === "-") zoom(1 / 1.22, null, false);
    else if (event.key === "0") fitAll(false);
    else return;
    event.preventDefault();
  }

  for (const [id, node] of nodes) {
    for (const anchor of [node.link, node.outline]) {
      anchor.addEventListener("click", event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        if (moved && event.detail > 0 && anchor === node.link) return;
        setKeyboard(event.detail === 0);
        select(id, keyboard);
      });
    }
    node.outline.setAttribute("aria-controls", "map-inspector");
    node.outline.setAttribute("aria-expanded", "false");
    node.link.addEventListener("keydown", event => graphKeys(event, id));
    node.link.addEventListener("focus", () => {
      tabStop(id);
      focused = id;
      if (keyboard || node.link.matches(":focus-visible")) reveal(id, false);
      highlight();
    });
    node.link.addEventListener("blur", () => { if (focused === id) { focused = null; highlight(); } });
    node.link.addEventListener("pointerenter", event => {
      if (!canHover.matches || event.pointerType !== "mouse" || pointers.size) return;
      setKeyboard(false);
      hovered = id;
      highlight();
    });
    node.link.addEventListener("pointerleave", () => { if (hovered === id) { hovered = null; highlight(); } });
  }

  inspector.addEventListener("click", event => {
    const jump = event.target.closest("[data-map-jump]");
    if (jump) { setKeyboard(event.detail === 0); select(jump.dataset.mapJump, true, true); }
  });
  find("close").addEventListener("click", event => { setKeyboard(event.detail === 0); closeInspector(true); });
  viewButton.addEventListener("click", event => { setKeyboard(event.detail === 0); setView(!outlineMode); });
  filter.addEventListener("change", () => {
    refreshFilter();
    fit(true, false);
    if (selected) reveal(selected, false);
  });
  find("fit").addEventListener("click", event => {
    setKeyboard(event.detail === 0);
    fitAll(true);
  });
  for (const button of toolbar.querySelectorAll("[data-map-zoom]")) {
    button.addEventListener("click", event => {
      setKeyboard(event.detail === 0);
      zoom(button.dataset.mapZoom === "in" ? 1.22 : 1 / 1.22, null, true);
    });
  }

  let searchMatches = [];
  function searchConcepts() {
    const words = query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    results.replaceChildren();
    results.hidden = words.length === 0;
    searchMatches = [];
    if (!words.length) return;
    searchMatches = [...nodes].filter(([, n]) => words.every(word => n.title.toLocaleLowerCase().includes(word)));
    if (!searchMatches.length) {
      const message = document.createElement("p");
      message.textContent = "No matching concepts.";
      results.append(message);
    }
    for (const [id, node] of searchMatches.slice(0, 7)) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.mapResult = id;
      button.textContent = node.title;
      results.append(button);
    }
    announcement.textContent = `${searchMatches.length} matching concepts.`;
  }
  function searchJump(id) {
    results.hidden = true;
    select(id, true, true);
  }
  query.addEventListener("input", searchConcepts);
  query.addEventListener("focus", searchConcepts);
  results.addEventListener("click", event => {
    const result = event.target.closest("[data-map-result]");
    if (result) { setKeyboard(event.detail === 0); searchJump(result.dataset.mapResult); }
  });
  search.addEventListener("submit", event => {
    event.preventDefault();
    if (searchMatches.length) searchJump(searchMatches[0][0]);
  });
  search.addEventListener("focusout", event => {
    if (!search.contains(event.relatedTarget)) results.hidden = true;
  });
  map.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!results.hidden && search.contains(event.target)) {
      query.focus();
      results.hidden = true;
      event.preventDefault();
    } else if (selected) {
      closeInspector(true);
      event.preventDefault();
    }
  });
  map.addEventListener("keydown", () => setKeyboard(true), true);
  map.addEventListener("pointerdown", () => setKeyboard(false), true);

  const localPoint = event => {
    const bounds = board.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  const pointers = new Map();
  let gesture, moved = false;
  function gestureAnchor() {
    const [a, b] = pointers.values();
    return b ? { point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: Math.max(1, distance(a, b)) }
      : { point: a, spread: 0 };
  }
  function startDrag() {
    moved = true;
    atOverview = false;
    hovered = null;
    highlight();
    board.classList.add("is-dragging");
    for (const id of pointers.keys()) board.setPointerCapture(id);
  }
  board.addEventListener("pointerdown", event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    stopCamera();
    if (!pointers.size) moved = false;
    pointers.set(event.pointerId, localPoint(event));
    gesture = { ...gestureAnchor(), camera: cameraState };
    if (pointers.size === 2) startDrag();
  });
  board.addEventListener("pointermove", event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, localPoint(event));
    const { point, spread } = gestureAnchor();
    if (!moved && distance(point, gesture.point) < 5) return;
    if (!moved) startDrag();
    const { x, y, scale } = gesture.camera;
    const space = viewport();
    const next = gesture.spread ? clamp(scale * spread / gesture.spread, Math.min(.38, scaleTo(world, space)), 3) : scale;
    const ratio = next / scale;
    paint({
      x: clamp(point.x - (gesture.point.x - x) * ratio, space.w * .35 - world.w * next, space.w * .65),
      y: clamp(point.y - (gesture.point.y - y) * ratio, space.h * .35 - world.h * next, space.h * .65),
      scale: next
    });
  });
  function dropPointer(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size) gesture = { ...gestureAnchor(), camera: cameraState };
    else board.classList.remove("is-dragging");
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) board.addEventListener(type, dropPointer);
  board.addEventListener("pointerleave", event => { if (!moved) dropPointer(event); });
  board.addEventListener("wheel", event => {
    // Let ordinary scrolling carry the page past the map. A modified wheel
    // or trackpad pinch scales the graph about the pointer.
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setKeyboard(false);
    stopCamera();
    zoom(Math.exp(-event.deltaY * .006), localPoint(event), false);
  }, { passive: false });

  toolbar.hidden = false;
  setView(false);
  tabStop(nodes.keys().next().value);
  phone.addEventListener("change", layout);
  reduced.addEventListener("change", () => {
    if (!reduced.matches) return;
    stopCamera();
    inspectorAnimation?.cancel();
    inspectorAnimation = null;
    if (!selected) hideInspector();
  });
  new ResizeObserver(() => {
    if (outlineMode) return;
    if (atOverview) fit(false, atOverview === "all");
    if (selected) reveal(selected, false);
  }).observe(board);
}
