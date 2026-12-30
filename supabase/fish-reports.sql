-- ---------- v469: fishing reports people add themselves (yours or someone else's) ----------
-- shared = false: only the person who added it, and Breakline's scoring (service role), can read it.
-- shared = true: other signed-in anglers see the day, fish, counts and position through reports_week(). Never who added it,
-- whose report it was (who) or the note: those columns don't leave the owner's own rows. v473: plus boat, a name the person adding the
-- report chose to show everyone (optional, blank by default).
create table if not exists public.fish_reports (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null check (day >= date '2000-01-01'),
  species text not null check (species ~ '^[A-Za-z]{2,14}$'),        -- a Breakline fish key, or 'other': no free text, so no names
  caught integer not null default 0 check (caught between 0 and 500),
  bites integer not null default 0 check (bites between 0 and 500),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  shared boolean not null default false,
  other boolean not null default false,                              -- added for someone else
  who text check (length(who) <= 60),                                -- private
  note text check (length(note) <= 500),                             -- private
  conditions jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (bites >= caught)
);
alter table public.fish_reports add column if not exists boat text check (length(boat) <= 40);   -- v473: public, only kept on a shared report
create index if not exists fish_reports_shared_day on public.fish_reports (day desc) where shared and deleted_at is null;
create index if not exists fish_reports_user on public.fish_reports (user_id, day desc);
alter table public.fish_reports enable row level security;
revoke all on public.fish_reports from anon;
drop policy if exists "own fish reports" on public.fish_reports;
create policy "own fish reports" on public.fish_reports for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- no future days, and no more than 60 new reports a day from one account
create or replace function public.fish_report_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.day > (now() at time zone 'Pacific/Auckland')::date then raise exception 'That day has not happened yet'; end if;
  if tg_op = 'INSERT' and not exists (select 1 from public.fish_reports where id = new.id)
     and (select count(*) from public.fish_reports where user_id = new.user_id and created_at > now() - interval '1 day') >= 60
    then raise exception 'Too many reports today'; end if;
  if not new.shared then new.boat := null; end if;
  if tg_op = 'INSERT' then new.created_at := now(); else new.created_at := old.created_at; end if;
  return new;
end $$;
drop trigger if exists fish_report_check on public.fish_reports;
create trigger fish_report_check before insert or update on public.fish_reports for each row execute function public.fish_report_check();

-- "This looks wrong": hides it for the person who said so, and for everyone once two different people have
create table if not exists public.fish_report_flags (
  report_id uuid not null references public.fish_reports (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  primary key (report_id, user_id)
);
alter table public.fish_report_flags enable row level security;   -- no policies: only through the functions below
revoke all on public.fish_report_flags from anon, authenticated;

drop function if exists public.reports_week();
create function public.reports_week()
returns table (id uuid, day date, species text, caught integer, bites integer, lat double precision, lon double precision, boat text)
language sql stable security definer set search_path = public as $$
  select r.id, r.day, r.species, r.caught, r.bites, r.lat, r.lon, r.boat
  from public.fish_reports r
  where auth.uid() is not null and (public.my_access()->>'status') <> 'expired'
    and r.shared and r.deleted_at is null and r.user_id <> auth.uid() and r.day >= current_date - 8
    and not exists (select 1 from public.fish_report_flags f where f.report_id = r.id and f.user_id = auth.uid())
    and (select count(*) from public.fish_report_flags f where f.report_id = r.id) < 2
  order by r.day desc, r.created_at desc limit 1000;
$$;
revoke execute on function public.reports_week() from public, anon;
grant execute on function public.reports_week() to authenticated;

create or replace function public.report_flag(rid uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.fish_report_flags (report_id, user_id)
  select r.id, auth.uid() from public.fish_reports r where r.id = rid and r.shared and auth.uid() is not null and r.user_id <> auth.uid()
  on conflict do nothing;
$$;
revoke execute on function public.report_flag(uuid) from public, anon;
grant execute on function public.report_flag(uuid) to authenticated;
