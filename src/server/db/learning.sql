-- Everything Scry knows about what you want to know. Singular names, so these sit beside production's older tables in one database.
-- Times are Unix MILLISECONDS. 0 means never.

CREATE TABLE IF NOT EXISTS "deviceCode" (id TEXT NOT NULL PRIMARY KEY, "deviceCode" TEXT NOT NULL UNIQUE, "userCode" TEXT NOT NULL UNIQUE, "userId" TEXT, "expiresAt" DATE NOT NULL, status TEXT NOT NULL, "lastPolledAt" DATE, "pollingInterval" INTEGER, "clientId" TEXT, scope TEXT);

CREATE TABLE IF NOT EXISTS prefs (
  owner INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  minutes INTEGER NOT NULL DEFAULT 10 CHECK (minutes BETWEEN 1 AND 240),
  voice TEXT NOT NULL DEFAULT 'Ashley',
  rate REAL NOT NULL DEFAULT 1,
  read_aloud INTEGER NOT NULL DEFAULT 0,
  sound INTEGER NOT NULL DEFAULT 1,
  touch INTEGER NOT NULL DEFAULT 1,
  reminders_paused_until INTEGER NOT NULL DEFAULT 0,
  reminders_ignored INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS topic (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  wish TEXT NOT NULL DEFAULT '',                 -- what was asked for, word for word
  about TEXT NOT NULL DEFAULT '',                -- one sentence
  kind TEXT NOT NULL DEFAULT 'subject' CHECK (kind IN ('subject','text','set','book')),
  state TEXT NOT NULL DEFAULT 'learning' CHECK (state IN ('making','queued','learning','paused','failed')),
  keep REAL NOT NULL DEFAULT 0.9 CHECK (keep BETWEEN 0.5 AND 0.99),
  by INTEGER NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  ink TEXT NOT NULL DEFAULT 'vermilion',
  note TEXT NOT NULL DEFAULT '',                 -- why making stopped, in words for a person
  made_by TEXT NOT NULL DEFAULT 'you',           -- you | scry | agent:<token name>
  origin TEXT NOT NULL DEFAULT '',               -- starter:<slug>, readwise:<book>, anki:<deck>, v1:<id>. Bringing the same thing twice is safe.
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS topic_owner ON topic(owner, deleted_at, position);
CREATE UNIQUE INDEX IF NOT EXISTS topic_origin ON topic(owner, origin) WHERE origin <> '';

CREATE TABLE IF NOT EXISTS picture (
  id TEXT PRIMARY KEY,
  owner INTEGER REFERENCES users(id) ON DELETE CASCADE,   -- NULL: ships with Scry
  scene TEXT NOT NULL DEFAULT '',
  alt TEXT NOT NULL DEFAULT '',
  files TEXT NOT NULL,                           -- prefix in storage: <files>.ink, <files>.glow, <files>.png
  model TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS idea (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  claim TEXT NOT NULL DEFAULT '',
  why TEXT NOT NULL DEFAULT '',                  -- why anyone would want to know it
  text TEXT NOT NULL DEFAULT '',                 -- the lesson in words
  kind TEXT NOT NULL DEFAULT 'concept' CHECK (kind IN ('concept','fact','word','line','symbol','place','number')),
  glyph TEXT NOT NULL DEFAULT '',
  picture TEXT REFERENCES picture(id) ON DELETE SET NULL,
  scene TEXT NOT NULL DEFAULT '',                -- brief for its picture
  section TEXT NOT NULL DEFAULT '',
  position REAL NOT NULL DEFAULT 0,
  taught_at INTEGER NOT NULL DEFAULT 0,
  stale_at INTEGER NOT NULL DEFAULT 0,           -- when a fact should be looked up again
  version INTEGER NOT NULL DEFAULT 1,
  made_by TEXT NOT NULL DEFAULT 'you',
  model TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idea_topic ON idea(topic, deleted_at, position);
CREATE INDEX IF NOT EXISTS idea_owner ON idea(owner, deleted_at);
CREATE UNIQUE INDEX IF NOT EXISTS idea_origin ON idea(owner, origin) WHERE origin <> '';

CREATE TABLE IF NOT EXISTS likeness (idea TEXT PRIMARY KEY REFERENCES idea(id) ON DELETE CASCADE, owner INTEGER NOT NULL, vector BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS likeness_owner ON likeness(owner);

CREATE TABLE IF NOT EXISTS link (
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  a TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE,
  b TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE,
  how TEXT NOT NULL CHECK (how IN ('needs','like')),       -- a needs b first · a and b are easily confused
  made_by TEXT NOT NULL DEFAULT 'scry',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (a, b, how), CHECK (a <> b)
);
CREATE INDEX IF NOT EXISTS link_b ON link(b);

-- A cache of the answer log for one idea. `answer` is the truth.
CREATE TABLE IF NOT EXISTS memory (
  idea TEXT PRIMARY KEY REFERENCES idea(id) ON DELETE CASCADE,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  s REAL NOT NULL, f REAL NOT NULL, d REAL NOT NULL,
  state INTEGER NOT NULL DEFAULT 0, step INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL, due INTEGER NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, misses INTEGER NOT NULL DEFAULT 0,
  solid INTEGER NOT NULL DEFAULT 0, rung INTEGER NOT NULL DEFAULT 1,
  model TEXT NOT NULL DEFAULT 'fsrs-7'
);
CREATE INDEX IF NOT EXISTS memory_due ON memory(owner, due);

CREATE TABLE IF NOT EXISTS question (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, rung INTEGER NOT NULL DEFAULT 3 CHECK (rung BETWEEN 1 AND 5),
  prompt TEXT NOT NULL, body TEXT NOT NULL, answer TEXT NOT NULL, parts TEXT NOT NULL DEFAULT '[]', why TEXT NOT NULL DEFAULT '', media TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','doubted','retired')),
  asked INTEGER NOT NULL DEFAULT 0, asked_at INTEGER NOT NULL DEFAULT 0,
  made_by TEXT NOT NULL DEFAULT 'scry', model TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS question_idea ON question(idea, state, rung);

CREATE TABLE IF NOT EXISTS answer (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  asked TEXT NOT NULL,                           -- the question exactly as it was asked
  at INTEGER NOT NULL,
  reply TEXT NOT NULL,                           -- JSON Reply (a drawing is kept in storage)
  outcome TEXT NOT NULL CHECK (outcome IN ('right','close','miss')),
  judged TEXT NOT NULL,                          -- JSON Judgement
  counts INTEGER NOT NULL DEFAULT 1,             -- 0: did not move memory (learning day, taken back)
  help INTEGER NOT NULL DEFAULT 0,               -- 0 none · 1 hint · 2 second try
  because TEXT NOT NULL DEFAULT '',
  expected REAL,                                 -- predicted recall just before
  took INTEGER NOT NULL DEFAULT 0,
  via TEXT NOT NULL DEFAULT 'app',               -- app | push | offline | agent:<name> | import
  key TEXT,                                      -- the same key twice is one answer
  before TEXT, after TEXT                        -- memory around it
);
CREATE INDEX IF NOT EXISTS answer_owner ON answer(owner, at);
CREATE INDEX IF NOT EXISTS answer_idea ON answer(idea, at);
CREATE UNIQUE INDEX IF NOT EXISTS answer_key ON answer(owner, key) WHERE key IS NOT NULL;

CREATE TABLE IF NOT EXISTS lesson (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL DEFAULT 'teach' CHECK (purpose IN ('teach','help')),
  kind TEXT NOT NULL CHECK (kind IN ('steps','play','clip')),
  body TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('making','ready','broken')),
  made_by TEXT NOT NULL DEFAULT 'scry', model TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, deleted_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lesson_idea ON lesson(idea, deleted_at);

CREATE TABLE IF NOT EXISTS source (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT REFERENCES topic(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('web','pdf','video','image','audio','text','highlight','book')),
  title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',                 -- what it says, in reading order
  note TEXT NOT NULL DEFAULT '', file TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '',
  added_at INTEGER NOT NULL, deleted_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS source_topic ON source(topic);
CREATE UNIQUE INDEX IF NOT EXISTS source_origin ON source(owner, origin) WHERE origin <> '';
CREATE TABLE IF NOT EXISTS cite (idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE, source TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE, quote TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', PRIMARY KEY (idea, source, quote));

CREATE TABLE IF NOT EXISTS file (id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL);

-- Work that takes longer than a request. One row a job; the queue only carries its id.
CREATE TABLE IF NOT EXISTS job (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT REFERENCES topic(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  input TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','running','done','failed')),
  done INTEGER NOT NULL DEFAULT 0, of INTEGER NOT NULL DEFAULT 0, doing TEXT NOT NULL DEFAULT '',
  tries INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, started_at INTEGER NOT NULL DEFAULT 0, ended_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS job_open ON job(owner, state);

-- Every change, who made it, and what to put back to undo it.
CREATE TABLE IF NOT EXISTS event (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL, actor TEXT NOT NULL, op TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', say TEXT NOT NULL DEFAULT '',
  undo TEXT NOT NULL DEFAULT '', undone_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS event_owner ON event(owner, seq);

CREATE TABLE IF NOT EXISTS talk (
  id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', who TEXT NOT NULL CHECK (who IN ('you','scry')), text TEXT NOT NULL, did TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS talk_thread ON talk(owner, thread, at);

CREATE TABLE IF NOT EXISTS speech (key TEXT PRIMARY KEY, file TEXT NOT NULL, created_at INTEGER NOT NULL);

-- When they left the app, in real Unix ms, so that they can be told once what is being made is ready. 0: they are here, or were told.
ALTER TABLE prefs ADD COLUMN away_at INTEGER NOT NULL DEFAULT 0;
