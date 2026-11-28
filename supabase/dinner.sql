-- Dinnerboxd: server timers and backups. Run once in Supabase > SQL Editor.
create table if not exists public.timers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  due_at timestamptz not null,
  label text not null default 'Timer',
  subscription jsonb not null,
  sent boolean not null default false
);
create index if not exists timers_due on public.timers (due_at) where not sent;
create table if not exists public.backups (
  code text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.timers enable row level security;
alter table public.backups enable row level security;
grant select, insert, update, delete on public.timers to service_role;
grant select, insert, update, delete on public.backups to service_role;
-- Check for finished timers every 5 seconds.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('dinner-timers') where exists (select 1 from cron.job where jobname = 'dinner-timers');
select cron.schedule('dinner-timers', '5 seconds', $$
  select net.http_post(
    url := 'https://wllpjpysojdvavfxoskn.supabase.co/functions/v1/dinner',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndsbHBqcHlzb2pkdmF2Znhvc2tuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MDYxNDUsImV4cCI6MjExMTM4MjE0NX0.RSHp-WpyPdiSew0VVv4KJVzO8wvBh10RBCz-sFzCcj4"}'::jsonb,
    body := '{"action":"tick"}'::jsonb
  );
$$);

-- Photos people add, backed up (paths start with the person's private backup code).
insert into storage.buckets (id, name, public) values ('photos', 'photos', true) on conflict (id) do nothing;
