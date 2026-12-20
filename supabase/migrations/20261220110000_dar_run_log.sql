-- ============================================================
-- dar-consolidate's diagnostics (unknown phones, per-group fetch
-- failures, submitted/missing counts) only ever went to console.log,
-- and pg_net's own response log (net._http_response) only retains a
-- few hours of history. Both the Nov 22-29 outage and a Dec 18-19 dip
-- became impossible to root-cause after the fact for exactly this
-- reason. This table gives every run a permanent record.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.dar_run_log (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  report_date date not null,
  total_active int not null default 0,
  submitted_count int not null default 0,
  missing_count int not null default 0,
  persisted_count int not null default 0,
  unknown_phones text[] not null default '{}',
  fetch_failures text[] not null default '{}',
  error text
);

CREATE INDEX IF NOT EXISTS dar_run_log_report_date_idx ON public.dar_run_log (report_date);

ALTER TABLE public.dar_run_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY dar_run_log_no_write ON public.dar_run_log FOR ALL TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY dar_run_log_select_admin ON public.dar_run_log FOR SELECT TO authenticated USING (user_role() IN ('admin', 'manager'));
