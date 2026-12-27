/** Scry described for programs that read before they call: an OpenAPI 3.1.0 document and llms.txt, both written from the same catalogue as everything else. */
import { VERSION } from '../../shared/agents.ts';
import type { Web } from '../app.ts';
import { mountOf } from '../account/auth.ts';
import { catalog, type Entry } from './catalog.ts';
import { frontmatter, skill } from './skill.ts';

const FAULTS = {
  400: ['bad_input', 'Something in it is wrong or missing. `message` names it.'],
  401: ['signed_out', 'No token, or one that does not work.'],
  402: ['plan', 'The plan has ended. Reading still works.'],
  403: ['read_only', 'This token can read but not write.'],
  404: ['not_found', 'There is no such thing here.'],
  409: ['clash', 'Something else changed first.'],
  413: ['too_much', 'More than fits in one go.'],
  429: ['slow_down', 'Too often. Wait a little.'],
  502: ['model', 'A model did not answer. Try again.'],
  503: ['busy', 'Not possible right now. Try again soon.'],
} as const;

const REF = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/** Typed 200 response schema for core and lifecycle headless operations; every other operation defaults to a JSON object. */
const RESPONSE_SCHEMA: Record<string, string> = {
  me: 'MeResponse',
  set_prefs: 'OkResponse',
  remind: 'ReminderSettings',
  library: 'LibraryResponse',
  topic: 'TopicResponse',
  idea: 'IdeaResponse',
  study: 'StudyResponse',
  answer: 'AnswerResult',
  overrule: 'AnswerResult',
  learned: 'OkResponse',
  doubt: 'DidResponse',
  hint: 'HintResponse',
  add: 'AddTopicResponse',
  set_topic: 'DidResponse',
  archive: 'DidResponse',
  restore: 'DidResponse',
  remove: 'DidResponse',
  undo: 'DidResponse',
  write_topic: 'WriteTopicResponse',
  write_idea: 'WriteIdeaResponse',
  write_question: 'WriteQuestionResponse',
  edit: 'EditResponse',
  search: 'SearchResponse',
  know: 'KnowResponse',
  history: 'HistoryResponse',
  forecast: 'ForecastResponse',
  calibration: 'CalibrationResponse',
  declaration: 'DeclarationResponse',
  plan: 'PlanResponse',
  apply: 'ApplyResponse',
  preview: 'PreviewResponse',
  import: 'ImportJobResponse',
  receipt: 'ReceiptResponse',
  imports: 'ImportsResponse',
};

const IDEA_CARD_PROPS = {
  id: { type: 'string' },
  topic: { type: 'string' },
  title: { type: 'string' },
  claim: { type: 'string' },
  kind: { type: 'string', enum: ['concept', 'fact', 'word', 'line', 'symbol', 'place', 'number'] },
  section: { type: 'string' },
  position: { type: 'number' },
  glyph: { type: 'string' },
  picture: { type: ['string', 'null'] },
  alt: { type: 'string' },
  where: REF('PlaceSpot'),
  taught: { type: 'boolean' },
  memory: { anyOf: [REF('Memory'), { type: 'null' }] },
  archived: { type: 'boolean' },
  waiting: { type: 'boolean', description: 'True when due/unanswered and veiled from agent tokens' },
} as const;

const TOPIC_CARD_PROPS = {
  id: { type: 'string' },
  title: { type: 'string' },
  ink: { type: 'string' },
  kind: { type: 'string', enum: ['subject', 'text', 'set', 'book'] },
  keep: { type: 'number' },
  about: { type: 'string' },
  state: { type: 'string', enum: ['making', 'queued', 'learning', 'paused', 'failed'] },
  note: { type: 'string' },
  by: { type: 'integer' },
  position: { type: 'number' },
  madeBy: { type: 'string' },
  createdAt: { type: 'integer' },
  ideas: { type: 'array', items: REF('IdeaCard') },
  making: {
    anyOf: [
      {
        type: 'object',
        required: ['done', 'of', 'doing'],
        properties: { done: { type: 'integer' }, of: { type: 'integer' }, doing: { type: 'string' } },
      },
      { type: 'null' },
    ],
  },
} as const;

const ANSWER_ROW_PROPS = {
  id: { type: 'string' },
  at: { type: 'integer' },
  prompt: { type: 'string' },
  said: { type: 'string' },
  outcome: { type: 'string', enum: ['right', 'close', 'miss'] },
  by: { type: 'string', enum: ['exact', 'model', 'you', 'waiting'] },
  expected: { type: ['number', 'null'] },
  helped: { type: 'boolean' },
} as const;

const SCHEMAS = {
  Fault: {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message', 'fix'],
        properties: {
          code: { type: 'string', enum: [...Object.values(FAULTS).map(([code]) => code), 'broken'] },
          message: { type: 'string', description: 'What happened' },
          fix: { type: 'string', description: 'What to do about it' },
        },
      },
    },
  },
  OkResponse: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', const: true } } },
  Did: {
    type: 'object',
    required: ['event', 'say'],
    properties: {
      event: { type: 'integer', description: 'Undoable change event number' },
      say: { type: 'string', description: 'Plain-language summary of what changed' },
    },
  },
  DidResponse: { type: 'object', required: ['did'], properties: { did: REF('Did') } },
  Doubt: {
    type: 'object',
    required: ['idea', 'say'],
    properties: { idea: { type: 'string' }, say: { type: 'string' } },
  },
  PlaceSpot: {
    type: 'object',
    required: ['in', 'at'],
    properties: {
      in: { type: 'string' },
      at: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
    },
  },
  Memory: {
    type: 'object',
    required: ['s', 'f', 'd', 'at', 'due', 'reps', 'lapses', 'misses', 'solid', 'rung'],
    properties: {
      s: { type: 'number', description: 'Slow stability in days' },
      f: { type: 'number', description: 'Fast stability in days' },
      d: { type: 'number', description: 'Difficulty (1..10)' },
      at: { type: 'integer', description: 'Last asked (Unix ms)' },
      due: { type: 'integer', description: 'Next due time (Unix ms)' },
      reps: { type: 'integer' },
      lapses: { type: 'integer' },
      misses: { type: 'integer' },
      solid: { type: 'boolean' },
      rung: { type: 'integer', minimum: 1, maximum: 5 },
    },
  },
  TopicRef: {
    type: 'object',
    required: ['id', 'title', 'ink', 'kind', 'keep'],
    properties: {
      id: { type: 'string' },
      title: { type: 'string' },
      ink: { type: 'string' },
      kind: { type: 'string', enum: ['subject', 'text', 'set', 'book'] },
      keep: { type: 'number' },
    },
  },
  IdeaCard: {
    type: 'object',
    required: ['id', 'topic', 'title', 'claim', 'kind', 'section', 'position', 'glyph', 'picture', 'alt', 'taught', 'memory', 'archived'],
    properties: IDEA_CARD_PROPS,
  },
  StepIdea: {
    type: 'object',
    description: 'Full IdeaCard for session clients; veiled to { id, topic } on ask steps for agent tokens',
    required: ['id', 'topic'],
    properties: IDEA_CARD_PROPS,
  },
  TopicCard: {
    type: 'object',
    required: ['id', 'title', 'ink', 'kind', 'keep', 'about', 'state', 'note', 'by', 'position', 'madeBy', 'createdAt', 'ideas', 'making'],
    properties: TOPIC_CARD_PROPS,
  },
  Part: {
    type: 'object',
    required: ['says', 'core'],
    properties: {
      says: { type: 'string' },
      core: { type: 'boolean' },
      idea: { type: 'string' },
    },
  },
  QuestionMedia: {
    type: 'object',
    required: ['kind', 'src'],
    properties: {
      kind: { type: 'string', enum: ['picture', 'image', 'audio'] },
      src: { type: 'string' },
      alt: { type: 'string', description: 'Omitted when veiled for agent tokens' },
    },
  },
  ChooseOption: {
    type: 'object',
    required: ['text'],
    properties: {
      text: { type: 'string' },
      note: { type: 'string' },
    },
  },
  RecallBody: {
    type: 'object',
    required: ['kind', 'long'],
    properties: {
      kind: { type: 'string', enum: ['recall'] },
      long: { type: 'boolean' },
      accept: { type: 'array', items: { type: 'string' } },
    },
  },
  ChooseBody: {
    type: 'object',
    required: ['kind', 'options'],
    properties: {
      kind: { type: 'string', enum: ['choose'] },
      options: {
        type: 'array',
        description: 'Plain option strings when veiled for agent tokens, or { text, note } objects for full questions',
        items: { anyOf: [{ type: 'string' }, REF('ChooseOption')] },
      },
      right: { type: 'integer', minimum: 0, description: '0-based index of the correct option (omitted when veiled)' },
    },
  },
  OrderBody: {
    type: 'object',
    required: ['kind', 'items'],
    properties: {
      kind: { type: 'string', enum: ['order'] },
      items: { type: 'array', items: { type: 'string' } },
    },
  },
  PlaceBody: {
    type: 'object',
    required: ['kind', 'on'],
    properties: {
      kind: { type: 'string', enum: ['place'] },
      on: { type: 'string' },
      at: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
      within: { type: 'number' },
      name: { type: 'string' },
      shape: { type: 'string' },
      along: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
      land: { type: 'array', items: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } } },
    },
  },
  ReciteBody: {
    type: 'object',
    required: ['kind', 'before', 'hide'],
    properties: {
      kind: { type: 'string', enum: ['recite'] },
      before: { type: 'string' },
      hide: { type: 'string', enum: ['some', 'most', 'all'] },
      line: { type: 'string' },
      after: { type: 'string' },
    },
  },
  SpellUnit: {
    type: 'object',
    required: ['unit', 'says', 'idea'],
    properties: {
      unit: { type: 'string' },
      says: { type: 'string' },
      idea: { type: 'string' },
    },
  },
  SpellBody: {
    type: 'object',
    required: ['kind', 'word'],
    properties: {
      kind: { type: 'string', enum: ['spell'] },
      word: { type: 'string' },
      units: { type: 'array', items: REF('SpellUnit') },
    },
  },
  EstimateBody: {
    type: 'object',
    required: ['kind', 'unit', 'low', 'high'],
    properties: {
      kind: { type: 'string', enum: ['estimate'] },
      unit: { type: 'string' },
      low: { type: 'number' },
      high: { type: 'number' },
      value: { type: 'number' },
      within: { type: 'number' },
      scale: { type: 'string', enum: ['linear', 'log', 'year'] },
    },
  },
  DrawBody: {
    type: 'object',
    required: ['kind'],
    properties: {
      kind: { type: 'string', enum: ['draw'] },
      expect: { type: 'string' },
    },
  },
  QuestionBody: {
    oneOf: [
      REF('RecallBody'),
      REF('ChooseBody'),
      REF('OrderBody'),
      REF('PlaceBody'),
      REF('ReciteBody'),
      REF('SpellBody'),
      REF('EstimateBody'),
      REF('DrawBody'),
    ],
    discriminator: {
      propertyName: 'kind',
      mapping: {
        recall: '#/components/schemas/RecallBody',
        choose: '#/components/schemas/ChooseBody',
        order: '#/components/schemas/OrderBody',
        place: '#/components/schemas/PlaceBody',
        recite: '#/components/schemas/ReciteBody',
        spell: '#/components/schemas/SpellBody',
        estimate: '#/components/schemas/EstimateBody',
        draw: '#/components/schemas/DrawBody',
      },
    },
  },
  Question: {
    type: 'object',
    required: ['id', 'rung', 'prompt', 'body'],
    properties: {
      id: { type: 'string', description: 'Question ID (q_…); pass to answer, hint, doubt, or edit' },
      idea: { type: 'string', description: 'Idea ID (i_…); omitted on veiled agent study steps' },
      rung: { type: 'integer', minimum: 1, maximum: 5, description: '1 choose · 2 cued · 3 recall · 4 why/how · 5 transfer' },
      prompt: { type: 'string', description: 'The question text to present to the learner' },
      body: REF('QuestionBody'),
      answer: { type: 'string', description: 'Canonical answer (empty or omitted for veiled agent tokens before an attempt)' },
      parts: { type: 'array', items: REF('Part'), description: 'Key points checked when judging (empty or omitted when veiled)' },
      why: { type: 'string', description: 'Explanation shown after answering (empty or omitted when veiled)' },
      media: REF('QuestionMedia'),
      madeBy: { type: 'string' },
      createdAt: { type: 'integer' },
    },
  },
  LessonFocus: {
    type: 'object',
    required: ['x', 'y', 'zoom'],
    properties: { x: { type: 'number' }, y: { type: 'number' }, zoom: { type: 'number' } },
  },
  LessonGuess: {
    type: 'object',
    required: ['prompt', 'options', 'right'],
    properties: {
      prompt: { type: 'string' },
      options: { type: 'array', items: { type: 'string' } },
      right: { type: 'integer', minimum: 0 },
    },
  },
  LessonStep: {
    type: 'object',
    required: ['say'],
    properties: {
      say: { type: 'string' },
      svg: { type: 'string' },
      scene: { type: 'string' },
      night: { type: 'string' },
      focus: REF('LessonFocus'),
      guess: REF('LessonGuess'),
    },
  },
  StepsLessonBody: {
    type: 'object',
    required: ['kind', 'steps'],
    properties: {
      kind: { type: 'string', enum: ['steps'] },
      steps: { type: 'array', items: REF('LessonStep') },
    },
  },
  PlayLessonBody: {
    type: 'object',
    required: ['kind', 'html'],
    properties: {
      kind: { type: 'string', enum: ['play'] },
      html: { type: 'string' },
    },
  },
  ClipLessonBody: {
    type: 'object',
    required: ['kind', 'url', 'from', 'to'],
    properties: {
      kind: { type: 'string', enum: ['clip'] },
      url: { type: 'string' },
      from: { type: 'number' },
      to: { type: 'number' },
    },
  },
  LessonBody: {
    oneOf: [REF('StepsLessonBody'), REF('PlayLessonBody'), REF('ClipLessonBody')],
    discriminator: {
      propertyName: 'kind',
      mapping: {
        steps: '#/components/schemas/StepsLessonBody',
        play: '#/components/schemas/PlayLessonBody',
        clip: '#/components/schemas/ClipLessonBody',
      },
    },
  },
  Lesson: {
    type: 'object',
    required: ['id', 'idea', 'purpose', 'body', 'madeBy', 'createdAt'],
    properties: {
      id: { type: 'string' },
      idea: { type: 'string' },
      purpose: { type: 'string', enum: ['teach', 'help'] },
      body: REF('LessonBody'),
      madeBy: { type: 'string' },
      createdAt: { type: 'integer' },
    },
  },
  TodayOffer: {
    type: 'object',
    required: ['do'],
    properties: {
      do: { type: 'string', enum: ['rest', 'learn', 'ahead', 'start', 'add'] },
      topic: REF('TopicRef'),
      idea: REF('IdeaCard'),
      count: { type: 'integer' },
    },
  },
  Today: {
    type: 'object',
    required: ['minutes', 'spent', 'answered', 'learned', 'kept', 'left', 'next', 'offer'],
    properties: {
      minutes: { type: 'number' },
      spent: { type: 'number' },
      answered: { type: 'integer' },
      learned: { type: 'integer' },
      kept: { type: 'array', items: { type: 'string' } },
      left: { type: 'integer' },
      next: { type: ['integer', 'null'] },
      offer: { anyOf: [REF('TodayOffer'), { type: 'null' }] },
    },
  },
  AskStep: {
    type: 'object',
    required: ['do', 'because', 'idea', 'topic', 'question'],
    properties: {
      do: { type: 'string', enum: ['ask'] },
      key: { type: 'string', description: 'Unique step key (omitted on veiled agent steps)' },
      because: { type: 'string', enum: ['again', 'due', 'new', 'apart', 'easier', 'early'] },
      idea: REF('StepIdea'),
      topic: REF('TopicRef'),
      question: REF('Question'),
      recall: { type: ['number', 'null'], description: 'Predicted recall 0..1 (omitted on veiled agent steps)' },
      gaps: { type: 'array', items: { type: 'integer' } },
    },
  },
  LearnStep: {
    type: 'object',
    required: ['do', 'key', 'because', 'idea', 'topic', 'lesson', 'text', 'guess', 'prove'],
    properties: {
      do: { type: 'string', enum: ['learn'] },
      key: { type: 'string' },
      because: { type: 'string', enum: ['new', 'easier'] },
      idea: REF('IdeaCard'),
      topic: REF('TopicRef'),
      lesson: { anyOf: [REF('Lesson'), { type: 'null' }] },
      text: { type: 'string' },
      guess: { anyOf: [REF('Question'), { type: 'null' }] },
      prove: { anyOf: [REF('Question'), { type: 'null' }] },
    },
  },
  Step: {
    oneOf: [REF('AskStep'), REF('LearnStep')],
    discriminator: {
      propertyName: 'do',
      mapping: {
        ask: '#/components/schemas/AskStep',
        learn: '#/components/schemas/LearnStep',
      },
    },
  },
  StudyResponse: {
    type: 'object',
    required: ['steps', 'today'],
    properties: {
      steps: { type: 'array', items: REF('Step') },
      today: REF('Today'),
    },
  },
  JudgedPart: {
    type: 'object',
    required: ['says', 'core', 'got'],
    properties: {
      says: { type: 'string' },
      core: { type: 'boolean' },
      got: { type: 'string', enum: ['yes', 'no', 'wrong'] },
      idea: { type: 'string' },
    },
  },
  Diff: {
    type: 'object',
    required: ['text', 'is'],
    properties: {
      text: { type: 'string' },
      is: { type: 'string', enum: ['same', 'missing', 'extra'] },
      wrote: { type: 'string' },
    },
  },
  AnswerResult: {
    type: 'object',
    required: ['id', 'question', 'idea', 'outcome', 'parts', 'note', 'by', 'sure', 'ms', 'answer', 'why', 'at', 'recall', 'due', 'memory'],
    properties: {
      id: { type: 'string' },
      question: { type: 'string' },
      idea: { type: 'string' },
      outcome: { type: 'string', enum: ['right', 'close', 'miss'] },
      parts: { type: 'array', items: REF('JudgedPart') },
      note: { type: 'string' },
      diff: { type: 'array', items: REF('Diff') },
      by: { type: 'string', enum: ['exact', 'model', 'you', 'waiting'] },
      model: { type: 'string' },
      sure: { type: 'boolean' },
      ms: { type: 'integer' },
      confusedWith: { type: 'string' },
      answer: { type: 'string' },
      why: { type: 'string' },
      at: { type: 'integer' },
      recall: {
        type: 'object',
        required: ['before', 'after'],
        properties: { before: { type: ['number', 'null'] }, after: { type: 'number' } },
      },
      due: { type: 'integer' },
      memory: REF('Memory'),
      again: { type: 'boolean' },
    },
  },
  ReminderSettings: {
    type: 'object',
    required: ['on', 'asked', 'chosen', 'minute', 'pausedUntil', 'devices', 'key'],
    properties: {
      on: { type: 'boolean' },
      asked: { type: 'boolean' },
      chosen: { type: 'boolean' },
      minute: { type: 'integer' },
      pausedUntil: { type: 'integer' },
      devices: { type: 'integer' },
      key: { type: 'string' },
    },
  },
  AgentTokenSummary: {
    type: 'object',
    required: ['id', 'name', 'writes', 'added', 'lastUsed'],
    properties: {
      id: { type: 'integer' },
      name: { type: 'string' },
      writes: { type: 'boolean' },
      added: { type: 'integer' },
      lastUsed: { type: 'integer' },
    },
  },
  Mind: {
    type: 'object',
    required: ['weights', 'far'],
    properties: {
      weights: { type: 'array', items: { type: 'number' } },
      far: { type: 'number' },
    },
  },
  MeResponse: {
    type: 'object',
    required: ['email', 'tz', 'zone', 'local', 'runs', 'reminder', 'plan', 'prefs', 'agents', 'readwise', 'counts', 'mind'],
    properties: {
      email: { type: 'string' },
      tz: { type: 'string' },
      zone: { type: 'object', required: ['kept', 'chosen'], properties: { kept: { type: 'string' }, chosen: { type: 'boolean' } } },
      local: { type: 'boolean' },
      runs: { type: 'boolean' },
      reminder: REF('ReminderSettings'),
      plan: {
        type: 'object',
        required: ['state', 'until', 'cancels', 'open', 'allowance', 'used', 'pays'],
        properties: {
          state: { type: 'string', enum: ['trial', 'active', 'past_due', 'ended'] },
          until: { type: 'integer' },
          cancels: { type: 'boolean' },
          open: { type: 'boolean' },
          allowance: { type: 'integer' },
          used: { type: 'integer' },
          pays: { type: 'boolean' },
        },
      },
      prefs: {
        type: 'object',
        required: ['minutes', 'voice', 'rate', 'readAloud', 'sound', 'touch'],
        properties: {
          minutes: { type: 'number' },
          voice: { type: 'string' },
          rate: { type: 'number' },
          readAloud: { type: 'boolean' },
          sound: { type: 'boolean' },
          touch: { type: 'boolean' },
        },
      },
      agents: { type: 'array', items: REF('AgentTokenSummary') },
      readwise: { type: 'object', required: ['connected', 'syncedAt'], properties: { connected: { type: 'boolean' }, syncedAt: { type: 'integer' } } },
      counts: {
        type: 'object',
        required: ['topics', 'ideas', 'answers'],
        properties: { topics: { type: 'integer' }, ideas: { type: 'integer' }, answers: { type: 'integer' } },
      },
      mind: { anyOf: [REF('Mind'), { type: 'null' }] },
    },
  },
  LibraryResponse: {
    type: 'object',
    required: ['now', 'topics'],
    properties: {
      now: { type: 'integer' },
      topics: { type: 'array', items: REF('TopicCard') },
    },
  },
  Source: {
    type: 'object',
    required: ['id', 'kind', 'title', 'author', 'url', 'note', 'addedAt'],
    properties: {
      id: { type: 'string' },
      kind: { type: 'string', enum: ['web', 'pdf', 'video', 'image', 'audio', 'text', 'highlight', 'book'] },
      title: { type: 'string' },
      author: { type: 'string' },
      url: { type: 'string' },
      note: { type: 'string' },
      addedAt: { type: 'integer' },
    },
  },
  Cite: {
    type: 'object',
    required: ['source', 'quote', 'where'],
    properties: {
      source: REF('Source'),
      quote: { type: 'string' },
      where: { type: 'string' },
    },
  },
  TopicText: {
    type: 'object',
    required: ['idea', 'why', 'text'],
    properties: {
      idea: { type: 'string' },
      why: { type: 'string' },
      text: { type: 'string' },
    },
  },
  TopicCite: {
    type: 'object',
    required: ['idea', 'source', 'quote', 'where'],
    properties: {
      idea: { type: 'string' },
      source: { type: 'string' },
      quote: { type: 'string' },
      where: { type: 'string' },
    },
  },
  TopicLessonRef: {
    type: 'object',
    required: ['id', 'idea', 'kind', 'purpose'],
    properties: {
      id: { type: 'string' },
      idea: { type: 'string' },
      kind: { type: 'string', enum: ['steps', 'play', 'clip'] },
      purpose: { type: 'string', enum: ['teach', 'help'] },
    },
  },
  TopicResponse: {
    type: 'object',
    required: ['id', 'title', 'ink', 'kind', 'keep', 'about', 'state', 'note', 'by', 'position', 'madeBy', 'createdAt', 'ideas', 'making', 'wish', 'sources', 'text', 'cites', 'lessons'],
    properties: {
      ...TOPIC_CARD_PROPS,
      wish: { type: 'string' },
      sources: { type: 'array', items: REF('Source') },
      text: { type: 'array', items: REF('TopicText') },
      cites: { type: 'array', items: REF('TopicCite') },
      lessons: { type: 'array', items: REF('TopicLessonRef') },
    },
  },
  AnswerRow: {
    type: 'object',
    required: ['id', 'at', 'prompt', 'said', 'outcome', 'by', 'expected', 'helped'],
    properties: ANSWER_ROW_PROPS,
  },
  Answered: {
    type: 'object',
    required: ['id', 'at', 'prompt', 'said', 'outcome', 'by', 'expected', 'helped', 'idea', 'title', 'topic', 'answer'],
    properties: {
      ...ANSWER_ROW_PROPS,
      idea: { type: 'string' },
      title: { type: 'string' },
      topic: { type: 'string' },
      answer: { type: 'string' },
      waiting: { type: 'boolean' },
    },
  },
  IdeaNear: {
    type: 'object',
    required: ['idea', 'how'],
    properties: {
      idea: REF('IdeaCard'),
      how: { type: 'string', enum: ['needs', 'needed_by', 'like'] },
    },
  },
  IdeaResponse: {
    type: 'object',
    required: ['id', 'topic', 'title', 'claim', 'kind', 'section', 'position', 'glyph', 'picture', 'alt', 'taught', 'memory', 'archived', 'why', 'text', 'topicRef', 'lessons', 'questions', 'cites', 'answers', 'near', 'madeBy', 'createdAt', 'updatedAt'],
    properties: {
      ...IDEA_CARD_PROPS,
      why: { type: 'string' },
      text: { type: 'string' },
      topicRef: REF('TopicRef'),
      lessons: { type: 'array', items: REF('Lesson') },
      questions: { type: 'array', items: REF('Question') },
      cites: { type: 'array', items: REF('Cite') },
      answers: { type: 'array', items: REF('AnswerRow') },
      near: { type: 'array', items: REF('IdeaNear') },
      madeBy: { type: 'string' },
      createdAt: { type: 'integer' },
      updatedAt: { type: 'integer' },
      lastLessonAt: { type: 'integer', description: 'Time of the latest recorded lesson in Unix milliseconds. Only present with practice enabled and at least one recorded lesson.' },
      hidden: { type: 'string' },
    },
  },
  AddTopicResponse: {
    type: 'object',
    required: ['topic', 'did'],
    properties: { topic: { type: 'string' }, did: REF('Did') },
  },
  HintResponse: {
    type: 'object',
    required: ['hint'],
    properties: { hint: { type: 'string' } },
  },
  WriteTopicResponse: {
    type: 'object',
    required: ['topic', 'ideas', 'doubts', 'did'],
    properties: {
      topic: { type: 'string' },
      ideas: { type: 'array', items: { type: 'string' } },
      doubts: { type: 'array', items: REF('Doubt') },
      did: REF('Did'),
    },
  },
  WriteIdeaResponse: {
    type: 'object',
    required: ['idea', 'doubts', 'did'],
    properties: { idea: { type: 'string' }, doubts: { type: 'array', items: REF('Doubt') }, did: REF('Did') },
  },
  WriteQuestionResponse: {
    type: 'object',
    required: ['question', 'doubts', 'did'],
    properties: { question: { type: 'string' }, doubts: { type: 'array', items: REF('Doubt') }, did: REF('Did') },
  },
  EditResponse: {
    type: 'object',
    required: ['did', 'doubts'],
    properties: { did: REF('Did'), doubts: { type: 'array', items: REF('Doubt') } },
  },
  Found: {
    type: 'object',
    required: ['id', 'kind', 'title', 'text', 'score'],
    properties: {
      id: { type: 'string' },
      kind: { type: 'string', enum: ['topic', 'idea', 'source'] },
      title: { type: 'string' },
      text: { type: 'string' },
      topic: { type: 'string' },
      score: { type: 'number' },
      waiting: { type: 'boolean' },
    },
  },
  SearchResponse: {
    type: 'object',
    required: ['found'],
    properties: { found: { type: 'array', items: REF('Found') } },
  },
  KnownIdea: {
    type: 'object',
    required: ['id', 'title', 'claim', 'topic', 'recall', 'solid', 'learned', 'due'],
    properties: {
      id: { type: 'string' },
      title: { type: 'string' },
      claim: { type: 'string' },
      topic: { type: 'string' },
      recall: { type: 'number' },
      solid: { type: 'boolean' },
      learned: { type: 'boolean' },
      due: { type: 'integer' },
      waiting: { type: 'boolean' },
    },
  },
  KnowResponse: {
    type: 'object',
    required: ['at', 'known', 'of', 'ideas'],
    properties: {
      at: { type: 'integer' },
      known: { type: 'integer' },
      of: { type: 'integer' },
      ideas: { type: 'array', items: REF('KnownIdea') },
    },
  },
  HistoryResponse: {
    type: 'object',
    required: ['answers'],
    properties: { answers: { type: 'array', items: REF('Answered') } },
  },
  ForecastResponse: {
    type: 'object',
    required: ['keep', 'minutes', 'reviews', 'options'],
    properties: {
      keep: { type: 'number' },
      minutes: { type: 'number' },
      reviews: { type: 'number' },
      options: { type: 'array', items: { type: 'object', required: ['keep', 'minutes'], properties: { keep: { type: 'number' }, minutes: { type: 'number' } } } },
      by: { type: 'object', required: ['days', 'newPerDay', 'fits'], properties: { days: { type: 'number' }, newPerDay: { type: 'number' }, fits: { type: 'boolean' } } },
    },
  },
  CalibrationBin: {
    type: 'object',
    required: ['from', 'to', 'expected', 'actual', 'n'],
    properties: {
      from: { type: 'number' },
      to: { type: 'number' },
      expected: { type: 'number' },
      actual: { type: 'number' },
      n: { type: 'integer' },
    },
  },
  CalibrationResponse: {
    type: 'object',
    required: ['answers', 'learned', 'expected', 'actual', 'bins'],
    properties: {
      answers: { type: 'integer' },
      learned: { anyOf: [{ type: 'object', required: ['answers', 'at'], properties: { answers: { type: 'integer' }, at: { type: 'integer' } } }, { type: 'null' }] },
      expected: { type: 'number' },
      actual: { type: 'number' },
      bins: { type: 'array', items: REF('CalibrationBin') },
    },
  },
  DeclarationResponse: {
    type: 'object',
    required: ['markdown'],
    properties: { markdown: { type: 'string' } },
  },
  PlanChange: {
    type: 'object',
    required: ['do', 'what', 'say', 'line'],
    properties: {
      do: { type: 'string', enum: ['make', 'edit', 'archive', 'restore', 'move', 'target'] },
      what: { type: 'string' },
      id: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      say: { type: 'string' },
      line: { type: 'integer' },
    },
  },
  PlanProblem: {
    type: 'object',
    required: ['line', 'say', 'stops'],
    properties: {
      line: { type: 'integer' },
      say: { type: 'string' },
      stops: { type: 'boolean' },
    },
  },
  PlanResponse: {
    type: 'object',
    required: ['say', 'changes', 'problems'],
    properties: {
      say: { type: 'string' },
      changes: { type: 'array', items: REF('PlanChange') },
      problems: { type: 'array', items: REF('PlanProblem') },
    },
  },
  ApplyResponse: {
    type: 'object',
    required: ['did', 'say', 'changes', 'problems', 'doubts'],
    properties: {
      did: REF('Did'),
      say: { type: 'string' },
      changes: { type: 'array', items: REF('PlanChange') },
      problems: { type: 'array', items: REF('PlanProblem') },
      doubts: { type: 'array', items: REF('Doubt') },
    },
  },
  ImportJobResponse: {
    type: 'object',
    required: ['job'],
    properties: { job: { type: 'string' } },
  },
  EarlierImport: {
    type: 'object',
    required: ['id', 'name', 'kind', 'at', 'state', 'ideas', 'undone'],
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      kind: { type: 'string' },
      at: { type: 'integer' },
      state: { type: 'string', enum: ['waiting', 'running', 'done', 'failed'] },
      ideas: { type: 'integer' },
      undone: { type: 'boolean' },
    },
  },
  ImportsResponse: {
    type: 'object',
    required: ['imports'],
    properties: { imports: { type: 'array', items: REF('EarlierImport') } },
  },
  PreviewResponse: {
    type: 'object',
    required: ['kind', 'title', 'count', 'columns', 'heading', 'examples', 'left', 'pages'],
    properties: {
      kind: { type: 'string', enum: ['anki', 'scry', 'cards', 'prose', 'unknown'] },
      title: { type: 'string' },
      count: { type: 'integer' },
      columns: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'is', 'values'],
          properties: {
            name: { type: 'string' },
            is: { type: 'string', enum: ['question', 'answer', 'note', 'section', 'tags', 'none'] },
            values: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      heading: { type: 'boolean' },
      examples: {
        type: 'array',
        items: {
          type: 'object',
          required: ['prompt', 'answer', 'section'],
          properties: { prompt: { type: 'string' }, answer: { type: 'string' }, section: { type: 'string' } },
        },
      },
      left: {
        type: 'array',
        items: {
          type: 'object',
          required: ['say', 'n', 'examples'],
          properties: { say: { type: 'string' }, n: { type: 'integer' }, examples: { type: 'array', items: { type: 'string' } } },
        },
      },
      pages: { type: 'integer' },
    },
  },
  ReceiptResponse: {
    type: 'object',
    required: ['id', 'name', 'kind', 'at', 'state', 'doing', 'done', 'of', 'share', 'event', 'undone', 'ideas', 'since', 'topics', 'brought', 'left', 'error', 'knows', 'minutes', 'hard', 'covered', 'pages', 'looked'],
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      kind: { type: 'string' },
      at: { type: 'integer' },
      state: { type: 'string', enum: ['waiting', 'running', 'done', 'failed'] },
      doing: { type: 'string' },
      done: { type: 'integer' },
      of: { type: 'integer' },
      share: { type: 'number' },
      event: { type: 'integer' },
      undone: { type: 'boolean' },
      ideas: { type: 'integer' },
      since: { type: 'integer' },
      topics: { type: 'array', items: { type: 'object', required: ['id', 'title', 'ideas'], properties: { id: { type: 'string' }, title: { type: 'string' }, ideas: { type: 'integer' } } } },
      brought: { type: 'array', items: { type: 'object', required: ['say', 'n', 'is'], properties: { say: { type: 'string' }, n: { type: 'integer' }, is: { type: 'string' } } } },
      left: { type: 'array', items: { type: 'object', required: ['say', 'n', 'examples'], properties: { say: { type: 'string' }, n: { type: 'integer' }, examples: { type: 'array', items: { type: 'string' } }, waits: { type: 'boolean' } } } },
      error: { type: 'string' },
      knows: { anyOf: [{ type: 'object', required: ['now', 'of'], properties: { now: { type: 'integer' }, of: { type: 'integer' } } }, { type: 'null' }] },
      minutes: { anyOf: [{ type: 'object', required: ['needs', 'before', 'now'], properties: { needs: { type: 'number' }, before: { type: 'number' }, now: { type: 'number' } } }, { type: 'null' }] },
      hard: { anyOf: [{ type: 'object', required: ['n', 'ideas'], properties: { n: { type: 'integer' }, ideas: { type: 'array', items: { type: 'object', required: ['id', 'title', 'missed'], properties: { id: { type: 'string' }, title: { type: 'string' }, missed: { type: 'integer' } } } } } }, { type: 'null' }] },
      covered: { anyOf: [{ type: 'object', required: ['n', 'micros'], properties: { n: { type: 'integer' }, micros: { type: 'integer' } } }, { type: 'null' }] },
      pages: { type: 'object', required: ['n', 'list'], properties: { n: { type: 'integer' }, list: { type: 'array', items: { type: 'object', required: ['id', 'title', 'words'], properties: { id: { type: 'string' }, title: { type: 'string' }, words: { type: 'integer' } } } } } },
      looked: { type: 'array', items: { type: 'object', required: ['id', 'title', 'says'], properties: { id: { type: 'string' }, title: { type: 'string' }, says: { type: 'string' } } } },
    },
  },
  HealthResponse: {
    type: 'object',
    required: ['ok', 'status', 'database', 'files', 'missing', 'version'],
    properties: {
      ok: { type: 'boolean' },
      status: { type: 'string', enum: ['ok', 'down'] },
      database: { type: 'string', enum: ['ok', 'down'] },
      files: { type: 'string', enum: ['ok', 'down'] },
      missing: { type: 'array', items: { type: 'string' } },
      version: { type: 'string' },
    },
  },
} as const;

/** Non-operation HTTP endpoints documented alongside `/api/v2/<op>` so CLI clients reading `paths` stay 100% compatible. */
const AUX_ENDPOINTS = [
  { method: 'GET', path: '/api/health', auth: 'none', summary: 'Service health check (200 ok, 503 down). Alias: GET /healthz.' },
  { method: 'GET', path: '/healthz', auth: 'none', summary: 'Service health check (200 ok, 503 down).' },
  { method: 'GET', path: '/api/v2', auth: 'none', summary: 'List every headless operation available to agents and native clients.' },
  { method: 'GET', path: '/api/v2/{op}?describe', auth: 'none', summary: 'Inspect the JSON Schema input definition of any operation without executing it.' },
  { method: 'GET', path: '/openapi.json', auth: 'none', summary: 'This OpenAPI 3.1.0 specification.' },
  { method: 'GET', path: '/llms.txt', auth: 'none', summary: 'Concise headless API and auth guide for AI agents and native clients. Alias: GET /agents.md.' },
  { method: 'GET', path: '/skill.md', auth: 'none', summary: 'Teaching and material authoring guide.' },
  { method: 'POST', path: '/api/auth/email-otp/send-verification-otp', auth: 'none', summary: 'Send a 6-digit sign-in code by email.' },
  { method: 'POST', path: '/api/auth/sign-in/email-otp', auth: 'none', summary: 'Verify a 6-digit email code and set a session cookie.' },
  { method: 'GET', path: '/api/auth/get-session', auth: 'session', summary: 'Inspect and renew the current browser/app session.' },
  { method: 'POST', path: '/api/auth/sign-out', auth: 'token|session', summary: 'End the current session or revoke the presented Bearer token.' },
  { method: 'POST', path: '/api/auth/device/code', auth: 'none', summary: 'Start OAuth device authorization to mint a Bearer scry_ token.' },
  { method: 'POST', path: '/api/auth/device/token', auth: 'none', summary: 'Poll for a Bearer scry_ token after device approval.' },
  { method: 'POST', path: '/api/v2/ask', auth: 'token|session', summary: 'Streaming NDJSON conversation with Scry about the library or current step.' },
  { method: 'POST', path: '/api/v2/files', auth: 'token|session', summary: 'Upload an attachment (up to 100 MB) and return a file ID for add or import.' },
  { method: 'POST', path: '/api/v2/files/pieces', auth: 'token|session', summary: 'Start a chunked upload (up to 5 GB); follow with PUT /:id/:n and POST /:id.' },
  { method: 'GET', path: '/api/v2/export.zip', auth: 'token|session', summary: 'Stream a complete ZIP archive of the owner’s library, media, and history.' },
  { method: 'GET', path: '/api/v2/grains', auth: 'token|session', summary: 'Fetch grain coordinates for engraving pictures.' },
  { method: 'POST', path: '/api/sample', auth: 'none', summary: 'Try the homepage sample question anonymously (rate-limited; answers are never stored or logged).' },
  { method: 'POST', path: '/mcp', auth: 'oauth|token', summary: 'Stateless MCP over HTTP (2026-07-28 and earlier handshakes).' },
  { method: 'GET', path: '/.well-known/oauth-authorization-server', auth: 'none', summary: 'OAuth 2.1 authorization server metadata for MCP clients.' },
] as const;

export function openapi(c: Web) {
  const home = mountOf(c.env, c.req.raw).href;
  const failed = Object.fromEntries(
    Object.entries(FAULTS).map(([status, [code, about]]) => [
      status,
      { description: `${code}: ${about}`, content: { 'application/json': { schema: REF('Fault') } } },
    ]),
  );
  const paths = Object.fromEntries(
    catalog().map((e) => {
      const okSchema = RESPONSE_SCHEMA[e.name] ? REF(RESPONSE_SCHEMA[e.name]!) : { type: 'object' };
      const responses = { 200: { description: 'Done', content: { 'application/json': { schema: okSchema } } }, ...failed };
      const post = {
        operationId: e.name,
        tags: [e.core ? 'core' : 'more'],
        summary: e.summary,
        ...(e.detail ? { description: e.detail } : {}),
        'x-writes': e.writes,
        ...(e.free ? { 'x-free': true } : {}),
        ...(e.destroys ? { 'x-destroys': true } : {}),
        requestBody: { required: (e.input.required?.length ?? 0) > 0, content: { 'application/json': { schema: e.input } } },
        responses,
      };
      if (e.writes) return [`/api/v2/${e.name}`, { post }];
      const get = {
        operationId: `${e.name}_get`,
        tags: [e.core ? 'core' : 'more'],
        summary: e.summary,
        description: `Authenticated read-only GET form of ${e.name}. Pass URL-encoded JSON in ?input={...} or scalar query fields. Unauthenticated requests return 401 signed_out.`,
        'x-writes': false,
        ...(e.free ? { 'x-free': true } : {}),
        parameters: [
          { name: 'input', in: 'query', required: false, description: 'URL-encoded JSON object matching the POST request body', schema: { type: 'string' } },
        ],
        responses,
      };
      return [`/api/v2/${e.name}`, { post, get }];
    }),
  );
  return c.json(
    {
      openapi: '3.1.0',
      info: {
        title: 'Scry',
        version: VERSION,
        summary: 'Learn anything, and keep it.',
        description: `Headless-by-Default JSON API. Every operation is POST /api/v2/<name> with a JSON body; read operations also answer GET /api/v2/<name>?input=<json>. Health check: GET ${home}api/health (alias /healthz). Agent guide: ${home}llms.txt. How to teach with it: ${home}skill.md`,
      },
      servers: [{ url: home.replace(/\/$/, '') }],
      security: [{ token: [] }, { session: [] }],
      tags: [
        { name: 'core', description: 'Studying, adding and looking things up' },
        { name: 'more', description: 'Everything else' },
      ],
      paths,
      components: {
        securitySchemes: {
          token: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'scry_...',
            description: 'Personal or agent token from Settings → Agents or device login (POST /api/auth/device/code). Starts with scry_.',
          },
          session: {
            type: 'apiKey',
            in: 'cookie',
            name: 'better-auth.session_token',
            description: 'Session cookie from POST /api/auth/sign-in/email-otp. Mutating requests with cookies require a same-origin Origin header.',
          },
        },
        schemas: SCHEMAS,
      },
      'x-endpoints': AUX_ENDPOINTS,
    },
    200,
    { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' },
  );
}

export function llms(c: Web) {
  const home = mountOf(c.env, c.req.raw).href;
  const line = (e: Entry) => `- [${e.name}](${home}api/v2/${e.name}?describe): ${e.summary}`;
  const some = (title: string, list: Entry[]) => `## ${title}\n\n${list.map(line).join('\n')}`;
  const text = `# Scry

> Learn anything, and keep it. Scry holds what someone wants to know as ideas in topics, asks about each just before it would be forgotten, and judges the answer.

Connect with MCP at ${home}mcp (it opens the browser to sign in; for Claude Code: \`claude mcp add --transport http scry ${home}mcp\`), or call the headless JSON API at \`POST ${home}api/v2/<operation>\` (read operations also support \`GET ${home}api/v2/<operation>?input=<json>\`).

## Read first

- [The skill](${home}skill.md): ${frontmatter.description ?? 'How to quiz someone well and write material that lasts.'}
- [OpenAPI 3.1.0](${home}openapi.json): every operation with its input, auth, and error schemas
- [Operations index](${home}api/v2): live list of operations
- [Health](${home}api/health): service health and version (also \`GET ${home}healthz\`)

## Authentication & headers

- **Bearer token (agents, CLI, native clients):** Send \`Authorization: Bearer scry_…\`. Create tokens in Settings → Agents, via device flow (\`POST ${home}api/auth/device/code\` → \`POST ${home}api/auth/device/token\`), or via OAuth 2.1 (\`${home}.well-known/oauth-authorization-server\`) for \`/mcp\`.
- **Session cookie (first-party apps):** \`POST ${home}api/auth/email-otp/send-verification-otp\` → \`POST ${home}api/auth/sign-in/email-otp\` → \`GET ${home}api/auth/get-session\` → \`POST ${home}api/auth/sign-out\`. Mutating cookie requests require a same-origin \`Origin\` header.
- **Headers:** Send \`X-Scry-Tz: <IANA timezone>\` so study days align with the learner's 4 a.m. boundary. On local dev instances (\`LOCAL=1\`), \`X-Scry-Now: <Unix ms>\` overrides the clock.
- **Errors:** Consistent JSON envelope \`{ "error": { "code", "message", "fix" } }\` with HTTP status codes: \`400 bad_input\`, \`401 signed_out\`, \`402 plan\`, \`403 read_only\`, \`404 not_found\`, \`409 clash\`, \`413 too_much\`, \`429 slow_down\`, \`502 model\`, \`503 busy\`.
- **Privacy & anti-spoiler rules:** Every resource is strictly scoped to its owner (another user's ID returns \`404 not_found\`). For agent tokens, due or currently asked ideas have their claims, lessons, and answers veiled until an attempt is submitted via \`answer\`. Anonymous sample checks (\`POST ${home}api/sample\`) never store or log visitor answers.

## Headless lifecycle

1. **Health & session:** \`GET /api/health\`, then \`POST /api/v2/me\` for account, plan, preferences, and counts.
2. **Decks (topics) & cards (ideas/questions):** Create deterministically with \`write_topic\`, \`write_idea\`, \`write_question\` (or generate with \`add\`); list/inspect with \`library\`, \`topic\`, \`idea\`, \`search\`; update with \`set_topic\`, \`edit\`, \`archive\`, \`restore\`, \`remove\`, \`undo\`.
3. **Study & offline sync:** Call \`study\` for ordered \`learn\` and \`ask\` steps. Call \`learned\` after a lesson (accepts offline \`at\`). Submit grades with \`answer\` (accepts idempotency \`key\`, offline \`at\`, and \`via: "offline"\`). Sync corrections with \`overrule\` or \`doubt\` using either the server answer ID (\`a_…\`) or the client idempotency \`key\`.
4. **Stats & scheduling:** Inspect recall and scheduling with \`know\`, \`history\`, \`forecast\`, and \`calibration\`.

## Non-operation HTTP endpoints

- \`POST ${home}api/v2/ask\`: streaming NDJSON conversation about the library or active step
- \`POST ${home}api/v2/files\` & \`POST ${home}api/v2/files/pieces\`: attach files (up to 100 MB single-shot or 5 GB chunked)
- \`GET ${home}api/v2/export.zip\`: full ZIP export of the learner's library, media, and history
- \`GET ${home}api/v2/grains\`, \`GET ${home}media/file/:id\`, \`GET ${home}media/picture/:id\`, \`GET ${home}speech/:file\`: authenticated media assets

${some('Studying and adding', catalog().filter((e) => e.core))}

${some('Everything else', catalog().filter((e) => !e.core))}
`;
  return c.body(text, 200, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' });
}
export const skillFile = (c: Web) => c.body(skill, 200, { 'content-type': 'text/markdown; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' });
