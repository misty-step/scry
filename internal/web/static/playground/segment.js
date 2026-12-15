/* Manaburn de9711c3 · ../Manaburn-LICENSE.txt · springs.mjs + segment from motion.mjs */
(() => {
/**
 * Damped harmonic springs, stepped by semi-implicit Euler at a fixed 240Hz
 * substep, and one shared animation frame that runs every active spring task.
 */
function spring(k, c, x = 0) {
  return { k, c, x, v: 0, t: x }
}

/** Create a spring from stiffness `k` and damping ratio `zeta` (1 = critical). */
function springFromRatio(k, zeta, x = 0) {
  return spring(k, 2 * Math.sqrt(Math.max(1, k)) * Math.max(0.05, zeta), x)
}

/** Retune `s` in place without losing position or velocity. */
function tuneSpring(s, k, zeta) {
  s.k = Math.max(1, k)
  s.c = 2 * Math.sqrt(s.k) * Math.max(0.05, zeta)
}

/** Advance `s` by `dt` seconds; true once it has settled on its target. */
function stepSpring(s, dt) {
  const h = 1 / 240
  let n = Math.max(1, Math.round(dt / h))
  while (n--) {
    const a = -s.k * (s.x - s.t) - s.c * s.v
    s.v += a * h
    s.x += s.v * h
  }
  return Math.abs(s.v) < 0.02 && Math.abs(s.x - s.t) < 0.02
}

function snapSpring(s, t) {
  s.t = s.x = t
  s.v = 0
}

const tasks = new Set()
let raf = 0
let last = 0

function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  for (const task of tasks) if (task(dt)) tasks.delete(task)
  raf = tasks.size ? requestAnimationFrame(tick) : 0
}

/** Run `task` every frame until it returns true. */
function runSprings(task) {
  tasks.add(task)
  if (!raf) {
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }
}

/** Stop a running spring task immediately (e.g. on teardown). */
function cancelSpringTask(task) {
  tasks.delete(task)
  if (!tasks.size && raf) {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
    raf = 0
  }
}
const DEFAULT_SPRING = Object.freeze({ leadingK: 520, trailingK: 260, dampingRatio: 0.78 })
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)'

const reducedMotion = () => (
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener() {}, removeEventListener() {} }
)

/** Hold a computed visual frame on `node` using WAAPI without style attributes. */
function pinFrame(node) {
  let anim
  return {
    set(frame) {
      if (!node || typeof node.animate !== 'function') return
      if (anim) anim.effect.setKeyframes([frame, frame])
      else {
        anim = node.animate([frame, frame], { duration: 1000, fill: 'both' })
        anim.pause()
        anim.currentTime = 0
      }
    },
    clear() {
      anim?.cancel()
      anim = undefined
    },
  }
}

/**
 * Pure deterministic spring state machine for an N-item segmented selector.
 * Tracks leading and trailing edge insets in pixels so selection glides cleanly
 * across Day / Week / Month (or any N items) and retargets mid-flight from live
 * position and velocity when interrupted.
 */
function createSegmentState(items = [], springCfg = DEFAULT_SPRING, initialIndex = 0) {
  let cfg = {
    leadingK: Math.max(20, Number(springCfg?.leadingK) || DEFAULT_SPRING.leadingK),
    trailingK: Math.max(10, Number(springCfg?.trailingK) || DEFAULT_SPRING.trailingK),
    dampingRatio: Math.max(0.1, Number(springCfg?.dampingRatio) || DEFAULT_SPRING.dampingRatio),
  }
  let trackWidth = 0
  let insets = []
  let index = 0
  let settled = true
  const left = spring(cfg.leadingK, 2 * Math.sqrt(cfg.leadingK) * cfg.dampingRatio, 0)
  const right = spring(cfg.trailingK, 2 * Math.sqrt(cfg.trailingK) * cfg.dampingRatio, 0)

  function normalizeItems(nextItems) {
    const clean = (Array.isArray(nextItems) ? nextItems : []).map((b) => ({
      left: Math.max(0, Number(b?.left) || 0),
      width: Math.max(0, Number(b?.width) || 0),
    }))
    trackWidth = clean.reduce((max, b) => Math.max(max, b.left + b.width), 0)
    insets = clean.map((b) => ({
      left: b.left,
      right: Math.max(0, trackWidth - b.left - b.width),
    }))
  }

  function clampIndex(i) {
    if (!insets.length) return 0
    return Math.min(insets.length - 1, Math.max(0, Math.trunc(Number(i) || 0)))
  }

  function snapTo(i) {
    index = clampIndex(i)
    const target = insets[index] ?? { left: 0, right: 0 }
    snapSpring(left, target.left)
    snapSpring(right, target.right)
    settled = true
  }

  normalizeItems(items)
  snapTo(initialIndex)

  function select(nextIndex, { snap = false, reduced = false } = {}) {
    const clamped = clampIndex(nextIndex)
    const target = insets[clamped] ?? { left: 0, right: 0 }
    index = clamped
    if (snap || reduced || !insets.length) {
      snapTo(clamped)
      return inspect()
    }
    const movingRight = target.left > left.x || (target.left === left.x && target.right < right.x)
    tuneSpring(left, movingRight ? cfg.trailingK : cfg.leadingK, cfg.dampingRatio)
    tuneSpring(right, movingRight ? cfg.leadingK : cfg.trailingK, cfg.dampingRatio)
    left.t = target.left
    right.t = target.right
    settled = Math.abs(left.x - left.t) < 0.02 && Math.abs(right.x - right.t) < 0.02 && Math.abs(left.v) < 0.02 && Math.abs(right.v) < 0.02
    return inspect()
  }

  function resize(nextItems) {
    normalizeItems(nextItems)
    snapTo(index)
    return inspect()
  }

  function setSpring(nextCfg = {}) {
    cfg = {
      leadingK: Math.max(20, Number(nextCfg.leadingK) || cfg.leadingK),
      trailingK: Math.max(10, Number(nextCfg.trailingK) || cfg.trailingK),
      dampingRatio: Math.max(0.1, Number(nextCfg.dampingRatio) || cfg.dampingRatio),
    }
    if (!settled) {
      const target = insets[index] ?? { left: 0, right: 0 }
      const movingRight = target.left > left.x
      tuneSpring(left, movingRight ? cfg.trailingK : cfg.leadingK, cfg.dampingRatio)
      tuneSpring(right, movingRight ? cfg.leadingK : cfg.trailingK, cfg.dampingRatio)
    }
    return { ...cfg }
  }

  function step(dt) {
    const safeDt = Math.min(0.05, Math.max(0, Number(dt) || 0))
    if (settled || safeDt <= 0) return inspect()
    const a = stepSpring(left, safeDt)
    const b = stepSpring(right, safeDt)
    if (a && b) {
      const target = insets[index] ?? { left: 0, right: 0 }
      snapSpring(left, target.left)
      snapSpring(right, target.right)
      settled = true
    }
    return inspect()
  }

  function clipValues() {
    let l = Math.max(0, left.x)
    let r = Math.max(0, right.x)
    if (trackWidth > 0 && l + r > trackWidth) {
      const excess = (l + r - trackWidth) / 2
      l = Math.max(0, l - excess)
      r = Math.max(0, r - excess)
    }
    return { left: l, right: r }
  }

  function inspect() {
    const clip = clipValues()
    const target = insets[index] ?? { left: 0, right: 0 }
    return {
      index,
      count: insets.length,
      trackWidth,
      settled,
      left: clip.left,
      right: clip.right,
      rawLeft: left.x,
      rawRight: right.x,
      velLeft: left.v,
      velRight: right.v,
      targetLeft: target.left,
      targetRight: target.right,
    }
  }

  return { select, resize, setSpring, step, inspect }
}

// Keep the spring's actual target even when an unmanaged control has no
// selected DOM attribute or its panel is hidden during a preference change.
function followSpring(state, motion, paint) {
  const tick = (dt) => {
    const frame = state.step(dt)
    paint(frame)
    return frame.settled
  }
  const render = (frame) => {
    paint(frame)
    if (frame.settled) cancelSpringTask(tick)
    else runSprings(tick)
  }
  const onMotion = () => {
    if (motion.matches) render(state.select(state.inspect().index, { snap: true }))
  }
  motion.addEventListener('change', onMotion)
  return {
    render,
    destroy() {
      cancelSpringTask(tick)
      motion.removeEventListener('change', onMotion)
    },
  }
}

/**
 * Wire any `.mb-segment` (2, 3, or N buttons) with an interruptible 240Hz
 * spring selection capsule (`.mb-segment-ink`) that mirrors labels cleanly,
 * follows corner radius from sharp (0px) through pill, supports keyboard
 * navigation, and shifts to a calm opacity settle under reduced motion.
 */
function mountSegment(container, {
  spring: initialSpring = DEFAULT_SPRING,
  onSelect,
  manageSelection = false,
  getSelectedIndex,
} = {}) {
  const buttons = [...container.querySelectorAll(':scope > button')]
  if (!buttons.length) {
    return { select() {}, sync() {}, setSpring() {}, getIndex: () => 0, inspect: () => null, destroy() {} }
  }
  let ink = container.querySelector(':scope > .mb-segment-ink')
  let createdInk = false
  if (!ink) {
    ink = document.createElement('div')
    ink.className = 'mb-segment-ink'
    ink.setAttribute('aria-hidden', 'true')
    for (const btn of buttons) {
      const span = document.createElement('span')
      span.textContent = btn.textContent
      ink.append(span)
    }
    container.append(ink)
    createdInk = true
  }

  const motion = reducedMotion()
  const pin = pinFrame(ink)
  const isTablist = container.getAttribute('role') === 'tablist' || buttons.some((b) => b.getAttribute('role') === 'tab')

  const readSelected = () => {
    if (typeof getSelectedIndex === 'function') return getSelectedIndex()
    const bySelected = buttons.findIndex((b) => b.getAttribute('aria-selected') === 'true')
    if (bySelected >= 0) return bySelected
    const byCurrent = buttons.findIndex((b) => b.getAttribute('aria-current') === 'page')
    if (byCurrent >= 0) return byCurrent
    const byPressed = buttons.findIndex((b) => b.getAttribute('aria-pressed') === 'true')
    return byPressed >= 0 ? byPressed : 0
  }

  const measure = () => {
    if (container.offsetParent === null || !ink.offsetWidth) return null
    const base = ink.offsetLeft
    return buttons.map((b) => ({ left: b.offsetLeft - base, width: b.offsetWidth }))
  }

  const state = createSegmentState(measure() ?? buttons.map((_, i) => ({ left: i * 84, width: 84 })), initialSpring, readSelected())
  let fadeAnim

  const clipFor = (snap) => {
    const radius = getComputedStyle(ink).borderTopLeftRadius || '9999px'
    return `inset(0 ${snap.right.toFixed(2)}px 0 ${snap.left.toFixed(2)}px round ${radius})`
  }

  const follower = followSpring(state, motion, (frame) => {
    if (frame.trackWidth > 0) pin.set({ clipPath: clipFor(frame) })
  })

  function applyDomSelection(idx) {
    if (!manageSelection) return
    buttons.forEach((btn, i) => {
      const on = i === idx
      if (isTablist) {
        btn.setAttribute('aria-selected', String(on))
        btn.tabIndex = on ? 0 : -1
      } else {
        btn.setAttribute('aria-current', on ? 'page' : 'false')
        if (!on) btn.removeAttribute('aria-current')
      }
    })
  }

  function sync(snap = false) {
    const boxes = measure()
    if (!boxes) return
    state.resize(boxes)
    follower.render(state.select(readSelected(), { snap: snap || motion.matches }))
  }

  function select(idx, { snap = false, focus = false, keyboard = false, silent = false } = {}) {
    const boxes = measure()
    if (boxes) {
      const prev = state.inspect()
      if (Math.abs(boxes.reduce((m, b) => Math.max(m, b.left + b.width), 0) - prev.trackWidth) > 0.5) {
        state.resize(boxes)
      }
    }
    applyDomSelection(idx)
    const instant = snap || motion.matches || keyboard
    follower.render(state.select(idx, { snap: instant }))
    if (motion.matches && !snap && typeof ink.animate === 'function') {
      fadeAnim?.cancel()
      fadeAnim = ink.animate([{ opacity: 0.78 }, { opacity: 1 }], { duration: 130, easing: 'ease-out' })
    }
    if (focus) buttons[state.inspect().index]?.focus()
    if (!silent && typeof onSelect === 'function') {
      onSelect(state.inspect().index, { button: buttons[state.inspect().index], keyboard })
    }
  }

  const onClick = (event) => {
    const btn = event.target.closest('button')
    const idx = buttons.indexOf(btn)
    if (idx < 0) return
    if (manageSelection) select(idx, { keyboard: false })
  }

  const onKeyDown = (event) => {
    if (!manageSelection) return
    const current = readSelected()
    const map = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: buttons.length - 1 }
    if (!(event.key in map)) return
    event.preventDefault()
    const next = (map[event.key] + buttons.length) % buttons.length
    select(next, { focus: true, keyboard: true })
  }

  if (manageSelection) {
    container.addEventListener('click', onClick)
    container.addEventListener('keydown', onKeyDown)
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => sync(true)) : null
  ro?.observe(container)
  sync(true)

  return {
    select,
    sync,
    setSpring(cfg) {
      state.setSpring(cfg)
    },
    getIndex: () => state.inspect().index,
    inspect: () => state.inspect(),
    destroy() {
      follower.destroy()
      fadeAnim?.cancel()
      pin.clear()
      ro?.disconnect()
      if (manageSelection) {
        container.removeEventListener('click', onClick)
        container.removeEventListener('keydown', onKeyDown)
      }
      if (createdInk) ink.remove()
    },
  }
}
window.mountSegment = mountSegment
})()
