-- What production's tables do not say about the daily question. Only additions, so production's own code keeps working beside this.
CREATE INDEX IF NOT EXISTS agent_tokens_user ON agent_tokens(user_id);

-- 1: off, or they said no when asked. No row at all: never asked.
ALTER TABLE reminder_settings ADD COLUMN stopped INTEGER NOT NULL DEFAULT 0;
-- 1: they set the time by hand. 0: it follows when they tend to study.
ALTER TABLE reminder_settings ADD COLUMN chosen INTEGER NOT NULL DEFAULT 0;
-- When to look again, in Unix seconds like the rest of this table.
ALTER TABLE reminder_settings ADD COLUMN next_at INTEGER NOT NULL DEFAULT 0;
-- The last question sent.
ALTER TABLE reminder_settings ADD COLUMN question TEXT NOT NULL DEFAULT '';
-- The time that was usual before they changed time zone. It counts for two days until there are more here.
ALTER TABLE reminder_settings ADD COLUMN carried INTEGER;
-- The address this device opened Scry at. A notification can only open that one.
ALTER TABLE push_subscriptions ADD COLUMN home TEXT NOT NULL DEFAULT '';
-- 1: they chose their time zone by hand. 0: it follows the device.
ALTER TABLE prefs ADD COLUMN zone_chosen INTEGER NOT NULL DEFAULT 0;
-- When their time zone last changed, in Unix ms. Hours before that were another place's.
ALTER TABLE prefs ADD COLUMN zone_at INTEGER NOT NULL DEFAULT 0;
-- What their browser last said about being counted: 'quiet' when it asked not to be, 'qa' or 'simulacra' for our own robots.
ALTER TABLE prefs ADD COLUMN counted TEXT NOT NULL DEFAULT '';
