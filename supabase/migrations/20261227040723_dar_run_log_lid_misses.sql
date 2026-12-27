-- Tracks WhatsApp @lid senders that dar-consolidate could not resolve to a
-- phone number (even after the explicit Whapi lookup fallback), so a future
-- mass-missing report caused by unresolved LIDs is visible in dar_run_log
-- instead of only in console logs that don't survive past the run.
ALTER TABLE public.dar_run_log ADD COLUMN IF NOT EXISTS lid_misses text[] NOT NULL DEFAULT '{}';
