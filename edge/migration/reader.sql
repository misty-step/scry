-- Only reuse the last sync time for Reader if it took part in that sync.
ALTER TABLE readwise_connections ADD COLUMN reader INTEGER NOT NULL DEFAULT 0;
