-- Run this ONCE in Supabase (SQL Editor -> New query -> paste -> Run) BEFORE deploying the new code.
-- Safe to re-run. Adds what the Stage 2 code-MCQ round needs.
alter table public.arena_questions add column if not exists stage          smallint not null default 1;
alter table public.arena_questions add column if not exists code           text;
alter table public.arena_teams     add column if not exists stage2_answers jsonb not null default '{}'::jsonb;

-- Refresh the API schema cache so the new columns are usable immediately.
notify pgrst, 'reload schema';
