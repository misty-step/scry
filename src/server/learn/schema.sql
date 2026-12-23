-- What the log of answers needs, so that any memory can be made again from it exactly.
-- Where they were when they answered: which day it was depends on it.
ALTER TABLE answer ADD COLUMN tz TEXT NOT NULL DEFAULT '';
-- 1: they said they knew it, before any lesson.
ALTER TABLE answer ADD COLUMN already INTEGER NOT NULL DEFAULT 0;
-- 1: taken back. It happened, but it says nothing about what they know.
ALTER TABLE answer ADD COLUMN void INTEGER NOT NULL DEFAULT 0;
-- The first judgement, once somebody has overruled it.
ALTER TABLE answer ADD COLUMN was TEXT;
-- 1: made from the log. 0: written by something else, an import say. Then the log starts from it.
ALTER TABLE memory ADD COLUMN ours INTEGER NOT NULL DEFAULT 0;

-- What each answer said about each idea it tested. An index of the log: all of it can be made again from `answer`.
CREATE TABLE IF NOT EXISTS evidence (
  idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  answer TEXT NOT NULL REFERENCES answer(id) ON DELETE CASCADE,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  tz TEXT NOT NULL,
  outcome TEXT NOT NULL,                         -- right | close | miss | void
  help INTEGER NOT NULL DEFAULT 0, already INTEGER NOT NULL DEFAULT 0,
  counts INTEGER NOT NULL DEFAULT 0,             -- 1: it moved the memory. The first of a day does
  expected REAL,                                 -- predicted recall just before
  rev INTEGER NOT NULL DEFAULT 1,                -- goes up when it changes, so that two answers at once notice each other
  PRIMARY KEY (idea, at, answer)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS evidence_owner ON evidence(owner, at);
CREATE INDEX IF NOT EXISTS evidence_answer ON evidence(answer);
CREATE INDEX IF NOT EXISTS evidence_checked ON evidence(owner, expected, outcome) WHERE counts=1 AND expected IS NOT NULL;

-- The memory an idea already had when its log began, because it came from somewhere else. Whatever was answered up to then is in it.
CREATE TABLE IF NOT EXISTS base (idea TEXT PRIMARY KEY REFERENCES idea(id) ON DELETE CASCADE, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, held TEXT NOT NULL);

-- Lessons someone has been through.
CREATE TABLE IF NOT EXISTS taught (
  idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson TEXT NOT NULL DEFAULT '',               -- which one, if it was drawn
  help INTEGER NOT NULL DEFAULT 0,               -- 1: another way of explaining something they had met before
  took INTEGER NOT NULL DEFAULT 0,
  asked INTEGER NOT NULL DEFAULT 0,              -- 1: they have been asked about it since
  PRIMARY KEY (idea, at)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS taught_owner ON taught(owner, at);
CREATE INDEX IF NOT EXISTS taught_open ON taught(owner) WHERE asked=0;

-- The strength each topic's due dates were worked out for. When someone changes it, they are worked out again.
CREATE TABLE IF NOT EXISTS aim (topic TEXT PRIMARY KEY REFERENCES topic(id) ON DELETE CASCADE, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, keep REAL NOT NULL);

-- Ideas `study` has given an agent a question about, so that nothing else tells it the answer first.
CREATE TABLE IF NOT EXISTS unanswered (owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (owner, idea)) WITHOUT ROWID;

-- So that choosing what comes next never reads a whole library.
CREATE INDEX IF NOT EXISTS memory_half ON memory(owner, state) WHERE solid=0;
CREATE INDEX IF NOT EXISTS idea_fresh ON idea(topic, position) WHERE taught_at=0 AND deleted_at=0 AND archived_at=0;
CREATE INDEX IF NOT EXISTS question_origin ON question(owner, origin) WHERE origin<>'';
CREATE INDEX IF NOT EXISTS lesson_help ON lesson(owner, created_at) WHERE purpose='help';
CREATE INDEX IF NOT EXISTS link_owner ON link(owner, how);

-- How someone remembers, once their own answers have said more than everyone's average.
CREATE TABLE IF NOT EXISTS mind (
  owner INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  weights TEXT,                                  -- null: like everyone
  far REAL NOT NULL DEFAULT 0,                   -- the longest gap they are trusted with, in days
  answers INTEGER NOT NULL DEFAULT 0,            -- how many they were learned from
  was REAL, now REAL,                            -- how wrong the weights before, and these, were about answers neither had seen
  at INTEGER NOT NULL DEFAULT 0,                 -- when they were learned
  tried INTEGER NOT NULL DEFAULT 0,              -- how many answers there were the last time it was tried
  due INTEGER NOT NULL DEFAULT 0                 -- when to look again. 0: after the next day with answers
);
CREATE INDEX IF NOT EXISTS mind_due ON mind(due) WHERE due>0;
