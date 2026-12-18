import assert from 'node:assert/strict'

// Seed the isolated test account through the same API as the learner’s agents.
// No production credentials or database access are required.
export async function fixture(page, base) {
  const api = async (route, data) => {
    const response = await page.request.fetch(base + '/api/v1/' + route, {
      method: data ? 'POST' : 'GET',
      headers: {Authorization: 'Bearer scry_demo_reading_agent_token'}, data
    })
    assert.ok(response.ok(), route + ' returned ' + response.status())
    return response.json()
  }
  async function topic(idea, cards) {
    const {ids} = await api('items', {items: cards.map(card => ({...card, idea}))})
    return (await api('items/' + ids[0])).item.idea_id
  }
  const memory = await topic('Learning science', [
    {
      question: 'Why do delayed cue-only judgments of learning predict recall better than immediate ratings?',
      answer: 'You must retrieve the answer from long-term memory using the cue alone. An immediate rating may just reflect what is still fresh.',
      ideaResources: [{kind: 'explainer', title: 'Try a word pair', body: 'Study river and glass. Wait five minutes. Can you recall the second word when you see only river?'}]
    },
    {question: 'What is a retrieval cue?', answer: 'A hint that helps bring a memory to mind.'},
    {question: 'What is the spacing effect?', answer: 'Practice spread over time leads to better retention than practice crammed into one sitting.'}
  ])
  const verse = await topic('Poetry', [
    {question: 'Recite the opening line of Shakespeare’s Sonnet 18.', answer: 'Shall I compare thee to a summer’s day?', exact: true}
  ])
  const {ideas} = await api('ideas?q=TCP')
  return {memory, verse, tcp: ideas.find(i => /TCP three-way handshake/.test(i.title)).id, topic}
}

export default async function study({page, base, demo, snap, phone}) {
  const q = selector => page.locator(selector)
  const click = selector => q(selector).click()
  const go = path => page.goto(base + path)
  const study = id => go('/study/idea/' + id)
  const frame = group => (id, title, action, components, options) => snap('study-' + id, group, title, action, components, options)
  const answer = frame('Answer a question')
  const feedback = frame('Understand a mistake')
  const tools = frame('Inspect a review')
  const lesson = frame('Check understanding')
  const grades = frame('Finish a session')
  const exact = frame('Recall exact words')
  const explain = frame('Learn with a diagram')
  const explore = frame('Explore a concept')
  const submit = async text => {
    await q('#answer').fill(text)
    await click('[data-check]')
    await q('[data-review]').waitFor()
  }
  async function recall() {
    await q('[data-learn], [data-asking]').waitFor()
    if (await q('[data-learn]').isVisible()) await click('[data-learn-done]')
    await q('[data-session]:not([data-unconfirmed-card]) #answer').waitFor()
  }
  await demo()
  const {memory, verse, tcp, topic} = await fixture(page, base)
  await study(memory)
  await recall()
  await answer('question', 'Question', 'Start a focused session', ['Topic header', 'Session progress', 'Answer field', 'Microphone'])
  await click('[data-session-gauge] summary')
  await answer('progress', 'Session progress', 'Open the ticks to see what remains', ['Session progress', 'Remaining cards'])
  await click('[data-session-gauge] summary')
  const control = phone ? '[data-card-tools] > summary' : '[data-shortcuts] > summary'
  await click(control)
  await answer('controls', 'Study controls', 'Open keyboard shortcuts or phone card actions', ['Keyboard shortcuts', 'Card actions'], {viewport:true})
  await click(control)

  await q('#answer').fill('Waiting gives you time to forget. An immediate judgment tells you what is fresh.')
  await answer('typing', 'Draft answer', 'Type a partial explanation', ['Answer field', 'Microphone', 'Check button', 'Teach me'])

  // Hold a real request and let the app show its actual slow and failed states.
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/study/answer', async route => {
    await held
    await route.abort('failed')
  }, {times:1})
  await click('[data-check]')
  await q('[data-status]:not(:empty)').waitFor()
  await answer('pending', 'Checking', 'Submit the answer', ['Progress indicator', 'Answer field'])
  release()
  await q('[data-status][data-failed]').waitFor()
  await answer('retry', 'Connection interrupted', 'Lose the connection while checking', ['Error message', 'Preserved answer', 'Check button'])

  await click('[data-check]')
  await q('[data-verdict="close"]').waitFor()
  await q('[data-explanation]:not(:empty)').waitFor()
  await feedback('almost', 'Almost', 'Retry the same answer', ['Verdict', 'Explanation', 'Key distinction', 'Quick check'])
  await click('[data-explain]')
  await feedback('compact', 'Short correction', 'Close Why?', ['Verdict', 'Key distinction', 'Review actions'])
  await click('[data-explain]')
  await q('#review-question').fill('What changes if I see both words?')
  await click('[data-review-ask] button:not([formaction])')
  await q('[data-last-reply]').waitFor()
  await feedback('reply', 'Follow-up', 'Ask about the missing distinction', ['Explanation', 'Tutor reply', 'Follow-up field'])

  await click('[data-explain]')
  await click('[data-review-more] > summary')
  await tools('details', 'Answer details', 'Close Why and open Details', ['Answer comparison', 'Review actions', 'Study materials'])
  await click('[data-review-example] > summary')
  await tools('example', 'Worked example', 'Open Example', ['Example steps', 'Answer comparison'])
  await click('[data-review-visual] > summary')
  await q('[data-diagram-live]').waitFor()
  await tools('diagram', 'Illustrated example', 'Expand Diagram', ['Diagram', 'Playback controls', 'Review actions'])
  await click('[data-review-materials] > summary')
  await tools('materials', 'Study materials', 'Open Study materials', ['Notes', 'Study materials'])
  await click('.schedule-strip')
  await tools('schedule', 'Review schedule', 'Inspect the next review date', ['Review history', 'Review date', 'Memory stability'])
  await click('.schedule-strip')
  await click('[data-card-tools] > summary')
  await click('[data-edit-toggle]')
  await tools('edit', 'Edit card', 'Choose Edit card from More', ['Question editor', 'Answer editor', 'Idea field', 'Save button'])
  await click('[data-edit-toggle]')

  await click('[data-learn-concept]')
  await q('#tutor-title').waitFor()
  await lesson('tutor', 'Concept lesson', 'Open Learn this concept', ['Concept explanation', 'Worked example', 'Quick check'])
  await click('#simpler summary')
  await lesson('simpler', 'Simpler explanation', 'Request a simpler explanation', ['Simpler explanation', 'Worked example'])
  await click('.tutor-action[data-learn-concept]')
  await q('#check-answer').waitFor()
  await lesson('check', 'Quick check', 'Try another question without a grade', ['Practice label', 'Question', 'Answer field'])
  await q('#check-answer').fill('Whether I still remember the pair.')
  await click('[data-check]')
  await q('.fit-result').waitFor()
  await lesson('result', 'Practice result', 'Check the practice answer', ['Verdict', 'Key idea', 'Return to review'])
  await click('.check-comparison summary')
  await lesson('compare', 'Compare answers', 'Expand the comparison', ['Answer comparison', 'Example', 'Practice result'])
  await click('.fit-result .tutor-return')
  await q('[data-review]').waitFor()
  await click('[data-next]')
  await recall()
  await submit('A hint that helps bring a memory to mind.')
  await q('[data-verdict="right"]').waitFor()
  await grades('correct', 'Correct', 'Answer the next card correctly', ['Verdict', 'Next card'])
  await click('[data-review-more] > summary')
  await grades('correct-open', 'Correct answer details', 'Expand Correct', ['Answer comparison', 'Review actions'])
  await click('[data-next]')
  await recall()
  await submit('Repeating a fact several times in the same sitting.')
  await q('[data-verdict="missed"]').waitFor()
  await grades('incorrect', 'Incorrect', 'Check an incorrect answer', ['Verdict', 'Explanation', 'Finish session'])
  await click('[data-next]')
  await q('[data-session-done]').waitFor()
  await grades('done', 'Session complete', 'Finish the session', ['Next review', 'Session summary', 'More practice'])

  await study(verse)
  await recall()
  await exact('exact', 'Exact text', 'Start a word-for-word card', ['Exact text label', 'Answer field', 'Reveal'])
  await submit('Shall I compare you to a day?')
  await q('#word-comparison').waitFor()
  await exact('diff', 'Word comparison', 'Check an incomplete line', ['Word comparison', 'Missing words', 'Again button'])
  await click('[data-again]')
  await q('[data-reveal]').waitFor()
  await click('[data-reveal]')
  await q('[data-review]').waitFor()
  await exact('revealed', 'Answer revealed', 'Choose Again, then Reveal', ['Reveal', 'Correct answer', 'Practice notice'])

  await study(tcp)
  if (await q('[data-learn-stuck]').isVisible()) await click('[data-learn-stuck]')
  else if (await q('[data-teach]').isVisible()) await click('[data-teach]')
  await q('[data-learn] [data-diagram-live]').waitFor()
  await explain('lesson', 'Teach me', 'Ask for a lesson before answering', ['Diagram', 'Concept explanation', 'Lesson controls'])
  await click('[data-diagram-next]')
  await explain('lesson-step', 'Next step', 'Advance the diagram one step', ['Diagram', 'Playback controls'])
  await click('[data-learn-chat] summary')
  await q('#learn-ask').fill('Why does the client send a final acknowledgment?')
  await click('[data-learn-ask-send]')
  await q('[data-learn-thread]').waitFor()
  await explain('lesson-ask', 'Ask the tutor', 'Send a question about the diagram', ['Tutor reply', 'Follow-up field', 'Diagram'])
  await click('.learn-more summary')
  await explain('lesson-why', 'Why it matters', 'Connect the example to the key idea', ['Explanation', 'Tutor reply'])

  await go('/concepts/' + memory + '/studio')
  await q('[data-concept-studio]').waitFor()
  await explore('studio', 'Concept studio', 'Open the concept studio', ['Card explorer', 'Practice concept', 'Further study'])
  await q('.studio-keys a:not([aria-current])').first().click()
  await explore('explorer', 'Card explorer', 'Inspect another card', ['Card explorer', 'Card selector', 'Open card'])
  await go('/diagrams')
  await q('[data-diagram-live]').waitFor()
  await explore('diagrams', 'Diagram gallery', 'Open the diagram gallery', ['Diagram switcher', 'Diagram', 'Playback controls'])

  const flag = frame('Flag a question')
  const literature = await topic('Literature', [{
    question: 'Who wrote Middlemarch, and in which century was it published?',
    answer: 'George Eliot. The nineteenth century.'
  }])
  await study(literature)
  await q('[data-phase="preview"]').waitFor()
  const id = await q('[data-session]').getAttribute('data-feedback-card')
  await flag('compound', 'Two facts in one question', 'Start the literature set', ['First look', 'Flag question'])
  await click('[data-card-feedback]')
  await page.getByLabel('Asks more than one thing').check()
  await page.getByLabel('Suggest a split').check()
  await flag('flag', 'Flag question', 'Choose what needs fixing', ['Question feedback', 'Optional note'], {viewport:true})
  await click('[data-flag-form] button[type=submit]')
  await q('[data-card-feedback][data-sent]').waitFor()
  await flag('flagged', 'Feedback sent', 'Send and stay on this question', ['Flag question', 'Confirmation'])
  await go('/library/items/' + id)
  await click('#question-feedback summary')
  await flag('flag-history', 'Recent question feedback', 'Open the reports on this card', ['Question feedback', 'Edit card'], {viewport:true})
  await study(literature)
  await recall()
  await submit('George Eliot in the nineteenth century.')
  await click('[data-next]')
  await q('[data-session]:not(.session-review), [data-session-done], .done, .empty-state').first().waitFor()
  await go('/settings/repairs')
  for (let tryNo = 0; tryNo < 8 && !await q('.repair ol').count(); tryNo++) {
    await page.waitForTimeout(550)
    await page.reload()
  }
  await q('.repair ol').waitFor()
  await flag('split', 'Two separate questions', 'Review the split after study', ['Question repairs', 'Review answers', 'Apply split'])
  await click('.repair-actions [value=apply]')
  await q('.repair-actions [value=undo]').waitFor()
  await flag('split-saved', 'Split applied', 'Open the second card or undo', ['Question repairs', 'Undo split'])
  await click('.repair-actions [value=undo]')
  await page.getByText('Undone', {exact:true}).waitFor()
}
