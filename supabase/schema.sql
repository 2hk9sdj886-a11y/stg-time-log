-- STG Time Log: run once in Supabase's SQL Editor (same project as Fork Ahead).
create table if not exists public.time_state (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  rev bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.time_state enable row level security;
create policy "read own"   on public.time_state for select to authenticated using ((select auth.uid()) = user_id);
create policy "insert own" on public.time_state for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "update own" on public.time_state for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update on public.time_state to authenticated;
