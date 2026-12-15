// Keep the comparison entirely in this tab. Public links still go to Scry.
(() => {
  const byId = id => document.getElementById(id)
  const root = document.documentElement
  const editions = ['a', 'b', 'c', 'd', 'e', 'f']
  const art = ['sappho', 'delphi', 'globe', 'gate', 'atlas', 'owl']
  const endings = {a: 'delphi', b: 'frieze', c: 'owl'}
  const tools = byId('tools')
  const settings = byId('settings')
  const fields = Array.from(settings.querySelectorAll('select'))
  const footer = document.querySelector('footer')
  const favorite = 'scry.prints.favorite.v2'
  let index = 2
  let atFooter = false
  let timer
  tools.hidden = false
  const segment = window.mountSegment(tools.querySelector('.mb-segment'), {
    manageSelection: true,
    onSelect(i) {
      index = i
      render()
    }
  })

  function replacePlate(selector, name) {
    const holder = document.querySelector(selector)
    if (holder.querySelector('canvas').dataset.plate === name) return
    holder.replaceChildren(byId('art-' + name).content.cloneNode(true))
  }

  function url() {
    const params = new URLSearchParams()
    for (const field of fields) {
      if (field.selectedIndex > 0) params.set(field.name, field.value)
    }
    return '#' + editions[index] + (atFooter ? '/footer' : '/cover') + (params.size ? '?' + params : '')
  }
  function reflect() {
    byId('jump').textContent = atFooter ? 'Hero' : 'Footer'
    history.replaceState(null, '', url())
  }
  function render() {
    const controls = settings.elements
    document.body.dataset.edition = editions[index]
    const foot = controls.foot.value || ['a','b','a','b','c','a'][index]
    document.body.dataset.ending = foot
    root.dataset.print = controls.print.value
    root.toggleAttribute('data-still', controls.motion.value === 'still')
    replacePlate('.hero-art', controls.art.value || art[index])
    replacePlate('.ending', endings[foot])
    window.printPlates?.()
    reflect()
    window.scrollTo(0, atFooter ? footer.offsetTop - tools.offsetHeight : 0)
  }
  function load(hash) {
    const [path, query] = hash.slice(1).split('?')
    const [edition, section] = path.split('/')
    const params = new URLSearchParams(query)
    index = editions.includes(edition) ? editions.indexOf(edition) : 2
    atFooter = section === 'footer'
    for (const field of fields) {
      field.value = params.get(field.name)
      if (field.selectedIndex < 0) field.selectedIndex = 0
    }
    segment.select(index, {silent:true, snap:true})
    render()
  }
  function notice(message) {
    clearTimeout(timer)
    byId('notice').textContent = message
    timer = setTimeout(() => byId('notice').textContent = '', 2100)
  }
  function panel(open) {
    settings.hidden = !open
    byId('tune').setAttribute('aria-expanded', String(open))
  }
  function hide(hidden) {
    panel(false)
    tools.hidden = hidden
    byId('show').hidden = !hidden
    if (!hidden) segment.sync(true)
    render()
  }
  byId('tune').onclick = () => panel(settings.hidden)
  byId('hide').onclick = () => hide(true)
  byId('show').onclick = () => hide(false)
  byId('jump').onclick = () => { atFooter = !atFooter; render() }
  byId('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      notice('Link copied')
    } catch { notice('Copy the link from the address bar') }
  }
  byId('save').onclick = () => {
    try { localStorage.setItem(favorite, url()); notice('Design saved') }
    catch { notice('Storage unavailable') }
  }
  byId('restore').onclick = () => {
    try {
      const hash = localStorage.getItem(favorite)
      if (hash) load(hash)
      else notice('No design saved')
    } catch { notice('Storage unavailable') }
  }
  settings.onreset = event => {
    event.preventDefault()
    fields.forEach(field => field.selectedIndex = 0)
    render()
  }
  settings.onchange = render
  document.addEventListener('click', event => {
    if (!settings.contains(event.target) && !byId('tune').contains(event.target)) panel(false)
  })
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.matches('select,input,textarea')) return
    if (event.key === 'Escape') {
      if (tools.hidden) hide(false)
      else if (!settings.hidden) { panel(false); byId('tune').focus() }
    } else if (event.key.toLowerCase() === 'h') hide(!tools.hidden)
    else if (/^[1-6]$/.test(event.key)) segment.select(Number(event.key) - 1, {
      focus: event.target.matches('.mb-segment button'), keyboard: true
    })
  })
  document.querySelector('.return').onclick = event => {
    event.preventDefault()
    atFooter = false
    render()
    document.getElementById('main').focus({preventScroll:true})
  }
  window.addEventListener('scroll', () => {
    const visible = footer.getBoundingClientRect().top < window.innerHeight * .55
    if (atFooter !== visible) { atFooter = visible; reflect() }
  }, {passive:true})
  window.addEventListener('hashchange', () => {
    if (location.hash !== '#main') load(location.hash)
  })
  load(location.hash)
})()
