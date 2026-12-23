-- The first hint for a question, kept so that it is there at once next time. `of` is what the question said when it was written.
CREATE TABLE IF NOT EXISTS hint (
  question TEXT PRIMARY KEY REFERENCES question(id) ON DELETE CASCADE,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  of TEXT NOT NULL, hint TEXT NOT NULL, created_at INTEGER NOT NULL
);

-- A recording belongs to whoever asked for it. No size yet: it is being made.
ALTER TABLE speech ADD COLUMN owner INTEGER REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE speech ADD COLUMN size INTEGER NOT NULL DEFAULT 0;

-- `words` is what the vector was made from, so a change to an idea shows. `bits` is the sign of each number: 96 bytes to compare instead of 3,072.
ALTER TABLE likeness ADD COLUMN words TEXT NOT NULL DEFAULT '';
ALTER TABLE likeness ADD COLUMN bits BLOB;
