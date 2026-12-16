// On the isolated QA worker: node scripts/storyboard/motion.mjs [output]
// Chrome, Playwright (including its video encoder), ffmpeg and ffprobe are required.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const output = resolve(process.argv[2] || 'bin/storyboard/motions')
mkdirSync(output, {recursive:true})
const probe = createServer()
await new Promise(done => probe.listen(0,'127.0.0.1',done))
const port = String(probe.address().port)
await new Promise(done => probe.close(done))
const base = 'http://127.0.0.1:' + port
const viewport = {width:1280, height:900}
const temp = mkdtempSync(join(tmpdir(),'scry-motion-'))
const app = spawn(resolve(process.env.SCRY_BIN || 'bin/scry'), [], {stdio:'ignore',env:{
  PATH:process.env.PATH, HOME:temp, PORT:port, SCRY_DB:join(temp,'demo.db'),
  SCRY_MODE:'test', SCRY_SEED_DEMO:'1', SCRY_TEST_JUDGMENTS:'close', SCRY_TEST_JUDGE_DELAY:'1300ms'
}})
let browser

async function context(options={}) {
  const ctx = await browser.newContext({
    baseURL:base, viewport, colorScheme:'light', reducedMotion:'no-preference',
    locale:'en-US', timezoneId:'America/Los_Angeles', serviceWorkers:'block', ...options
  })
  ctx.setDefaultTimeout(8000)
  await ctx.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  return ctx
}

// Video starts at page creation. Trim setup and navigation relative to the
// recording's end, keeping the native timing of every frame in each interaction.
async function record(storageState, walk) {
  const ctx = await context({storageState, recordVideo:{dir:temp, size:viewport}})
  const page = await ctx.newPage()
  const video = page.video()
  const cuts = []
  async function clip(name, act) {
    assert.equal(new URL(page.url()).origin,base)
    await page.evaluate(() => document.fonts.ready)
    await sleep(750)
    const start = performance.now()
    await sleep(850)
    await act()
    await sleep(700)
    cuts.push({name, start, end:performance.now()})
  }
  await walk(page, clip)
  await sleep(350)
  const stopped = performance.now()
  await page.close()
  await ctx.close()
  const file = await video.path()
  const seconds = Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',file]))
  for (const {name,start,end} of cuts) {
    const offset = seconds - (stopped - start) / 1000
    const length = (end - start) / 1000
    assert(offset >= 0 && length > 1 && length < 8, name)
    execFileSync('ffmpeg',['-v','error','-y','-i',file,'-ss',String(offset),'-t',String(length),
      '-an','-c:v','libx264','-preset','medium','-threads','3','-crf',name === 'account-faq' ? '23' : '19','-pix_fmt','yuv420p',
      '-movflags','+faststart',join(output,name+'.mp4')])
    console.log(name, length.toFixed(2)+'s')
  }
}

async function faq(page, clip) {
  await page.goto('/')
  assert.equal(await page.locator('.imprint svg').count(), 0, 'Rebuild Scry with the approved cover')
  await page.locator('.ending').scrollIntoViewIfNeeded()
  await page.locator('.ending .printed').waitFor()
  await page.locator('.foot-public').evaluate(el => el.scrollIntoView({block:'start',behavior:'instant'}))
  const question = page.locator('.questions summary').first()
  await clip('account-faq', async () => {
    await question.hover()
    await sleep(300)
    await question.click()
    await page.locator('.questions details[open] p').waitFor()
    await sleep(2250)
    await question.click()
    await page.mouse.move(0,0)
    await page.locator('.questions details[open]').waitFor({state:'detached'})
  })
}

async function learning(page, clip) {
  await page.goto('/library')
  await page.locator('[data-concept-row]').first().waitFor()
  await clip('library-learning', async () => {
    for (const state of ['queued','learning','mastering']) {
      const filter = '[data-filter=' + state + ']'
      await page.locator(filter).click()
      await page.locator(filter + '[aria-current=page]').waitFor()
      await page.locator('[data-concept-row]').first().waitFor()
      await sleep(950)
    }
  })
}

async function study(page, clip) {
  const headers = {Authorization:'Bearer scry_demo_reading_agent_token'}
  const created = await page.request.post('/api/v1/items',{headers, data:{items:[{
    idea:'Learning science',
    question:'Why do delayed cue-only judgments of learning predict recall better than immediate ratings?',
    answer:'You must retrieve the answer from long-term memory using the cue alone. An immediate rating may just reflect what is still fresh.',
    ideaResources:[{kind:'explainer',title:'Try a word pair',body:'Study river and glass. Wait five minutes. Can you recall the second word when you see only river?'}]
  },{idea:'Learning science',question:'What is a retrieval cue?',answer:'A hint that helps bring a memory to mind.'}]}})
  assert(created.ok())
  const {ids} = await created.json()
  const {item} = await (await page.request.get('/api/v1/items/'+ids[0],{headers})).json()
  await page.goto('/study/idea/'+item.idea_id)
  await page.locator('[data-learn], [data-asking]').waitFor()
  if (await page.locator('[data-learn]').isVisible()) await page.locator('[data-learn-done]').click()
  const answer = page.locator('[data-session]:not([data-unconfirmed-card]) #answer')
  await answer.waitFor()
  await clip('study-almost', async () => {
    await answer.pressSequentially('Waiting gives you time to forget. An immediate judgment tells you what is fresh.',{delay:24})
    await sleep(450)
    await page.locator('[data-check]').click()
    await page.locator('[data-verdict="close"]').waitFor()
    await page.locator('[data-explanation]:not(:empty)').waitFor()
    await sleep(1300)
  })
  await page.locator('[data-explain]').click()
  const details = page.locator('[data-review-more] > summary')
  await clip('study-details', async () => {
    await details.click()
    await page.locator('[data-review-more][open] .review-body').waitFor()
    await sleep(2000)
    await details.click()
    await page.mouse.move(0,0)
    await page.locator('[data-review-more][open]').waitFor({state:'detached'})
  })
}

try {
  let ready = false
  for (let i=0;i<150 && !ready;i++) {
    await sleep(100)
    ready = await fetch(base+'/healthz').then(r=>r.json()).then(r=>r.mode==='test').catch(()=>false)
  }
  assert(ready && app.exitCode === null,'Expected a fresh local test server')
  browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome'})
  await record(undefined, faq)

  // Log in only in an unrecorded context, using the disposable local seed.
  const auth = await context()
  const login = await auth.newPage()
  await login.goto('/signin')
  await login.fill('#email','phaedrus@example.com')
  await login.fill('#password','know-thyself')
  await login.locator('main form button').first().click()
  await login.waitForURL('**/study**')
  const state = await auth.storageState()
  await auth.close()
  await record(state, learning)
  await record(state, study)
} finally {
  await browser?.close()
  app.kill()
  rmSync(temp,{recursive:true,force:true})
}
