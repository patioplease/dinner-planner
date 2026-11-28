-- Dinnerboxd: background inventing. Run once in Supabase > SQL Editor.
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running',
  text text,
  error text,
  stop text
);
alter table public.jobs enable row level security;
drop policy if exists "read" on public.jobs;
create policy "read" on public.jobs for select to anon, authenticated using (true);
grant select on public.jobs to anon, authenticated;
grant select, insert, update on public.jobs to service_role;
