// The HTML is the index. Inspect only the bundled captures, never a live page.
(() => {
  const $ = s => document.querySelector(s)
  const all = s => Array.from(document.querySelectorAll(s))
  const frames = all('.tile').map(tile => ({
    tile, id: tile.dataset.id, title: tile.querySelector('strong').textContent,
    journey: tile.closest('section').dataset.journey,
    path: tile.dataset.path, action: tile.querySelector('.action').textContent,
    parts: Array.from(tile.querySelectorAll('.parts span'), p => p.textContent),
    desk: tile.href, phone: tile.dataset.phone,
    'print-desk': tile.dataset.printDesk, 'print-phone': tile.dataset.printPhone
  }))
  const byID = new Map(frames.map(f => [f.id, f]))
  const viewer = $('#viewer'), review = $('#review'), stage = $('#stage')
  const message = $('#message'), kind = $('#kind'), image = $('#image')
  const search = $('#search'), compact = $('#compact')
  const groups = {
    Journeys: f => [f.journey],
    Pages: f => [f.path],
    Parts: f => f.parts
  }
  let mode = 'Journeys', selected = '', studies = false
  let current, visible = frames, size = 'desk', print = false
  const button = (label, action) => {
    const el = document.createElement('button')
    el.type = 'button'
    el.textContent = label
    el.onclick = action
    return el
  }
  const setPressed = (selector, matches) => {
    for (const el of all(selector)) el.setAttribute('aria-pressed', String(matches(el)))
  }
  function buildIndex() {
    setPressed('#index-mode button', b => b.textContent === mode)
    const counts = new Map()
    for (const frame of frames) {
      for (const key of groups[mode](frame)) counts.set(key, (counts.get(key) || 0) + 1)
    }
    const names = [...counts.keys()]
    if (mode !== 'Journeys') names.sort((a, b) => a.localeCompare(b))
    $('#choices').replaceChildren()
    compact.replaceChildren(new Option('All ' + (mode === 'Parts' ? 'components' : mode.toLowerCase()), ''))
    for (const name of names) {
      const item = button(name, () => select(name))
      item.dataset.key = name
      const count = document.createElement('span')
      count.textContent = counts.get(name)
      item.append(count)
      $('#choices').append(item)
      compact.add(new Option(name + '  ·  ' + counts.get(name), name))
    }
    $('#choices').scrollTop = 0
  }

  function filter() {
    const term = search.value.trim().toLowerCase()
    const inSelection = frame => (!studies || frame['print-desk']) &&
      (!selected || groups[mode](frame).includes(selected))
    visible = frames.filter(frame => {
      const show = !!inSelection(frame) && [frame.title,frame.journey,frame.path,frame.action,...frame.parts]
        .some(word => word.toLowerCase().includes(term))
      frame.tile.parentElement.hidden = !show
      return show
    })
    for (const section of all('.sequence')) section.hidden = !section.querySelector('li:not([hidden])')
    for (const b of all('#choices button')) b.toggleAttribute('aria-current', b.dataset.key === selected)
    $('#studies').toggleAttribute('aria-current',studies)
    $('#all').toggleAttribute('aria-current',!selected && !studies)
    $('#selection').textContent = selected || (studies ? 'Print studies' : 'All screens')
    $('#count').textContent = String(visible.length)
    $('#empty').hidden = !!visible.length
    compact.value = selected
    displaySize()
  }
  function select(key = '', proposals = false) {
    selected = key
    studies = proposals
    search.value = ''
    filter()
    window.scrollTo(0,0)
    updateAddress()
  }
  function displaySize() {
    setPressed('[data-size]', b => b.dataset.size === size)
    document.body.classList.toggle('phone', size === 'phone')
    for (const f of visible) {
      const src = f[(studies ? 'print-' : '') + size]
      f.tile.querySelector('img').src = src
      f.tile.href = src
    }
  }
  $('#all span').textContent = frames.length
  $('#studies span').textContent = frames.filter(f => f['print-desk']).length
  $('#all').onclick = $('#reset').onclick = () => select()
  $('#studies').onclick = () => select('',true)
  compact.onchange = () => select(compact.value)
  search.oninput = () => { filter(); window.scrollTo(0,0) }
  for (const b of all('#index-mode button')) b.onclick = () => {
    mode = b.textContent
    buildIndex()
    select()
  }

  // A link describes the visible artifact only. Drafts, notes and searches stay local.
  function address(id, device, proposal) {
    const url = new URL(location.pathname,location.origin)
    if (device === 'phone') url.searchParams.set('view','phone')
    if (proposal) url.searchParams.set('edition','print')
    if (id) url.hash = id
    else if (studies) url.searchParams.set('studies','print')
    return url.href
  }
  function updateAddress() {
    history.replaceState(null,'',address(current?.id,size,!!current && print))
  }
  function readAddress() {
    const params = new URLSearchParams(location.search)
    size = params.get('view') === 'phone' ? 'phone' : 'desk'
    studies = params.get('studies') === 'print'
    const frame = byID.get(location.hash.slice(1))
    if (frame) studies = false
    selected = search.value = ''
    filter()
    if (frame) open(frame, params.get('edition') === 'print')
    else if (viewer.open) viewer.close()
  }
  window.addEventListener('hashchange',readAddress)

  const drafts = new Map()
  let point, editing
  function viewKey() { return [current.id,size,print].join('/') }
  function stash() {
    if (!current) return
    if (message.value || point || editing) {
      drafts.set(viewKey(), {point,editing,kind:kind.value,text:message.value})
    } else drafts.delete(viewKey())
  }
  function edit(draft) {
    point = draft?.point
    editing = draft?.editing
    kind.value = draft?.kind || 'Change'
    message.value = draft?.text || ''
    message.setCustomValidity('')
    $('#cancel').hidden = !editing
    $('#unpin').hidden = !point
    $('#hint').textContent = point ? 'Point selected. Tap elsewhere on the screen to move it.' :
      'Select a point on the screen or comment on the whole view.'
    pins()
  }
  function open(f, proposal) {
    stash()
    current = f
    print = !!proposal && !!f['print-desk']
    const index = visible.indexOf(f)
    $('#position').textContent = (index+1) + ' / ' + visible.length
    $('#prev').disabled = index <= 0
    $('#next').disabled = index >= visible.length-1
    $('#next').title = visible[index+1]?.action || ''
    $('#prev').title = visible[index-1]?.title || ''
    $('#title').textContent = f.title
    $('#journey').textContent = f.journey
    $('#action').textContent = f.action
    $('#path').textContent = f.path
    $('#components').replaceChildren(...f.parts.map(part => {
      const el = button(part, () => {
        close()
        mode = 'Parts'
        buildIndex()
        select(part)
        $('#choices [aria-current]')?.scrollIntoView({block:'nearest'})
      })
      el.title = 'See all screens with ' + part
      return el
    }))
    $('#versions').hidden = !f['print-desk']
    setPressed('[data-print]', b => b.dataset.print === String(print))
    image.alt = f.journey + ' · ' + f.title + (print ? ' · Print study' : '') + ' · ' + f.action
    image.src = f[(print ? 'print-' : '') + size]
    $('#copy').textContent = 'Copy link'
    edit(drafts.get(viewKey()))
    comments()
    if (!viewer.open) viewer.showModal()
    for (const el of [viewer,stage,$('#rail')]) el.scrollTo(0,0)
    updateAddress()
  }
  function close() {
    if (!current) return
    stash()
    const tile = current.tile
    current = null
    viewer.close()
    zoom(false)
    updateAddress()
    tile.focus({preventScroll:true})
    tile.scrollIntoView({block:'nearest'})
  }
  $('#close').onclick = close
  viewer.oncancel = e => { e.preventDefault(); close() }
  for (const f of frames) f.tile.onclick = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    open(f,studies)
  }
  for (const b of all('[data-size]')) b.onclick = () => {
    stash()
    size = b.dataset.size
    displaySize()
    if (current) {
      const f = current
      current = null
      open(f,print)
    } else updateAddress()
  }
  for (const b of all('[data-print]')) b.onclick = () => open(current,b.dataset.print === 'true')
  function step(offset) {
    const frame = visible[visible.indexOf(current)+offset]
    if (frame) open(frame,print || studies)
  }
  $('#prev').onclick = () => step(-1)
  $('#next').onclick = () => step(1)
  viewer.onkeydown = e => {
    if (e.target.matches('textarea,select,input') || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      step(e.key === 'ArrowLeft' ? -1 : 1)
    }
  }
  function zoom(on) {
    stage.classList.toggle('zoom',on)
    $('#zoom').setAttribute('aria-pressed',String(on))
    $('#zoom').textContent = on ? 'Fit' : 'Zoom'
    stage.scrollLeft = (stage.scrollWidth - stage.clientWidth)/2
  }
  $('#zoom').onclick = () => zoom(!stage.classList.contains('zoom'))
  $('#copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      $('#copy').textContent = 'Copied'
    } catch { window.prompt('Copy this screen link',location.href) }
  }

  const store = 'scry.storyboard.notes.v1'
  let notes = []
  const warn = () => {
    $('#storage').textContent = 'Browser storage unavailable. Export notes before leaving this tab.'
  }
  try {
    const saved = JSON.parse(localStorage.getItem(store) || '[]')
    notes = saved.filter(n => n && typeof n.text === 'string' && byID.has(n.id) &&
      ['desk','phone'].includes(n.size) && typeof n.print === 'boolean')
  } catch { warn() }
  function save() {
    try { localStorage.setItem(store,JSON.stringify(notes)) }
    catch { warn() }
    countNotes()
  }
  function countNotes() {
    $('#notes span').textContent = notes.length
  }
  function screenNotes() {
    return notes.filter(n => n.id === current.id && n.size === size && n.print === print)
  }
  function typeNote() {
    message.focus({preventScroll:true})
    $('#comment').scrollIntoView({block:'nearest'})
  }
  $('#annotate').onclick = typeNote
  function pins() {
    const container = $('#pins')
    container.replaceChildren()
    function pin(pt,label,title,fn) {
      const el = button(label,fn)
      el.className = 'pin' + (label === '+' ? ' pending' : '')
      el.setAttribute('aria-label', title)
      el.title = title
      el.style.left = pt.x + '%'
      el.style.top = pt.y + '%'
      container.append(el)
    }
    screenNotes().forEach((n,i) => {
      if (n.point && n.key !== editing) pin(n.point,String(i+1), n.kind + ' · ' + n.text,
        () => $('#comments').children[i].scrollIntoView({block:'center'}))
    })
    if (point) pin(point,'+','Write note here',typeNote)
  }
  image.onclick = e => {
    const bounds = image.getBoundingClientRect()
    const pct = (d, extent) => +(100*d/extent).toFixed(2)
    edit({editing,kind:kind.value,text:message.value,
      point:{x:pct(e.clientX-bounds.left,bounds.width), y:pct(e.clientY-bounds.top,bounds.height)}})
    typeNote()
  }
  $('#unpin').onclick = () => edit({editing,kind:kind.value,text:message.value})
  $('#cancel').onclick = () => edit()
  message.oninput = () => message.setCustomValidity('')
  $('#comment').onsubmit = e => {
    e.preventDefault()
    const text = message.value.trim()
    if (!text) {
      message.setCustomValidity('Write a note first.')
      message.reportValidity()
      return
    }
    const note = {id:current.id, size, print, point, kind:kind.value, text,
      key:editing || crypto.randomUUID()}
    const index = notes.findIndex(n => n.key === note.key)
    if (index >= 0) notes[index] = note
    else notes.push(note)
    save()
    drafts.delete(viewKey())
    edit()
    comments()
    $('#comments').children[index >= 0 ? index : notes.length-1]?.scrollIntoView({block:'nearest'})
    if (index < 0) $('#comments').lastElementChild.scrollIntoView({block:'nearest'})
  }

  function caption(n) {
    const f = byID.get(n.id)
    return [f.journey,f.title,n.size === 'phone' ? 'Phone' : 'Desktop',n.print ? 'Print' : 'Current'].join(' · ')
  }
  function noteItem(n, i, overview) {
    const row = document.createElement('li')
    if (overview) {
      const link = document.createElement('a')
      link.href = address(n.id,n.size,n.print)
      link.textContent = caption(n)
      link.onclick = e => {
        e.preventDefault()
        review.close()
        if (!visible.includes(byID.get(n.id))) select()
        size = n.size
        displaySize()
        open(byID.get(n.id),n.print)
        const at = screenNotes().indexOf(n)
        $('#comments').children[at].scrollIntoView({block:'nearest'})
        if (n.point) {
          const showPoint = () => stage.scrollTop = image.height*n.point.y/100-stage.clientHeight/2
          if (image.complete) showPoint()
          else image.addEventListener('load',showPoint,{once:true})
        }
      }
      row.append(link)
    }
    const heading = document.createElement('strong')
    heading.textContent = (overview ? '' : (i+1) + ' · ') + n.kind
    const body = document.createElement('p')
    body.textContent = n.text
    row.append(heading,body)
    if (!overview) row.append(button('Edit', () => { edit({...n,editing:n.key}); typeNote() }))
    row.append(button('Delete', () => {
      if (!confirm('Delete this note?')) return
      notes = notes.filter(item => item !== n)
      save()
      if (editing === n.key && current) edit()
      for (const [key,draft] of drafts) if (draft.editing === n.key) drafts.delete(key)
      if (overview) entries()
      else { comments(); pins() }
    }))
    return row
  }
  function comments() {
    $('#comments').replaceChildren(...screenNotes().map((n,i) => noteItem(n,i,false)))
  }
  function entries() {
    $('#entries').replaceChildren(...notes.map((n,i) => noteItem(n,i,true)))
    $('#export').disabled = !notes.length
    if (!notes.length) $('#entries').textContent = 'Open a screen to add your first note.'
  }
  $('#notes').onclick = () => { entries(); review.showModal() }
  $('#review .dismiss').onclick = () => review.close()
  $('#export').onclick = () => {
    const lines = ['# Scry design review','']
    for (const n of notes) {
      const f = byID.get(n.id)
      const where = n.point ? ' · '+n.point.x+'% from left, '+n.point.y+'% from top' : ''
      lines.push('## '+n.kind+' · '+caption(n),'',
        '['+f.action+']('+address(n.id,n.size,n.print)+')'+where,
        '', f.path + ' · ' + f.parts.join(', '), '', n.text, '')
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'}))
    link.download = 'scry-review.md'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href),10000)
  }
  buildIndex()
  countNotes()
  document.documentElement.classList.add('ready')
  readAddress()
})()
