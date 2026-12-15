(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const root = document.documentElement
  const designs = ['a', 'b', 'c']
  const fields = ['mark', 'layout', 'foot', 'print', 'theme']
  const shelfKey = 'scry.prints.favorite.v1'
  let edition, screen, controller
  const art = name => `<canvas data-plate="${name}" aria-hidden="true"></canvas>`
  const marks = {
    a: `<rect class="back" x="2" y="9" width="18" height="21" rx="2.5"/>
        <rect class="mid" x="5" y="6" width="18" height="21" rx="2.5"/>
        <g transform="rotate(11 20 13)"><rect x="11" y="2" width="18" height="21" rx="2.5"/><rect class="cut" x="15" y="6" width="10" height="2" rx="1"/></g>`,
    b: `<path fill-rule="evenodd" d="M16 1A15 15 0 1 1 16 31A15 15 0 1 1 16 1M20 4a12 12 0 1 0 0 24a14.5 14.5 0 0 1 0-24"/><circle cx="20" cy="16" r="4.5" class="mid"/>`,
    c: `<path class="mid" d="M1 28V8l5-2v20z"/><path d="M9 29V6l7-3v23zM19 27V4l12 4v23z"/>`
  }
  const mark = key => `<svg class="glyph" viewBox="0 0 32 32" aria-hidden="true">${marks[key]}</svg>`
  const brand = () => `<button class="brand" data-go="cover" aria-label="Scry home">${mark($('mark').value || edition)}Scry</button>`
  const studio = `<span class="mb-credit">By <a href="https://mistystep.io/">Misty Step</a></span>`

  function masthead(home) {
    return `<div class="wrap bar">${brand()}
      ${home ? `<nav aria-label="Main"><button data-go="topics">Topics</button><button data-go="study">Study</button><a class="quiet" href="/signin">Sign in</a></nav>` :
        `<nav aria-label="Main"><button data-go="study" ${screen !== 'topics' ? 'aria-current="page"' : ''}>Study</button><button data-go="topics" ${screen === 'topics' ? 'aria-current="page"' : ''}>Topics</button></nav><span class="sample">Sample</span>`}
      </div>`
  }

  function cover() {
    const heading = `<h1>Remember <em>everything.</em></h1>`
    const start = `<button class="primary" data-start>Try a session</button>`
    const copy = `<p>Tell Scry what you want to learn. Keep it fresh with a few minutes of practice a day.</p>`
    const covers = {
      a: `<section class="portrait wrap">
          <div class="copy">${heading}${copy}${start}</div>
          <figure>${art('memory')}<figcaption>Mnemosyne <i></i> Memory</figcaption></figure>
        </section>`,
      b: `<section class="panorama">
          <figure>${art('delphi')}</figure>
          <svg class="flight" viewBox="0 0 150 60" aria-hidden="true">
            <path d="M8 32q6 0 10 5 4-6 15-7-9 3-15 10Q13 34 8 32"/>
            <path d="M46 17q6-1 9 2 4-5 11-6-6 3-11 8-5-3-9-4"/>
            <path d="M72 42q6 0 9 3 4-5 11-5-6 2-11 7-3-3-9-5"/>
            <path d="M98 23q3-1 7 1 3-4 8-4-5 2-8 6-4-3-7-3"/>
          </svg>
          <div class="copy">${heading}${copy}${start}</div>
        </section>`,
      c: `<section class="blockprint">
          <div class="wrap">
            <div class="copy">${heading}${copy}${start}</div>
            <figure>${art('globe')}</figure>
          </div>
        </section>`
    }
    return covers[edition]
  }


  // Follow the same question from saving it to recalling an answer.
  let step = 0
  const names = ['Queued','Learning','Mastering']
  function phaseCopy() {
    return [
      `<h2>Why does the Moon <em>change shape?</em></h2>
        <p>Start with something you want to understand.</p>
        <button class="primary" data-phase="1">Teach me</button>`,
      `<h2>The Sun lights <em>half the Moon.</em></h2>
        <p>As the Moon orbits Earth, we see more or less of its sunlit side. That’s what changes its shape in our sky.</p>
        <button class="primary" data-phase="2">Try recalling it</button>`,
      `<h2>What makes a <em>full moon?</em></h2>
        <p>Picture the Sun, Earth and Moon. Say your answer, then check it.</p>
        <button class="primary" data-phase="3">Show answer</button>`,
      `<h2>We see the whole <em>sunlit side.</em></h2>
        <p>When the Moon is opposite the Sun in our sky, the side facing us is lit from edge to edge.</p>
        <button class="primary" data-start>Try a session</button>`
    ][step]
  }

  function phases() {
    return `<section class="cycle" aria-label="From curiosity to recall">
      <div class="wrap" data-phase-view="${Math.min(step,2)}">
        <figure>${art('moon')}</figure>
        <div class="cycle-text">
          <div class="phase-list" role="group" aria-label="Learning stage">
            ${names.map((n,i) => `<button aria-pressed="${i === Math.min(step,2)}" data-phase="${i}"><span aria-hidden="true" class="ps-moon ps-moon-${i}"></span>${n}</button>`).join('')}
          </div>
          <div class="phase-copy" aria-live="polite">${phaseCopy()}</div>
        </div>
      </div></section>`
  }

  function changePhase(button) {
    step = Number(button.dataset.phase)
    const node = document.querySelector('.cycle .wrap')
    node.dataset.phaseView = Math.min(step, 2)
    node.querySelectorAll('.phase-list button').forEach((b,i) => b.setAttribute('aria-pressed', i === Math.min(step,2)))
    const copy = node.querySelector('.phase-copy')
    copy.innerHTML = phaseCopy()
    if (!button.isConnected) copy.querySelector('button').focus({preventScroll:true})
    if (screen === 'cover') {
      screen = $('screen').value = root.dataset.screen = 'phases'
      document.title = `Scry · ${edition.toUpperCase()} · Phases`
    }
    history.replaceState(null, '', address())
  }

  function ending() {
    const plate = $('foot').value || edition
    const image = { a: 'delphi', b: 'frieze', c: 'owl' }[plate]
    return `<footer class="mb-footer-illustrated end-${plate}" id="footer" tabindex="-1">
      <header>${brand()}
        <nav aria-label="Explore Scry">
          <button data-go="study">Study</button><button data-go="topics">Topics</button><button data-go="lesson">Sample lesson</button>
          <a href="/signin">Sign in</a>
        </nav>
      </header>
      <div class="mb-footer"><button data-go="cover">Back to top</button>${studio}</div>
      <div class="mb-footer-art">${art(image)}</div>
    </footer>`
  }

  function logos() {
    return `<section class="logos wrap"><h1>Scry <em>marks</em></h1>
      <div>${designs.map(key => `<button data-logo="${key}" aria-pressed="${($('mark').value || edition) === key}">
        <span>${key.toUpperCase()}</span>${mark(key)}
        <strong>${mark(key)}Scry</strong>
      </button>`).join('')}</div>
      <button data-go="cover" class="primary">See on home</button>
    </section>`
  }

  function address() {
    const opts = new URLSearchParams()
    for (const key of fields) if ($(key).value) opts.set(key, $(key).value)
    if (screen === 'phases' && step) opts.set('step', step)
    if ($('still').checked) opts.set('still', '1')
    const position = root.hasAttribute('data-session') && window.studyPosition()
    const extra = position && position !== '001000' ? '/' + position : ''
    return `#${edition}/${screen}${extra}${opts.size ? '?' + opts : ''}`
  }

  function restore(hash) {
    const [path, query] = hash.slice(1).split('?')
    const [key, panel, position] = path.split('/')
    edition = designs.includes(key) ? key : 'a'
    $('screen').value = panel
    screen = $('screen').value || 'cover'
    const opts = new URLSearchParams(query)
    for (const id of fields) {
      $(id).value = opts.get(id) || ''
      if ($(id).selectedIndex < 0) $(id).selectedIndex = 0
    }
    $('still').checked = opts.get('still') === '1'
    step = /^[0-3]$/.test(opts.get('step')) ? Number(opts.get('step')) : 0
    window.restoreStudy(position)
    controller.select(designs.indexOf(edition), { snap: true, silent: true })
    render()
  }

  function appearance() {
    root.dataset.mbTheme = $('theme').value
    root.dataset.print = $('print').value || 'regular'
    root.toggleAttribute('data-still', $('still').checked)
  }

  function render({ preserve = false, push = false, focus = false } = {}) {
    const anchor = $('footer')
    const atEnd = preserve && anchor && anchor.getBoundingClientRect().top < innerHeight * .45 && scrollY > 10
    const home = ['cover','phases','footer'].includes(screen)
    const isStudy = !home && screen !== 'marks'
    root.dataset.edition = edition
    root.dataset.layout = $('layout').value || edition
    root.dataset.screen = screen
    root.toggleAttribute('data-session', isStudy)
    appearance()
    $('screen').value = screen
    $('mast').innerHTML = ['marks','footer'].includes(screen) ? '' : masthead(home)
    $('page').innerHTML = screen === 'footer' ? '' : home ? cover() + phases() : isStudy ? window.studyView(screen, edition) : logos()
    $('ending').innerHTML = home ? ending() : isStudy ? `<footer class="wrap app-foot"><button data-go="cover">End preview</button>${studio}</footer>` : ''
    $('favorite').textContent = 'Save ' + edition.toUpperCase()
    document.title = `Scry · ${edition.toUpperCase()} · ${$('screen').selectedOptions[0].text}`
    if (location.hash !== address()) history[push ? 'pushState' : 'replaceState'](null, '', address())
    window.printPlates()
    if (atEnd) scrollTo(0, document.body.scrollHeight)
    else if (screen === 'phases') document.querySelector('.cycle').scrollIntoView({block:'center'})
    else if (!preserve) scrollTo(0, 0)
    if (focus) (screen === 'footer' ? $('footer') : $('page')).focus({preventScroll:true})
    if (!preserve) {
      const active = screen === 'footer' ? $('footer') : $('page')
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !$('still').checked)
        active.animate([{ opacity: .42, transform:'translateY(5px)' }, { opacity: 1, transform:'none' }], { duration:240, easing:'ease-out' })
    }
  }

  function change(key) {
    if (edition === key) return
    edition = key
    render({preserve:true})
  }
  window.go = next => {
    screen = next
    render({push:true, focus:true})
  }
  window.refreshStudy = () => {
    if (root.hasAttribute('data-session')) {
      history.replaceState(null, '', address())
      $('page').innerHTML = window.studyView(screen, edition)
    }
  }
  controller = window.mountSegment(document.querySelector('.mb-segment'), {
    manageSelection:true, onSelect: i => change(designs[i])
  })
  addEventListener('hashchange', () => restore(location.hash))
  document.addEventListener('click', e => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.phase) return changePhase(b)
    if (b.dataset.go) window.go(b.dataset.go)
    if (b.hasAttribute('data-start')) {
      window.resetStudy()
      window.go('study')
    }
    if (b.dataset.logo) {
      $('mark').value = b.dataset.logo
      render({preserve:true})
      document.querySelector('[data-logo="' + b.dataset.logo + '"]').focus({preventScroll:true})
    }
  })
  $('screen').onchange = () => window.go($('screen').value)
  $('switch').onclick = () => {
    const dark = $('theme').value ? $('theme').value === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches
    $('theme').value = dark ? 'light' : 'dark'
    render({preserve:true})
  }
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => window.printPlates())
  let timeout
  function announce(text) {
    $('notice').textContent = text
    clearTimeout(timeout)
    timeout = setTimeout(() => $('notice').textContent = '', 2200)
  }
  $('share').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      announce('Link copied')
    } catch { prompt('Copy link', location.href) }
  }

  function hideTools(hidden) {
    $('tools').hidden = hidden
    $('restore').hidden = !hidden
    if (screen === 'phases') document.querySelector('.cycle').scrollIntoView({block:'center'})
  }
  $('restore').onclick = () => hideTools(false)
  $('preview').onclick = () => { $('settings').close(); hideTools(true) }
  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || $('settings').open || e.target.closest('textarea,input,select')) return
    if (e.key === 'Escape') hideTools(false)
    if (e.key === 'h') hideTools(!$('tools').hidden)
    if (['1','2','3'].includes(e.key)) controller.select(Number(e.key)-1)
  })

  $('tune').onclick = () => $('settings').showModal()
  $('dismiss').onclick = () => $('settings').close()
  $('settings').onclick = e => {
    if (e.target !== $('settings')) return
    const r = $('settings').getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $('settings').close()
  }
  for (const key of [...fields, 'still']) $(key).onchange = () => render({preserve:true})
  $('defaults').onclick = () => {
    for (const key of fields) $(key).value = ''
    $('still').checked = false
    render({preserve:true})
  }

  let saved
  try { saved = JSON.parse(localStorage.getItem(shelfKey)) } catch {}
  function savedInfo() {
    if (!saved || typeof saved.hash !== 'string') return
    $('note').value = saved.note || ''
    $('recall').hidden = false
    $('saved').textContent = 'Design ' + saved.hash.slice(1,2).toUpperCase() + ' saved on this device.'
  }
  savedInfo()
  $('favorite').onclick = () => {
    const choice = {hash:address(), note:$('note').value}
    try {
      localStorage.setItem(shelfKey, JSON.stringify(choice))
      saved = choice
      savedInfo()
      $('settings').close()
      announce('Saved ' + edition.toUpperCase() + ' on this device')
    } catch { $('saved').textContent = 'Storage unavailable. Copy the link to keep this design.' }
  }
  $('recall').onclick = () => {
    $('settings').close()
    restore(saved.hash)
    savedInfo()
  }
  restore(location.hash)
})()
