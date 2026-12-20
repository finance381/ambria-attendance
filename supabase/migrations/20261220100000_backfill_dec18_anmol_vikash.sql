-- Backfill 2 genuinely missed Dec 18 DAR submissions, confirmed against the
-- real WhatsApp chat exports (not content-inferred -- Anmol matched directly
-- by registered phone; Vikash Anthwal via the already-confirmed "Vikas GYV"
-- display-name alias from the November reconciliation). Both sent legitimate
-- backlog-dated DARs on the morning of the 19th that dar-consolidate's Dec 19
-- night run never picked up. The other 24 names in that night's "Missing"
-- list were checked too and genuinely did not submit -- this is NOT a mass
-- backfill, just these 2 confirmed cases.
INSERT INTO public.daily_reports (emp_code, report_date, tasks, submitted_at, message_sent_at) VALUES
  ('AMB011', '2026-12-18', 'WhatsApp DAR (auto-logged, backfilled)', now(), '2026-12-19T06:33:00+00:00'),
  ('AMB100', '2026-12-18', 'WhatsApp DAR (auto-logged, backfilled)', now(), '2026-12-19T08:27:00+00:00')
ON CONFLICT (emp_code, report_date) DO NOTHING;
