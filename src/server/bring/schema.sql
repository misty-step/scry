-- One thing somebody brought in, from the moment they dropped it to its receipt.
CREATE TABLE IF NOT EXISTS brought (
  id TEXT PRIMARY KEY,                           -- what `import` gave back, and `receipt` takes
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT '',                 -- anki | scry | cards | notes | readwise
  name TEXT NOT NULL DEFAULT '', file TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','running','done','failed')),
  doing TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, "of" INTEGER NOT NULL DEFAULT 0,
  plan TEXT NOT NULL DEFAULT '{}',               -- how far it is, so that a crash costs seconds
  tally TEXT NOT NULL DEFAULT '{}',              -- what came and what did not
  error TEXT NOT NULL DEFAULT '', job TEXT NOT NULL DEFAULT '', event INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, ended_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS brought_owner ON brought(owner, created_at);

-- What an idea was before it came here, word for word: the note with its tags and fields. Nothing someone wrote is lost for not fitting.
CREATE TABLE IF NOT EXISTS original (idea TEXT PRIMARY KEY REFERENCES idea(id) ON DELETE CASCADE, owner INTEGER NOT NULL, raw TEXT NOT NULL);
-- Long answers whose parts were only guessed while they came in, with the whole of what the card said. `needed.ts` settles them and empties this.
CREATE TABLE IF NOT EXISTS cut (question TEXT PRIMARY KEY REFERENCES question(id) ON DELETE CASCADE, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, whole TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS cut_owner ON cut(owner, at);
-- Pictures and sounds that belong to an idea, whether or not a question shows them.
CREATE TABLE IF NOT EXISTS attached (idea TEXT NOT NULL REFERENCES idea(id) ON DELETE CASCADE, file TEXT NOT NULL, owner INTEGER NOT NULL, PRIMARY KEY (idea, file));
-- Pictures whose labels were covered in Anki. What is under them is only in the picture, so each waits here, every part with its history, until someone asks Scry to read it.
CREATE TABLE IF NOT EXISTS covered (
  id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, topic TEXT NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  brought TEXT NOT NULL, origin TEXT NOT NULL, file TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', section TEXT NOT NULL DEFAULT '', position REAL NOT NULL DEFAULT 0,
  shapes TEXT NOT NULL,                          -- Anki's own words for what covers what
  cards TEXT NOT NULL,                           -- [{ card, id, life }]
  raw TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, read_at INTEGER NOT NULL DEFAULT 0, UNIQUE (owner, origin)
);
CREATE INDEX IF NOT EXISTS covered_brought ON covered(brought, read_at);
-- What someone marked while reading, a row a passage. `source` is the book or article it is from.
CREATE TABLE IF NOT EXISTS highlight (
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL,       -- readwise:<id>
  source TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  text TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', place REAL NOT NULL DEFAULT 0,       -- how far into the book
  at INTEGER NOT NULL DEFAULT 0, used_at INTEGER NOT NULL DEFAULT 0,                      -- when something was made of it
  PRIMARY KEY (owner, key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS highlight_source ON highlight(source, place);
CREATE INDEX IF NOT EXISTS brought_open ON brought(state) WHERE state IN ('waiting','running');
CREATE INDEX IF NOT EXISTS file_wanted ON file(owner, created_at) WHERE size=0;
-- A large file on its way here in pieces, and the pieces that have come. It becomes a file when all of them have.
CREATE TABLE IF NOT EXISTS arriving (
  id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, upload TEXT NOT NULL,
  name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS arriving_at ON arriving(created_at);
CREATE TABLE IF NOT EXISTS arrived (id TEXT NOT NULL REFERENCES arriving(id) ON DELETE CASCADE, n INTEGER NOT NULL, etag TEXT NOT NULL, PRIMARY KEY (id, n)) WITHOUT ROWID;

-- The first version gave its cards, topics and reviews numbers, and people's tools keep them. `/api/v1` goes on giving the same ones, and what is new gets one from a thousand million up when it is first asked for.
CREATE TABLE IF NOT EXISTS v1_number (
  kind TEXT NOT NULL CHECK (kind IN ('topic','card','review')), n INTEGER NOT NULL,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,                              -- the topic, the idea or the answer. A highlight that was a card there and is only a highlight here keeps its number to itself
  section TEXT NOT NULL DEFAULT '',              -- a topic inside a topic is a section of it here
  pinned INTEGER NOT NULL DEFAULT 0,
  near TEXT NOT NULL DEFAULT '[]',               -- numbers of topics someone tied to this one
  until INTEGER NOT NULL DEFAULT 0,              -- snoozed until then, in seconds, and when it was due before that, in milliseconds
  was INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, n)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS v1_number_id ON v1_number(kind, id, section);
CREATE INDEX IF NOT EXISTS v1_number_owner ON v1_number(owner, kind);
-- What the first version wrote down as it happened, word for word. An agent reads on from the number it stopped at.
CREATE TABLE IF NOT EXISTS v1_event (owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (owner, seq)) WITHOUT ROWID;
-- Reviews an agent sent with a key. Sent again, even now, each is still one review.
CREATE TABLE IF NOT EXISTS v1_retry (
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL,
  answer TEXT NOT NULL REFERENCES answer(id) ON DELETE CASCADE,
  mark TEXT NOT NULL,                            -- a fingerprint of what was sent
  schedule TEXT NOT NULL,                        -- what it was told then
  PRIMARY KEY (owner, key)
) WITHOUT ROWID;
