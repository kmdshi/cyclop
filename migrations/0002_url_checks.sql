-- Monitors that Cyclop checks itself: the cron requests check_url and records a check-in (2xx = ok).
ALTER TABLE monitors ADD COLUMN check_url TEXT;
