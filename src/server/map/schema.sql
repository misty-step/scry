-- Where a topic sits on the map. Once it has a place it keeps it, so that a person can find their way by memory.
CREATE TABLE IF NOT EXISTS seat (
  topic TEXT PRIMARY KEY REFERENCES topic(id) ON DELETE CASCADE,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  x REAL NOT NULL, y REAL NOT NULL,
  middle BLOB                                    -- what its ideas mean, on average
);
CREATE INDEX IF NOT EXISTS seat_owner ON seat(owner);
