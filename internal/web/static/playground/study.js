// Every staged response includes its feedback. No learner text, scoring,
// account or scheduling calls.
(() => {
  const cards = [
    {
      question: 'Why are delayed, cue-only judgments of learning more accurate than immediate ones?',
      examples: [
        {
          said: 'You’ve had time to forget. Right away, the answer is still fresh.',
          grade: 'Almost',
          point: 'You explained the wait. The missing step is recall.',
          why: 'Seeing only the cue makes you <strong>try to bring back the answer</strong>. Whether you can retrieve it now is a clue to whether you’ll remember it later.'
        },
        {
          said: 'With only the cue, I have to pull the answer from memory once it’s faded from my thoughts.',
          grade: 'Correct',
          point: 'You connected the delay to the act of recall.',
          why: 'Right after studying, the answer can still be in working memory. A later attempt with just the cue is closer to the test you’re predicting.'
        },
        {
          said: 'Waiting makes every memory stronger.',
          grade: 'Incorrect',
          point: 'Waiting changes what you can measure.',
          why: 'You may forget during the delay. When you see just the cue, you can check whether you can <strong>bring the answer back</strong> on your own.'
        }
      ]
    },
    {
      question: 'You learned that “bosco” means “forest.” How would you check if you’ll remember it tomorrow?',
      examples: [
        {
          said: 'Wait a while, then read the pair again and see if it looks familiar.',
          grade: 'Almost',
          point: 'Keep the delay. Cover “forest.”',
          why: 'The translation can look familiar even if you can’t produce it. Look at “bosco” alone and <strong>try to say the meaning</strong> before you check.'
        },
        {
          said: 'Hide the translation and say it straight away.',
          grade: 'Almost',
          point: 'You hid the answer. Give it time to fade.',
          why: 'You may still hear “forest” in your head. Study a few other words first, then try to translate “bosco” without help.'
        },
        {
          said: 'Study other words, then look at “bosco” alone and try to say the meaning.',
          grade: 'Correct',
          point: 'You gave yourself a fair test.',
          why: 'With the translation out of sight and a few words in between, you have to retrieve “forest” from memory.'
        }
      ]
    }
  ]
  const phases = ['Queued', 'Learning', 'Mastering']
  const prompts = ['What do I want to know?', 'What am I coming to understand?', 'What do I want to keep?']
  const readings = [
    {
      title: 'Paired associations',
      point: 'One word can bring back another.',
      why: 'Study the pair. Hide the translation, then try to recall it from the Italian word alone.'
    },
    {
      title: 'Direction of recall',
      point: 'A memory can be easier to reach from one side.',
      why: 'If you always translate into English, try the reverse. Hide the Italian word and start with the English cue.'
    }
  ]
  const lessons = [
    {
      title: 'Judgments of learning',
      point: 'Familiarity can fool you.',
      why: 'Study this pair, then hide the answer. Imagine coming back in an hour. Could you still produce the missing word?'
    },
    {
      title: 'Retrieval practice',
      point: 'Bring the word back yourself.',
      why: 'Study the pair, then hide the translation. Say the missing word before you look again.'
    }
  ]
  const symbols = {
    Correct: 'M7 12l3 3 7-7',
    Almost: 'M6.5 12.5c4-7 7 6 11-1',
    Incorrect: 'M8 8l8 8m0-8-8 8'
  }

  let card, sample, phase, covered, reading, fromTopics
  window.studyPosition = () => [card, sample, phase, covered, reading, fromTopics].join('')
  window.restoreStudy = code => {
    const safe = typeof code === 'string' && /^[01][012][012][01]{3}$/.test(code) ? code : '001000'
    ;[card, sample, phase, covered, reading, fromTopics] = Array.from(safe, Number)
  }
  window.resetStudy = () => window.restoreStudy()
  window.resetStudy()

  const moon = n => `<span aria-hidden="true" class="ps-moon ps-moon-${n}"></span>`
  const head = n => {
    const ticks = cards.map((_, i) => `<i class="${i < card ? 'past' : i === card ? 'current' : ''}"></i>`).join('')
    const status = n === 0 ? phases[n] : `${phases[n]} · Card ${card + 1} of ${cards.length}`
    return `<button class="ps-head" data-ps-action="meter" aria-label="Learning science · ${status}" aria-expanded="false">
      ${moon(n)}<span>Learning science</span>
      <span class="ps-meter" aria-hidden="true">${n ? ticks : ''}<span class="ps-meter-label">${status}</span></span>
    </button>`
  }

  function question() {
    const {question, examples} = cards[card]
    return `<h1 class="ps-display">${question}</h1>
      <div class="ps-samples" role="group" aria-label="Choose a sample answer">
        <p class="ps-caption">Choose a sample answer</p>
        ${examples.map(({said}, i) => `<button class="ps-choice" data-ps-action="choose" data-index="${i}">
          <span aria-hidden="true">${String.fromCharCode(65 + i)}</span>${said}
        </button>`).join('')}
      </div>`
  }

  function answer() {
    const {question, examples} = cards[card]
    const {said, grade, point, why} = examples[sample]
    return `<h1 class="ps-prompt">${question}</h1>
      <blockquote class="ps-response"><span class="ps-caption">Your answer</span>“${said}”</blockquote>
      <div class="ps-result">
        <div class="ps-verdict" data-grade="${grade}">
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9.5"/><path d="${symbols[grade]}"/>
          </svg>${grade}
        </div>
        <h2 class="ps-point">${point}</h2>
        <p class="ps-copy">${why}</p>
      </div>
      <div class="ps-actions">
        <button class="quiet" data-ps-action="example">See example</button>
        <button class="primary" data-ps-action="next">${card === 0 ? 'Next card' : 'Finish'}</button>
      </div>`
  }

  function lesson() {
    const {title, point, why} = fromTopics ? readings[reading] : lessons[card]
    const [cue, meaning] = fromTopics && reading === 1 ? ['moon', 'luna'] : ['luna', 'moon']
    return `<p class="ps-caption">${title}</p>
      <h1 class="ps-display">${point}</h1>
      <p class="ps-copy">${why}</p>
      <figure class="ps-pair">
        <div class="ps-words">
          <span><small class="ps-caption">Cue</small>${cue}</span>
          <span aria-live="polite"><small class="ps-caption">Answer</small>
            ${covered ? '<span class="ps-blank" aria-label="Hidden" role="img">?</span>' : meaning}</span>
        </div>
        <button class="quiet" data-ps-action="hide">${covered ? 'Show answer' : 'Hide answer'}</button>
      </figure>
      <div class="ps-actions">
        <button class="primary" data-go="${fromTopics ? 'topics' : 'answer'}">${fromTopics ? 'Back to topics' : 'Back to answer'}</button>
      </div>`
  }

  function topics() {
    const rows = phase === 0 ? readings : [lessons[phase - 1]]
    return `<section class="ps ps-topics">
      <h1 class="ps-display">Topics</h1>
      <div class="ps-filters" role="group" aria-label="Choose a learning phase">
        ${phases.map((name, i) => `<button aria-pressed="${i === phase}" data-ps-action="phase" data-index="${i}">${moon(i)}${name}</button>`).join('')}
      </div>
      <div class="ps-index" aria-live="polite">
        <h2 class="ps-point">${prompts[phase]}</h2>
        ${rows.map(({title}, i) => `<button class="ps-topic" data-ps-action="topic" data-index="${i}">
          <span><small class="ps-caption">Learning science</small>${title}</span>
          <span class="ps-link">${phase === 0 ? 'Read' : 'Study'}</span>
        </button>`).join('')}
      </div>
    </section>`
  }

  function finish() {
    return `<section class="ps ps-finish">
      <div class="ps-endmark" aria-hidden="true">${[0,1,2].map(moon).join('')}</div>
      <h1 class="ps-display">That’s it for today.</h1>
      <p class="ps-copy">Tomorrow, try translating “bosco” before you look.</p>
      <button class="primary" data-go="cover">Done</button>
    </section>`
  }

  window.studyView = screen => {
    if (screen === 'topics') return topics()
    if (screen === 'finish') return finish()
    if (!['study', 'answer', 'lesson'].includes(screen)) return ''
    const queued = screen === 'lesson' && fromTopics
    const content = screen === 'lesson' ? lesson() : screen === 'answer' ? answer() : question()
    return `<section class="ps ps-${screen}">
      ${head(queued ? 0 : card + 1)}
      <div class="ps-main">${content}</div>
    </section>`
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('button[data-ps-action]')
    if (!button) return
    const index = Number(button.dataset.index)
    switch (button.dataset.psAction) {
      case 'choose':
        sample = index
        covered = fromTopics = 0
        return window.go('answer')
      case 'example':
        covered = fromTopics = 0
        return window.go('lesson')
      case 'next':
        if (card === 1) return window.go('finish')
        card = 1
        sample = covered = fromTopics = 0
        return window.go('study')
      case 'phase':
        phase = index
        break
      case 'topic':
        covered = 0
        if (phase === 0) {
          reading = index
          fromTopics = 1
          return window.go('lesson')
        }
        fromTopics = sample = 0
        card = phase - 1
        return window.go('study')
      case 'hide':
        covered = 1 - covered
        break
      case 'meter':
        button.setAttribute('aria-expanded', button.getAttribute('aria-expanded') !== 'true')
        return
    }
    const action = button.dataset.psAction
    window.refreshStudy()
    const selector = action === 'phase' ? '[aria-pressed="true"]' : ''
    document.querySelector(`.ps [data-ps-action="${action}"]${selector}`)?.focus({preventScroll: true})
  })
  document.addEventListener('focusout', event => {
    if (event.target.matches('.ps-head')) event.target.setAttribute('aria-expanded', 'false')
  })
})()
