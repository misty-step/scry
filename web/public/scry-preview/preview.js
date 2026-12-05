(function () {
  const decks = [
    {
      id: 'distributed',
      name: 'Distributed Systems',
      tag: 'Systems',
      due: 14,
      total: 184,
      retention: 92,
      curve: [84, 86, 88, 87, 90, 91, 92],
      sampleQ: 'What invariant does Raft enforce through its Log Matching Property?',
      sampleA: 'If two logs contain an entry with the same index and term, then the logs are identical in all entries up through that index.'
    },
    {
      id: 'typography',
      name: 'Editorial Typography',
      tag: 'Design',
      due: 8,
      total: 96,
      retention: 94,
      curve: [89, 90, 91, 92, 93, 93, 94],
      sampleQ: 'Why do high-contrast serifs require tighter tracking at display sizes?',
      sampleA: 'At large point sizes, default sidebearings scale proportionally and appear overly airy; negative tracking restores optical word cohesion.'
    },
    {
      id: 'linear',
      name: 'Linear Algebra',
      tag: 'Math',
      due: 11,
      total: 142,
      retention: 88,
      curve: [82, 83, 85, 84, 86, 87, 88],
      sampleQ: 'When is a real symmetric matrix positive definite?',
      sampleA: 'When all of its eigenvalues are strictly positive, equivalently xᵀAx > 0 for every non-zero vector x.'
    },
    {
      id: 'japanese',
      name: 'Japanese Kanji Core',
      tag: 'Languages',
      due: 5,
      total: 320,
      retention: 91,
      curve: [86, 88, 87, 89, 90, 90, 91],
      sampleQ: 'What is the reading and meaning of 静寂?',
      sampleA: 'せいじゃく (seijaku) — silence, stillness, quiet serenity.'
    },
    {
      id: 'compilers',
      name: 'Compiler Passes',
      tag: 'Systems',
      due: 3,
      total: 74,
      retention: 89,
      curve: [81, 84, 85, 86, 87, 88, 89],
      sampleQ: 'What problem does Static Single Assignment (SSA) form simplify?',
      sampleA: 'Def-use chains become explicit because every variable is assigned exactly once, simplifying dead-code elimination and constant propagation.'
    },
    {
      id: 'color',
      name: 'Perceptual Color',
      tag: 'Design',
      due: 0,
      total: 64,
      retention: 96,
      curve: [92, 93, 94, 95, 95, 96, 96],
      sampleQ: 'Why does OKLCH outperform HSL for UI color scales?',
      sampleA: 'OKLCH is perceptually uniform: changing hue at constant lightness preserves apparent contrast.'
    }
  ];

  const deckDescriptions = {
    distributed: 'Keep replicas in agreement.',
    typography: 'Set type for the page.',
    linear: 'Work with vectors and matrices.',
    japanese: 'Recall everyday kanji.',
    compilers: 'Follow code through a compiler.',
    color: 'Build consistent color scales.'
  };

  const presets = {
    prose: {
      hint: 'Plain prose',
      front: 'Why does spaced repetition outperform massed study for long-term recall?',
      back: 'Retrieving a memory near the threshold of forgetting strengthens consolidation and extends the subsequent stability interval.',
      bridges: ['FSRS Stability Curve', 'Testing Effect', 'Desirable Difficulty', 'Active Recall']
    },
    cloze: {
      hint: 'Wrap deletions in {{...}}',
      front: 'In FSRS, {{stability}} is the interval in days at which retrievability drops to {{90%}}.',
      back: 'Stability measures memory durability; higher stability means slower decay along the forgetting curve.',
      bridges: ['FSRS-5 Parameters', 'Retrievability Decay', 'Target Retention']
    },
    code: {
      hint: 'Monospace syntax',
      front: 'const nextInterval = (S, R) => Math.round(S * (Math.pow(R, -1 / 0.5) - 1));',
      back: 'Computes the review interval in days from memory stability S and desired retention R.',
      bridges: ['FSRS Scheduler', 'Power-Law Forgetting', 'Pure Functions']
    },
    math: {
      hint: 'Symbolic expression',
      front: 'R(t, S) = (1 + t / (9 · S))⁻¹',
      back: 'FSRS power-law retrievability function relating elapsed time t and stability S.',
      bridges: ['Forgetting Curve', 'Linear Algebra', 'Bayesian Updating']
    }
  };

  let activeTag = 'All';
  let searchQuery = '';
  let activeMode = 'prose';
  let previewFace = 'front';
  let linkedBridges = new Set(['FSRS Stability Curve', 'Testing Effect']);
  const storageKey = 'scry-footer-library-preview-v1';
  const defaults = { cap: 50, retention: 90, reminder: '09:00', theme: 'light' };
  const saved = readState();
  const settings = { ...defaults, ...saved.settings };
  const createdCards = saved.cards ?? [];
  const drafts = new Map();
  const darkPreference = window.matchMedia('(prefers-color-scheme: dark)');

  for (const deck of decks) {
    deck.due = saved.due?.[deck.id] ?? deck.due;
  }
  decks[0].total += createdCards.length;

  function readState() {
    try {
      return JSON.parse(localStorage.getItem(storageKey)) ?? {};
    } catch {
      return {};
    }
  }

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        settings,
        cards: createdCards,
        due: Object.fromEntries(decks.map(deck => [deck.id, deck.due]))
      }));
      return true;
    } catch {
      return false;
    }
  }

  function selectButtons(group, selected) {
    for (const button of group.querySelectorAll('button')) {
      const active = selected(button);
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  let activeStudyDeck = null;
  let studyRevealed = false;
  let studyOpener;
  let activeCreatedCard;
  let saveTimeout;

  const deckGrid = document.getElementById('deckGrid');
  const deckSearch = document.getElementById('deckSearch');
  const tagFilters = document.getElementById('tagFilters');
  const frontInput = document.getElementById('frontInput');
  const backInput = document.getElementById('backInput');
  const bridgePills = document.getElementById('bridgePills');
  const previewBody = document.getElementById('previewBody');
  const previewBridges = document.getElementById('previewBridges');
  const previewFaceName = document.getElementById('previewFaceName');
  const previewModeLabel = document.getElementById('previewModeLabel');
  const modeHint = document.getElementById('modeHint');
  const bridgeCountHint = document.getElementById('bridgeCountHint');
  const saveStatus = document.getElementById('saveStatus');

  function sparklineSVG(points) {
    const w = 140, h = 28, min = 78, max = 100;
    const step = w / (points.length - 1);
    const coords = points.map((p, i) => {
      const x = (i * step).toFixed(1);
      const y = (h - ((p - min) / (max - min)) * (h - 4) - 2).toFixed(1);
      return `${x},${y}`;
    });
    const d = 'M ' + coords.join(' L ');
    const last = coords[coords.length - 1].split(',');
    return `<svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${last[0]}" cy="${last[1]}" r="2.5" fill="var(--accent)" />
    </svg>`;
  }

  function renderDecks() {
    const q = searchQuery.trim().toLowerCase();
    const filtered = decks.filter(d => {
      const matchTag = activeTag === 'All' || d.tag === activeTag;
      const matchQuery = !q || d.name.toLowerCase().includes(q) || d.tag.toLowerCase().includes(q);
      return matchTag && matchQuery;
    });

    if (!filtered.length) {
      deckGrid.innerHTML = `<div class="empty-state">No decks match “${escapeHtml(searchQuery.trim())}”.</div>`;
    } else {
      deckGrid.innerHTML = filtered.map(d => `
        <article class="deck-card">
          <div class="deck-top">
            <div>
              <h3 class="deck-name">${d.name}</h3>
              <p class="deck-tag">${deckDescriptions[d.id]}</p>
            </div>
            <span class="due-count ${d.due === 0 ? 'clear' : ''}">${d.due} due</span>
          </div>
          <div class="deck-spark-row">
            <div class="sparkline-wrap">${sparklineSVG(d.curve)}</div>
            <div class="retention-stat">
              <span class="retention-val">${d.retention}%</span>
              <span class="retention-label">retention</span>
            </div>
          </div>
          <div class="deck-footer">
            <span class="deck-total">${d.total} cards</span>
            <button type="button" class="btn ${d.due > 0 ? 'btn-primary' : ''}" data-study-id="${d.id}">
              ${d.due > 0 ? 'Study due' : 'Review deck'}
            </button>
          </div>
        </article>
      `).join('');
    }
    updateColophon();
  }

  function updateColophon() {
    const totalDue = decks.reduce((sum, d) => sum + d.due, 0);
    document.getElementById('colophonDecks').textContent = decks.length;
    document.getElementById('colophonDue').textContent = totalDue;
    document.getElementById('colophonRetention').textContent = settings.retention + '%';
  }

  // Composer logic
  function loadMode(mode) {
    activeMode = mode;
    const preset = presets[mode];
    const draft = drafts.get(mode) ?? {
      front: preset.front,
      back: preset.back,
      bridges: new Set(preset.bridges.slice(0, 2))
    };
    modeHint.textContent = preset.hint;
    frontInput.value = draft.front;
    backInput.value = draft.back;
    frontInput.classList.toggle('mono', mode === 'code');
    backInput.classList.toggle('mono', mode === 'code');
    linkedBridges = draft.bridges;
    renderBridges();
    renderPreview();
  }

  function renderBridges() {
    const list = presets[activeMode].bridges;
    bridgeCountHint.textContent = `${linkedBridges.size} linked`;
    bridgePills.innerHTML = list.map(b => {
      const isLinked = linkedBridges.has(b);
      return `<button type="button" class="bridge-pill ${isLinked ? 'linked' : ''}" data-bridge="${b}" aria-pressed="${isLinked}">
        <span>${isLinked ? '✓' : '+'}</span>
        <span>${b}</span>
      </button>`;
    }).join('');
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderPreview() {
    previewModeLabel.textContent = `${capitalize(activeMode)} preview`;
    previewFaceName.textContent = capitalize(previewFace);
    const frontText = frontInput.value.trim() || 'Write a prompt...';
    const backText = backInput.value.trim() || 'Write a response...';

    previewBody.className = 'preview-body';
    if (activeMode === 'code') {
      const content = previewFace === 'front' ? frontText : backText;
      previewBody.innerHTML = previewFace === 'front'
        ? `<pre class="preview-code">${escapeHtml(content)}</pre>`
        : `<p>${escapeHtml(content)}</p>`;
    } else if (activeMode === 'math') {
      const content = previewFace === 'front' ? frontText : backText;
      previewBody.innerHTML = previewFace === 'front'
        ? `<div class="preview-math">${escapeHtml(content)}</div>`
        : `<p>${escapeHtml(content)}</p>`;
    } else if (activeMode === 'cloze') {
      const html = escapeHtml(frontText).replace(/\{\{([^}]+)\}\}/g, (_, inner) => {
        return previewFace === 'front'
          ? `<span class="cloze-blank">[...]</span>`
          : `<span class="cloze-revealed">${inner}</span>`;
      });
      previewBody.innerHTML = previewFace === 'front'
        ? `<p>${html}</p>`
        : `<p>${html}</p><p class="cloze-note">${escapeHtml(backText)}</p>`;
    } else {
      if (previewFace === 'front') {
        previewBody.classList.add('prose-front');
        previewBody.textContent = frontText;
      } else {
        previewBody.textContent = backText;
      }
    }

    const bridgesArr = Array.from(linkedBridges);
    previewBridges.innerHTML = bridgesArr.length
      ? bridgesArr.map(b => `<span class="preview-bridge-chip">↔ ${escapeHtml(b)}</span>`).join('')
      : `<span class="preview-bridge-chip">No bridges linked</span>`;
  }

  // Settings logic
  function updateWorkload() {
    const retFactor = { 85: 0.72, 88: 0.86, 90: 1.0, 92: 1.24, 95: 1.65 }[settings.retention] || 1;
    const estRev = Math.min(settings.cap, Math.round(42 * retFactor));
    const estMin = Math.max(3, Math.round(estRev * 0.21));
    const pct = Math.min(100, Math.round((estRev / 120) * 100));
    document.getElementById('workloadText').textContent = `~${estRev} rev/day · ${estMin} min`;
    document.getElementById('workloadFill').style.width = pct + '%';
    updateColophon();
  }

  function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  function applyTheme(mode) {
    let resolved = mode;
    if (mode === 'auto') {
      resolved = darkPreference.matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', resolved);
    document.getElementById('themeValue').textContent = capitalize(mode);
    const toggle = document.getElementById('headerThemeBtn');
    const label = resolved === 'dark' ? 'Switch to light' : 'Switch to dark';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    selectButtons(document.querySelector('[data-setting="theme"]'), btn => btn.dataset.val === mode);
  }

  // Study Modal
  const studyOverlay = document.getElementById('studyOverlay');
  const studyDeckTitle = document.getElementById('studyDeckTitle');
  const studyQuestion = document.getElementById('studyQuestion');
  const studyAnswer = document.getElementById('studyAnswer');
  const revealBtn = document.getElementById('revealBtn');
  const ratingRow = document.getElementById('ratingRow');

  function openStudy(deckId) {
    const deck = decks.find(d => d.id === deckId) || decks.find(d => d.due > 0) || decks[0];
    studyOpener = document.activeElement;
    activeStudyDeck = deck;
    activeCreatedCard = deck === decks[0] ? createdCards.find(card => !card.reviewed) : undefined;
    studyRevealed = false;
    studyDeckTitle.textContent = `${deck.name} · ${deck.due} due`;
    studyQuestion.textContent = activeCreatedCard
      ? activeCreatedCard.front.replace(/\{\{[^}]+\}\}/g, '[…]')
      : deck.sampleQ;
    studyAnswer.textContent = activeCreatedCard?.back ?? deck.sampleA;
    studyAnswer.hidden = true;
    revealBtn.hidden = false;
    ratingRow.hidden = true;
    studyOverlay.showModal();
    revealBtn.focus();
  }

  function closeStudy() {
    const deckId = studyOpener?.dataset.studyId;
    activeStudyDeck = null;
    studyOverlay.close();
    const fallback = deckId && deckGrid.querySelector(`[data-study-id="${deckId}"]`);
    (studyOpener?.isConnected ? studyOpener : fallback)?.focus();
  }

  function revealStudy() {
    if (!activeStudyDeck || studyRevealed) return;
    studyRevealed = true;
    studyAnswer.hidden = false;
    revealBtn.hidden = true;
    ratingRow.hidden = false;
    ratingRow.querySelector('button').focus();
  }

  function rateStudy(rating) {
    if (!activeStudyDeck || !studyRevealed) return;
    if (activeStudyDeck.due > 0) activeStudyDeck.due -= 1;
    if (activeCreatedCard) {
      activeCreatedCard.reviewed = true;
      activeCreatedCard.rating = rating;
    }
    persist();
    renderDecks();
    closeStudy();
  }

  // Event Listeners
  deckSearch.addEventListener('input', e => {
    searchQuery = e.target.value;
    renderDecks();
  });

  tagFilters.addEventListener('click', e => {
    const btn = e.target.closest('.tag-btn');
    if (!btn) return;
    activeTag = btn.dataset.tag;
    selectButtons(tagFilters, b => b === btn);
    renderDecks();
  });

  deckGrid.addEventListener('click', e => {
    const btn = e.target.closest('[data-study-id]');
    if (btn) openStudy(btn.dataset.studyId);
  });

  document.getElementById('heroStudyBtn').addEventListener('click', () => openStudy());

  document.getElementById('modalityGroup').addEventListener('click', e => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    drafts.set(activeMode, { front: frontInput.value, back: backInput.value, bridges: linkedBridges });
    selectButtons(e.currentTarget, b => b === btn);
    loadMode(btn.dataset.mode);
  });

  document.getElementById('previewFaceGroup').addEventListener('click', e => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    previewFace = btn.dataset.face;
    selectButtons(e.currentTarget, b => b === btn);
    renderPreview();
  });

  frontInput.addEventListener('input', renderPreview);
  backInput.addEventListener('input', renderPreview);

  bridgePills.addEventListener('click', e => {
    const btn = e.target.closest('.bridge-pill');
    if (!btn) return;
    const name = btn.dataset.bridge;
    if (linkedBridges.has(name)) linkedBridges.delete(name);
    else linkedBridges.add(name);
    renderBridges();
    Array.from(bridgePills.children).find(button => button.dataset.bridge === name).focus();
    renderPreview();
  });

  document.getElementById('saveBridgeBtn').addEventListener('click', () => {
    clearTimeout(saveTimeout);
    const front = frontInput.value.trim();
    const back = backInput.value.trim();
    if (!front || !back) {
      saveStatus.textContent = 'Add a prompt and response.';
      (front ? backInput : frontInput).focus();
      return;
    }
    createdCards.push({ front, back, mode: activeMode, bridges: Array.from(linkedBridges) });
    decks[0].total += 1;
    decks[0].due += 1;
    renderDecks();
    saveStatus.textContent = persist()
      ? `Saved to Distributed Systems.`
      : 'Saved for this visit.';
    saveTimeout = setTimeout(() => { saveStatus.textContent = ''; }, 2600);
  });

  function renderSettings() {
    for (const group of document.querySelectorAll('.setting-seg')) {
      selectButtons(group, btn => btn.dataset.val === String(settings[group.dataset.setting]));
    }
    document.getElementById('capValue').textContent = `${settings.cap} cards`;
    document.getElementById('retentionValue').textContent = `${settings.retention}%`;
    document.getElementById('reminderValue').textContent = settings.reminder;
    applyTheme(settings.theme);
    updateWorkload();
  }

  document.querySelectorAll('.setting-seg').forEach(group => {
    group.addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      const key = group.dataset.setting;
      settings[key] = typeof defaults[key] === 'number' ? Number(btn.dataset.val) : btn.dataset.val;
      renderSettings();
      persist();
    });
  });
  darkPreference.addEventListener('change', () => {
    if (settings.theme === 'auto') applyTheme('auto');
  });

  document.getElementById('headerThemeBtn').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    settings.theme = next;
    applyTheme(next);
    persist();
  });

  document.getElementById('closeStudyBtn').addEventListener('click', closeStudy);
  studyOverlay.addEventListener('click', e => { if (e.target === studyOverlay) closeStudy(); });
  studyOverlay.addEventListener('cancel', e => {
    e.preventDefault();
    closeStudy();
  });
  revealBtn.addEventListener('click', revealStudy);
  ratingRow.addEventListener('click', e => {
    const button = e.target.closest('.rate-btn');
    if (button) rateStudy(Number(button.dataset.rate));
  });

  // Global Keyboard Shortcuts
  document.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.repeat) return;
    const inInput = e.target.closest('input, textarea, select, [contenteditable]');
    if (e.key === 'Escape' && activeStudyDeck) {
      e.preventDefault();
      closeStudy();
      return;
    }
    if (activeStudyDeck) {
      if (e.code === 'Space' && !studyRevealed && !e.target.closest('button:not(#revealBtn)')) {
        e.preventDefault();
        revealStudy();
      } else if (studyRevealed && ['1', '2', '3', '4'].includes(e.key)) {
        rateStudy(Number(e.key));
      }
      return;
    }
    if (inInput) return;

    if (e.key === '/') {
      e.preventDefault();
      deckSearch.focus();
    } else if (e.key.toLowerCase() === 'b') {
      e.preventDefault();
      document.getElementById('composer').scrollIntoView({ behavior: 'smooth' });
      frontInput.focus();
    } else if (e.code === 'Space' && !e.target.closest('button, a')) {
      e.preventDefault();
      previewFace = previewFace === 'front' ? 'back' : 'front';
      selectButtons(document.getElementById('previewFaceGroup'), b => b.dataset.face === previewFace);
      renderPreview();
    }
  });

  // Init
  renderDecks();
  loadMode('prose');
  selectButtons(tagFilters, btn => btn.dataset.tag === activeTag);
  selectButtons(document.getElementById('modalityGroup'), btn => btn.dataset.mode === activeMode);
  selectButtons(document.getElementById('previewFaceGroup'), btn => btn.dataset.face === previewFace);
  renderSettings();
})();
