// Run on the isolated QA worker. Never navigate an operator session or a live origin.
// node scripts/storyboard/capture.mjs study|library|account|more|apply [desk|phone] [output] [print]
import { chromium } from 'playwright-core'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'

const [recipe, size, target = 'bin/storyboard', edition] = process.argv.slice(2)
assert(['study','library','account','more','apply'].includes(recipe))
const {default: walk} = await import('./' + recipe + '.mjs')
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome'})
try {
  for (const mode of (size && size !== 'both' ? [size] : ['desk','phone'])) {
    assert(['desk','phone'].includes(mode))
    await run(mode)
  }
} finally { await browser.close() }

async function run(mode) {
  const phone = mode === 'phone'
  const dir = mkdtempSync(join(tmpdir(), 'scry-board-'))
  assert(!edition || (edition === 'print' && recipe !== 'more'))
  const out = resolve(target, edition || '', recipe + '-' + mode)
  mkdirSync(out, {recursive:true})
  const portProbe = createServer()
  await new Promise(done => portProbe.listen(0, '127.0.0.1', done))
  const port = String(portProbe.address().port)
  await new Promise(done => portProbe.close(done))
  const base = 'http://127.0.0.1:' + port
  const child = spawn(resolve(process.env.SCRY_BIN || 'bin/scry'), [], {env:{
    PATH: process.env.PATH, HOME: dir, PORT: port, SCRY_MODE:'test', SCRY_DB: join(dir,'demo.db'),
    SCRY_SEED_DEMO:'1', SCRY_TEST_WEB_PUSH:'1', SCRY_TEST_JUDGMENTS:'close,close,right,missed,close'
  },stdio:'ignore'})
  const viewport = phone ? {width:390,height:844} : {width:1366,height:900}
  const context = await browser.newContext({ viewport, isMobile:phone, hasTouch:phone, deviceScaleFactor:phone ? 2 : 1,
    baseURL:base, reducedMotion:'reduce', colorScheme:'light', timezoneId:'America/Los_Angeles', locale:'en-US' })
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  const page = await context.newPage()
  if (edition) {
    // Only the capture context sees proposed styles. No app preference or public style sheet.
    const sheet = {study:'print',library:'topics',account:'entry'}[recipe]
    await page.addInitScript(({css, sheet}) => {
      if (sheet === 'topics' && !location.pathname.startsWith('/library')) return
      if (sheet === 'entry' && !['/signup','/signin','/study'].includes(location.pathname)) return
      const style = new CSSStyleSheet()
      style.replaceSync(css)
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, style]
    }, {sheet, css: readFileSync(new URL('./' + sheet + '.css', import.meta.url),'utf8')})
  }
  page.setDefaultTimeout(7000)
  const frames = []
  let user = 0
  async function auth(newUser) {
    await context.clearCookies()
    await page.goto(base + (newUser ? '/signup' : '/signin'))
    await page.fill('#email',newUser ? 'reader' + (++user) + '@example.com' : 'phaedrus@example.com')
    await page.fill('#password','know-thyself')
    await page.locator('main form button').first().click()
    await page.waitForURL('**/study**')
    await page.waitForLoadState('domcontentloaded')
  }
  async function snap(id, group, title, action, components, options={}) {
    assert(/^[a-z0-9-]+$/.test(id) && !frames.some(frame => frame.id === id),id)
    assert.equal(new URL(page.url()).origin,base)
    await page.evaluate(()=>document.fonts.ready)
    await page.waitForTimeout(200)
    const path = new URL(page.url()).pathname.replace(/^\/study\/try\/[^/]+$/, '/study/try/:id').replace(/\/(?:[0-9]+|[0-9a-f]{32})(?=\/|$)/g,'/:id')
    // Review the shared footer on the cover and account screens. End other
    // frames at the task so the same valley doesn't swamp every thumbnail.
    const imprint = ['account-cover','account-signup','account-settings'].includes(id)
    const footer = page.locator('footer .ending')
    let clip
    if (!options.viewport && await footer.count()) {
      if (imprint) {
        const y = await page.evaluate(() => scrollY)
        await footer.scrollIntoViewIfNeeded()
        await footer.locator('.printed').waitFor()
        await page.evaluate(y => scrollTo(0,y),y)
      } else {
        const end = await footer.evaluate(el => el.closest('footer').getBoundingClientRect().top + scrollY)
        clip = {x:0,y:0,width:viewport.width,height:Math.max(viewport.height,Math.ceil(end))}
      }
    }
    const png = await page.screenshot({fullPage:!options.viewport,clip,animations:'disabled',caret:'hide'})
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
    execFileSync('convert',['png:-','-strip','-quality','89',join(out,id+'.webp')],{input:png})
    frames.push({id,group,title,action,components,path,width,height})
    writeFileSync(join(out,'frames.json'), JSON.stringify(frames,null,2)+'\n')
    console.log(mode,id,path,width,height)
  }
  try {
    let ready = false
    for (let i=0;i<150 && !ready;i++) {
      await sleep(100)
      ready = await fetch(base+'/healthz').then(r=>r.json()).then(r=>r.mode==='test').catch(()=>false)
    }
    assert(ready,'Expected a fresh test server')
    await walk({page,base,dbPath:join(dir,'demo.db'),demo:()=>auth(false),signup:()=>auth(true),snap,phone})
  } catch (e) {
    console.error(page.url(),(await page.locator('body').innerText().catch(()=>'' )).slice(0,1050))
    await page.screenshot({path:join(out,'failed.png')}).catch(()=>{})
    throw e
  } finally {
    await context.close()
    child.kill()
    rmSync(dir,{recursive:true,force:true})
  }
}
