-- TECH ARENA 2.0 (CYBERXCAPE) database schema for Supabase / Postgres.
--
-- How to use:
--   1. Supabase dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
--   2. Project Settings -> API: copy the Project URL and the service_role (secret) key
--      into .env as SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
--   3. Start the server. On first boot it seeds the default questions and programs.
--
-- Security model: only the Express server talks to the database, using the
-- service_role key (which bypasses RLS). Row Level Security is ON with no
-- policies, so the public anon key can read or write NOTHING. Never put the
-- service_role key in frontend code.

create table if not exists public.arena_settings (
  id                    smallint primary key default 1 check (id = 1),
  phase                 text not null default 'waiting'
                        check (phase in ('waiting','stage1','stage1_ended','stage2','completed')),
  stage1_duration_sec   integer not null default 1800,
  stage2_duration_sec   integer not null default 2700,
  stage1_cutoff_score   integer default 10,
  stage1_cutoff_percent integer default 50,
  access_code           text default 'CYBER26',
  max_teams             integer default 0,
  shuffle_questions     boolean default true,
  shuffle_options       boolean default true,
  shuffle_challenges    boolean default true,
  max_strikes           integer default 3,
  stage1_speed_bonus    integer default 0,
  stage2_speed_bonus    integer default 0,
  stage1_started_at_ms  bigint,
  stage2_started_at_ms  bigint,
  updated_at            timestamptz default now(),
  college_logo_url      text,
  spca_logo_url         text,
  branding_updated_at   timestamptz
);

-- Stage 1: multiple-choice quiz questions
create table if not exists public.arena_questions (
  id               text primary key,
  position         integer not null default 0,
  category         text not null default '',
  prompt           text not null,
  options          jsonb not null,               -- ["A","B","C","D"]
  correct_index    integer not null,
  points           integer not null default 50,
  negative_points  integer not null default 0,
  explanation      text not null default '',
  lock_options     boolean not null default false,
  is_active        boolean not null default true
);

-- Stage 2: programs (JavaScript debugging challenges) with hidden test cases
create table if not exists public.arena_challenges (
  id                       text primary key,
  position                 integer not null default 0,
  title                    text not null,
  category                 text not null default '',
  description              text not null default '',
  function_name            text not null,
  starter_code             text not null default '',
  reference_solution       text not null default '',
  points                   integer not null default 200,
  sample_case_description  text not null default '',
  cases                    jsonb not null default '[]'::jsonb,  -- [{name,args,expected,isSample}]
  is_active                boolean not null default true
);

-- Registered squads (solo / duo) and their live progress
create table if not exists public.arena_teams (
  team_code                text primary key,
  team_name                text not null,
  team_mode                text not null default 'solo' check (team_mode in ('solo','duo')),
  member_names             jsonb not null default '[]'::jsonb,
  join_pin                 text,
  access_granted           boolean not null default true,
  qualification_status     text not null default 'PENDING'
                           check (qualification_status in ('PENDING','QUALIFIED','DISQUALIFIED')),
  disqualification_reason  text,
  disqualified_by_rank     boolean default false,
  strike_count             integer not null default 0,
  violations               jsonb not null default '[]'::jsonb,
  stage1_started_at_ms     bigint,
  stage2_started_at_ms     bigint,
  stage1_submitted_at_ms   bigint,
  stage2_submitted_at_ms   bigint,
  stage1_score             integer,
  stage2_score             integer,
  stage1_draft             jsonb not null default '{}'::jsonb,  -- {questionId: optionIndex}
  stage2_draft             jsonb not null default '{}'::jsonb,  -- {challengeId: code}
  created_at               timestamptz not null default now()
);

-- Server-graded, HMAC-signed results (one row per squad)
create table if not exists public.arena_results (
  team_code                text primary key references public.arena_teams (team_code) on delete cascade,
  team_name                text not null,
  team_mode                text not null,
  member_names             jsonb not null default '[]'::jsonb,
  qualification_status     text not null,
  strike_count             integer not null default 0,
  disqualification_reason  text,
  stage1_score             integer not null default 0,
  stage1_correct_count     integer not null default 0,
  stage1_elapsed_ms        bigint not null default 0,
  stage1_submitted_at_ms   bigint,
  stage1_proof             text not null default '',
  stage2_score             integer not null default 0,
  stage2_passed_count      integer not null default 0,
  stage2_total_cases       integer not null default 0,
  stage2_elapsed_ms        bigint not null default 0,
  stage2_submitted_at_ms   bigint,
  stage2_proof             text not null default '',
  total_score              integer not null default 0,
  total_elapsed_ms         bigint not null default 0
);

-- Single-instance startup lock & heartbeat (detects concurrent servers sharing this DB)
create table if not exists public.arena_runtime (
  id            smallint primary key default 1 check (id = 1),
  instance_id   text not null,
  heartbeat_at  timestamptz not null default now()
);

-- Migrations for existing databases (safe to re-run)
alter table public.arena_teams     add column if not exists join_pin           text;
alter table public.arena_settings  add column if not exists shuffle_options    boolean default true;
alter table public.arena_settings  add column if not exists shuffle_challenges    boolean default true;
alter table public.arena_settings  add column if not exists max_strikes           integer default 3;
alter table public.arena_settings  add column if not exists stage1_cutoff_percent integer default 50;
alter table public.arena_questions add column if not exists lock_options          boolean not null default false;
alter table public.arena_settings  alter column shuffle_questions set default true;
-- Stage 2 = C debugging code MCQs (questions carry a stage and an optional code snippet)
alter table public.arena_questions add column if not exists stage              smallint not null default 1;
alter table public.arena_questions add column if not exists code               text;
alter table public.arena_teams     add column if not exists stage2_answers       jsonb not null default '{}'::jsonb;
alter table public.arena_teams     add column if not exists disqualified_by_rank boolean default false;

-- Lock everything down: RLS on, no policies, no grants for public roles.
alter table public.arena_settings   enable row level security;
alter table public.arena_questions  enable row level security;
alter table public.arena_challenges enable row level security;
alter table public.arena_teams      enable row level security;
alter table public.arena_results    enable row level security;
alter table public.arena_runtime    enable row level security;

revoke all on public.arena_settings, public.arena_questions, public.arena_challenges,
              public.arena_teams, public.arena_results, public.arena_runtime
  from anon, authenticated;
