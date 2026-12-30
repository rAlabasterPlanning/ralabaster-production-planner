alter table public.management_week_projects
add column kpi_label text not null default '',
add column kpi_unit text not null default '',
add column kpi_baseline numeric,
add column kpi_target numeric,
add column kpi_measurements jsonb not null default '{}'::jsonb check (jsonb_typeof(kpi_measurements)='object');
-- Quarterly measurements keyed Q1..Q4: actual, hours, eur, expected_hours, expected_eur.
-- Null/absent values are unmeasured, not zero. Existing administrator-only RLS remains active.