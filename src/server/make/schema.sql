-- A running job says it is alive every few seconds, so one whose machine stopped is noticed within a minute or two.
ALTER TABLE job ADD COLUMN beat INTEGER NOT NULL DEFAULT 0;

-- What a run has already worked out or paid for, so the next try after a crash goes on from there.
ALTER TABLE job ADD COLUMN kept TEXT NOT NULL DEFAULT '{}';
-- Names found on a picture and where they are, as JSON. Questions that ask someone to point at them are made from this.
ALTER TABLE source ADD COLUMN labels TEXT NOT NULL DEFAULT '';

-- Who is in a set and how its members are asked about. Questions for sets are made from this, by code.
CREATE TABLE IF NOT EXISTS roster (topic TEXT PRIMARY KEY REFERENCES topic(id) ON DELETE CASCADE, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS job_state ON job(state);
CREATE INDEX IF NOT EXISTS job_topic ON job(topic, state);
CREATE INDEX IF NOT EXISTS job_gone ON job(topic) WHERE error='the topic was deleted';
CREATE INDEX IF NOT EXISTS topic_making ON topic(updated_at) WHERE state='making';
