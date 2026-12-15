(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const root = document.documentElement
  const designs = ['a', 'b', 'c']
  const fields = ['mark', 'foot', 'print', 'theme']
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
    const copy = `<p>Tell Scry what you want to learn. A few minutes of practice each day keeps it with you.</p>`
    const covers = {
      a: `<section class="portrait wrap">
          <div class="copy">${heading}${copy}${start}</div>
          <figure>${art('memory')}<figcaption>Mnemosyne <i></i> Memory</figcaption></figure>
        </section>`,
      b: `<section class="panorama">
          <figure>${art('delphi')}</figure>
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
    const home = screen === 'cover' || screen === 'footer'
    const isStudy = !home && screen !== 'marks'
    root.dataset.edition = edition
    root.dataset.screen = screen
    root.toggleAttribute('data-session', isStudy)
    appearance()
    $('screen').value = screen
    $('mast').innerHTML = screen === 'marks' ? '' : masthead(home)
    $('page').innerHTML = home ? cover() : isStudy ? window.studyView(screen, edition) : logos()
    $('ending').innerHTML = home ? ending() : isStudy ? `<footer class="wrap app-foot"><button data-go="cover">End preview</button>${studio}</footer>` : ''
    $('favorite').textContent = 'Save ' + edition.toUpperCase()
    document.title = `Scry · ${edition.toUpperCase()} · ${$('screen').selectedOptions[0].text}`
    if (location.hash !== address()) history[push ? 'pushState' : 'replaceState'](null, '', address())
    window.printPlates()
    if (atEnd || screen === 'footer') scrollTo(0, document.body.scrollHeight)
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
    if (screen === 'footer') scrollTo(0, document.body.scrollHeight)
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
