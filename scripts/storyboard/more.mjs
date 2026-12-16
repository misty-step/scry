// Alternate entry points and return trips on the same disposable test server.
export default async function more({page, signup, demo, snap, phone}) {
  const at = selector => page.locator(selector)
  const press = locator => phone ? locator.tap() : locator.click()
  const open = selector => press(at(selector))
  const frame = (id, ...args) => snap('more-' + id, ...args)

  await signup()
  await open('[data-trial]')
  await at('form[action="/signup/card"]').waitFor()
  await frame('upgrade', 'Trial and billing', 'Upgrade from Study', 'Open the trial indicator in the header',
    ['Trial terms', 'Card form', 'Return to Study'])
  await open('main a[href="/study"]')
  await open('[data-create-own]')
  await at('[data-ask-input]').fill('Why can I recognize a word but struggle to recall it?')
  await open('button[formaction="/learn/later"]')
  await at('.saved-question').waitFor()
  await page.goto('/study')
  await at('.queued-reading').waitFor()
  await frame('queued', 'Ask a question', 'Waiting in Study', 'Return to Study after saving the first question',
    ['Question composer', 'Queued question', 'Starter sets'])

  // A completed review on one card makes optional practice available
  // before the next scheduled review. Use the same topic link twice.
  await open('.queued-reading')
  await open('.saved-question button')
  await open('.first-lesson button')
  const link = await at('.first-lesson a[href*="/check"]').getAttribute('href')
  const topic = '/study/idea/' + link.split('/')[2]
  const answer = async text => {
    await at('[data-learn], [data-asking]').waitFor()
    if (await at('[data-learn]').isVisible()) await open('[data-learn-done]')
    await at('[data-session]:not([data-unconfirmed-card]) #answer').fill(text)
    await open('[data-check]')
    await at('[data-review]').waitFor()
  }
  await page.goto(topic)
  await answer('The word feels familiar when I see it.')
  await open('[data-next]')
  await at('[data-session-done]').waitFor()
  await page.goto(topic)
  await open('.done-next summary')
  const practice = 'Keep practicing'
  await frame('nothing-due', practice, 'Nothing due', 'Revisit a finished topic and check the next review time',
    ['Next review', 'Practice action'])
  await open('[data-done-continue]')
  await answer('Recognition gives me a cue.')
  await frame('extra', practice, 'Extra practice', 'Practice the card again before it is due',
    ['Practice result', 'Feedback', 'Finish session'])
  await open('[data-next]')
  await at('[data-done-practice]').waitFor()
  await open('.continue-fold summary')
  await frame('practice-done', practice, 'Practice complete', 'Finish the extra review and expand More practice',
    ['Practice count', 'Outcome', 'More practice'])

  await demo()
  await page.goto('/diagrams')
  await press(at('.diagram-switch a:not([aria-current])').first())
  await page.waitForURL('**/diagrams/*')
  await open('[data-diagram-next]')
  await frame('diagram', 'Explore a concept', 'A second diagram', 'Switch diagrams and advance one step',
    ['Diagram switcher', 'Step diagram', 'Playback controls'])

  const restore = 'Restore a card'
  await page.goto('/library?view=topics')
  if (phone) await open('.idea-picker:not([open]) > summary')
  const search = at(phone ? '#q-picker' : '#q')
  await search.fill('hydration')
  await search.press('Enter')
  await at('.item-row .row-main').first().waitFor()
  await frame('card-search', restore, 'Search by card', 'Search the topic outline for hydration',
    ['Topic search', 'Card result', 'Answer preview'])
  await press(at('.item-row .row-main').first())
  await open('form[action$="/remove"] button')
  await page.waitForURL('**/library/ideas/*?ok=removed')
  await frame('removed', restore, 'Card removed', 'Remove the card from its editor',
    ['Removal notice', 'Topic header', 'Remaining cards'], {viewport:true})
  await page.goto('/settings')
  await at('[data-recently-removed]').evaluate(el => el.scrollIntoView({block:'center'}))
  await frame('recover', restore, 'Recently removed', 'Find the removed card in Settings',
    ['Removed cards', 'Recovery period', 'Restore button'], {viewport:true})
  await open('[data-removed=card] button')
  await page.waitForURL('**/settings?ok=restored')
  await frame('restored', restore, 'Back in the library', 'Restore the card',
    ['Restoration notice', 'Settings navigation'], {viewport:true})

  // Pause one real subject and inspect the reversible change.
  await signup()
  for (const set of ['nato-alphabet','kitchen-numbers']) {
    await open('#' + set + ' .tile-add')
    await at('#' + set + ' [data-added]').waitFor()
  }
  await open('[data-shelf-bar] a')
  await open('[data-study-topic] button')
  await at('[data-topic-note]').waitFor()
  await frame('switch','Change the subject','A different topic','Pause the current topic',
    ['Topic header','Pause topic','Undo'],{viewport:true})
  await open('[data-topic-note] a')
  await at('#paused-topics[open]').waitFor()
  await page.evaluate(()=>scrollTo(0,0))
  await frame('resume','Change the subject','Paused topics','Find a paused topic in Topics',
    ['Paused topics','Resume','Topic filters'],{viewport:true})
  await open('#paused-topics button')
  await at('#paused-topics').waitFor({state:'detached'})
}
