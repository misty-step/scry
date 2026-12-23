-- Which ideas deserve a drawing or something to play with, decided once, and when each was last begun: nothing is made twice, or tried again after it came out poor. Only what the model could not be reached for is, a day later.
CREATE TABLE IF NOT EXISTS lesson_need (
  idea TEXT PRIMARY KEY REFERENCES idea(id) ON DELETE CASCADE,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shows TEXT NOT NULL DEFAULT '',                -- mechanism, process, structure, comparison, argument, or nothing worth drawing
  varies INTEGER NOT NULL DEFAULT 0,             -- there is a cause to change and an effect to see
  decided_at INTEGER NOT NULL,
  steps_at INTEGER NOT NULL DEFAULT 0, play_at INTEGER NOT NULL DEFAULT 0, help_at INTEGER NOT NULL DEFAULT 0,
  mended INTEGER NOT NULL DEFAULT 0              -- how often a plaything of it was made again after it broke
);
ALTER TABLE lesson_need ADD COLUMN hand TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS lesson_need_owner ON lesson_need(owner, steps_at);

-- The engravings of a lesson, each a file of its owner. Here so that they can be cleared away some time after the lesson is.
CREATE TABLE IF NOT EXISTS lesson_scene (
  file TEXT PRIMARY KEY REFERENCES file(id) ON DELETE CASCADE,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lesson_scene_lesson ON lesson_scene(lesson);

-- Who has studied since tomorrow's lessons were last made for them. A row goes once that is done, so there is little to look through every minute.
CREATE TABLE IF NOT EXISTS lesson_watch (
  owner INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lesson_watch_seen ON lesson_watch(seen);
