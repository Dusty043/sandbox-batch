-- Mirrors WorkloadRecord / AuditEvent in src/types.ts exactly.
-- See docs/deploy/vercel-supabase.md for the two behavioral subtleties this
-- schema exists to support: updated_at is always server-stamped (never
-- caller-provided), and optional timestamp columns map to absent object keys,
-- not `null`, when read back by the store.

create table if not exists workloads (
  id text primary key,
  name text not null,
  owner text not null,
  project text not null,
  actor_id text not null,
  lane text,
  status text not null,
  manifest_json jsonb,
  policy_decision_json jsonb,
  execution_plan_json jsonb,
  provider_execution_id text,
  artifact_bucket text,
  artifact_prefix text,
  log_group text,
  log_stream text,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null,
  started_at timestamptz,
  finished_at timestamptz,
  submitted_at timestamptz
);

create index if not exists workloads_status_idx on workloads (status);
create index if not exists workloads_expires_at_idx on workloads (expires_at);
create index if not exists workloads_project_idx on workloads (project);
create index if not exists workloads_actor_id_idx on workloads (actor_id);

create table if not exists audit_events (
  seq bigserial primary key,
  id text generated always as ('audit_' || lpad(seq::text, 6, '0')) stored,
  type text not null,
  workload_id text not null,
  actor_id text not null,
  project_id text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_events_workload_id_idx on audit_events (workload_id);
create index if not exists audit_events_type_idx on audit_events (type);

alter table workloads enable row level security;
alter table audit_events enable row level security;
-- No policies created: deny-all by default. Only the direct DB connection
-- (the API's DATABASE_URL) can read/write these tables — there is no public
-- REST/anon-key access path to them.
