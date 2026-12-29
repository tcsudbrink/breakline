-- Breakline accounts: run this once in the Supabase SQL editor (Dashboard -> SQL Editor -> New query -> paste -> Run).
-- Every table has row-level security on, so a signed-in user can only ever read or change their own rows.

-- Settings that follow the account: home port, lat/long vs Loran, Loran chain + offsets, species, run limit
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Saved spots. The app makes the id itself so spots saved offline sync later without duplicates.
-- Deleting a spot sets deleted_at instead of removing the row, so the delete reaches the user's other devices.
create table if not exists public.spots (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  td text,               -- Loran TDs at save time, e.g. "XY:26950.2/41210.7"
  sst real,              -- water temp (F) at save time
  fm integer,            -- depth (fathoms) at save time
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists spots_user_idx on public.spots (user_id, updated_at);

-- Subscription status. Only the server (Stripe webhook, using the service-role key) writes here;
-- users can read their own row but never change it.
create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'free',          -- free | pro
  status text not null default 'inactive',    -- Stripe status: active, trialing, past_due, canceled...
  current_period_end timestamptz,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.spots enable row level security;
alter table public.subscriptions enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for all
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "own spots" on public.spots;
create policy "own spots" on public.spots for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "read own subscription" on public.subscriptions;
create policy "read own subscription" on public.subscriptions for select
  using (user_id = auth.uid());

-- A profile row for every new sign-up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Access: 5-day free trial, then a subscription; free_accounts overrides both ----------
-- To make someone free: Table Editor -> free_accounts -> Insert row (their email). Works before they sign up.
-- No policies on this table, so nobody can read or change it through the app; only you in the dashboard.
create table if not exists public.free_accounts (
  email text primary key,
  note text,
  added_at timestamptz not null default now()
);
alter table public.free_accounts enable row level security;

-- What the signed-in user can do right now: free | pro | trial | expired
create or replace function public.my_access() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'status', case
      when exists (select 1 from public.free_accounts f where lower(f.email) = lower(u.email)) then 'free'
      when exists (select 1 from public.subscriptions s where s.user_id = u.id and s.plan = 'pro'
                   and s.status in ('active', 'trialing', 'past_due')) then 'pro'
      when u.created_at > now() - interval '5 days' then 'trial'
      else 'expired' end,
    'trial_ends', u.created_at + interval '5 days',
    'renews', (select s.current_period_end from public.subscriptions s where s.user_id = u.id))
  from auth.users u where u.id = auth.uid();
$$;
revoke execute on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- ---------- Who signed up: name + phone from the sign-up form (user_metadata), kept on profiles ----------
alter table public.profiles add column if not exists full_name text;
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists email text;
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone, email)
  values (new.id, new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'phone', new.email)
  on conflict (id) do update set full_name = coalesce(excluded.full_name, profiles.full_name),
    phone = coalesce(excluded.phone, profiles.phone), email = excluded.email;
  return new;
end $$;
-- backfill existing accounts
insert into public.profiles (id, email) select id, email from auth.users on conflict (id) do update set email = excluded.email;
-- ---------- v39: first/last name, home port and ad source from the sign-up form; follow-up list ----------
alter table public.profiles add column if not exists first_name text;
alter table public.profiles add column if not exists last_name text;
alter table public.profiles add column if not exists home_port text;
alter table public.profiles add column if not exists signup_source jsonb;     -- UTM tags / Google Ads click id from track.js
alter table public.profiles add column if not exists created_at timestamptz not null default now();
alter table public.subscriptions add column if not exists cancel_at_period_end boolean not null default false;
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, full_name, first_name, last_name, phone, home_port, signup_source, email)
  values (new.id, m->>'full_name', m->>'first_name', m->>'last_name', m->>'phone', m->>'home_port',
          case when jsonb_typeof(m->'src') = 'object' then m->'src' end, new.email)
  on conflict (id) do update set full_name = coalesce(excluded.full_name, profiles.full_name),
    first_name = coalesce(excluded.first_name, profiles.first_name), last_name = coalesce(excluded.last_name, profiles.last_name),
    phone = coalesce(excluded.phone, profiles.phone), home_port = coalesce(excluded.home_port, profiles.home_port),
    signup_source = coalesce(excluded.signup_source, profiles.signup_source), email = excluded.email;
  return new;
end $$;
-- earlier sign-ups: split the single name field
update public.profiles set first_name = split_part(full_name, ' ', 1),
  last_name = nullif(trim(substr(full_name, length(split_part(full_name, ' ', 1)) + 1)), '')
where first_name is null and full_name is not null;
update public.profiles p set created_at = u.created_at from auth.users u where u.id = p.id;

-- Who to call or email: trials that ended without paying, cancellations (now or at renewal), failed payments.
-- Dashboard only: Table Editor -> follow_up (no one can read it through the app).
create or replace view public.follow_up with (security_invoker = false) as
select p.first_name, p.last_name, p.email, p.phone, p.home_port,
  case
    when s.status = 'past_due' then 'card failed'
    when s.cancel_at_period_end and s.status = 'active' then 'cancelled (ends ' || to_char(s.current_period_end, 'Mon DD') || ')'
    when s.status in ('canceled', 'unpaid') then 'cancelled'
    when coalesce(s.status, '') not in ('active', 'trialing') and u.created_at < now() - interval '5 days' then 'trial ended, never paid'
  end as reason,
  u.created_at as signed_up, s.current_period_end, p.signup_source->>'utm_campaign' as campaign
from public.profiles p
join auth.users u on u.id = p.id
left join public.subscriptions s on s.user_id = p.id
where not exists (select 1 from public.free_accounts f where lower(f.email) = lower(p.email))
  and (s.status in ('past_due', 'canceled', 'unpaid') or (s.cancel_at_period_end and s.status = 'active')
       or (coalesce(s.status, '') not in ('active', 'trialing') and u.created_at < now() - interval '5 days'));
revoke all on public.follow_up from public, anon, authenticated;
-- ---------- v40: Track my day (trips + catches) and the new-sign-up email ----------
-- A day on the water: the GPS track (thinned) and the stops/turns with the answers to "why here?"
create table if not exists public.trips (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz,
  nm real,
  track jsonb not null default '[]'::jsonb,     -- [[unix seconds, lat, lon, knots], ...]
  events jsonb not null default '[]'::jsonb,    -- [{type: stop|turn, t, lat, lon, why: [...], note}]
  updated_at timestamptz not null default now()
);
-- Every fish logged, with the water it came out of (temp, color, current, depth, break strength, salinity)
create table if not exists public.catches (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  trip_id uuid references public.trips (id) on delete set null,
  species text not null,
  n integer not null default 1 check (n between 1 and 500),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  caught_at timestamptz not null,
  why jsonb not null default '[]'::jsonb,
  conditions jsonb,
  note text,
  deleted_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists catches_user_species on public.catches (user_id, species);
alter table public.trips enable row level security;
alter table public.catches enable row level security;
drop policy if exists "own trips" on public.trips;
-- v467: what the captain said about the day: {log: none | all | some, target: species}. none = fished with no bites
alter table public.trips add column if not exists effort jsonb;
create policy "own trips" on public.trips for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own catches" on public.catches;
create policy "own catches" on public.catches for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- New sign-up -> POST to the site, which emails the owner (api/signup-notify.js)
alter table public.profiles add column if not exists notified_at timestamptz;
create extension if not exists pg_net with schema extensions;
create or replace function public.notify_signup() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform net.http_post(
    url := 'https://www.breaklinefishing.com/api/signup-notify',
    body := jsonb_build_object('user_id', new.id),
    headers := '{"Content-Type": "application/json"}'::jsonb);
  return new;
exception when others then
  return new;            -- never block a sign-up over the alert
end $$;
drop trigger if exists on_profile_created_notify on public.profiles;
create trigger on_profile_created_notify after insert on public.profiles
  for each row execute function public.notify_signup();
-- ---------- v41: water alerts (tell me when this water shows up inside my run) ----------
create table if not exists public.water_alerts (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  criteria jsonb not null,                 -- Find your water settings + port lat/lon (see app.js fwCriteria)
  min_nm2 real not null default 5,         -- smallest patch worth an alert, square nautical miles
  active boolean not null default true,
  notify_email boolean not null default true,
  last_checked timestamptz,
  last_match jsonb,                        -- {nm2, patches, lat, lon, dist, brg, asof} or null when nothing matches
  last_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.water_alerts enable row level security;
drop policy if exists "own alerts" on public.water_alerts;
create policy "own alerts" on public.water_alerts for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- ---------- v42: ask people whose trial ended without paying why (api/trial-followup.js) ----------
alter table public.profiles add column if not exists trial_followup_at timestamptz;
-- Due: trial ended (5 days + 2 hours ago), signed up within the last 30 days, email confirmed, never subscribed,
-- not on the free list, not asked yet. Server only.
create or replace function public.trial_followups_due() returns table (id uuid, email text, first_name text)
language sql security definer set search_path = public as $$
  select p.id, coalesce(p.email, u.email), p.first_name
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.subscriptions s on s.user_id = p.id
  where p.trial_followup_at is null
    and u.created_at < now() - interval '5 days 2 hours'
    and u.created_at > now() - interval '30 days'
    and u.email_confirmed_at is not null
    and s.stripe_subscription_id is null
    and coalesce(s.status, '') not in ('active', 'trialing', 'past_due')
    and not exists (select 1 from public.free_accounts f where lower(f.email) = lower(coalesce(p.email, u.email)))
$$;
revoke all on function public.trial_followups_due() from public, anon, authenticated;
grant execute on function public.trial_followups_due() to service_role;
-- ---------- v43: feedback (feature ideas, bug reports) from /feedback and the app's Settings (api/feedback.js) ----------
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null default 'other',      -- idea | bug | question | other
  message text not null,
  email text not null,
  name text,
  user_id uuid references auth.users (id) on delete set null,
  page text,
  ua text,
  ip text,
  status text not null default 'new'       -- new | planned | done | wontfix: yours to track
);
alter table public.feedback enable row level security;   -- no policies: server only
create index if not exists feedback_created_idx on public.feedback (created_at desc);
-- ---------- v44: usage + health events from the app (api/usage.js) and the 6 PM daily recap (api/daily-recap.js) ----------
create table if not exists public.usage_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  sid text not null,                       -- one app session (page load)
  user_id uuid references auth.users (id) on delete cascade,
  kind text not null,                      -- open | active (1 per active minute) | chart (load time) | warn (message the user saw) | error (script error)
  prod text, area text,                    -- chart open; nearest port to the map center
  lat real, lon real, z real, ms integer, msg text,
  platform text                            -- web|pwa|android|ios / phone|tablet|desktop
);
alter table public.usage_events enable row level security;   -- no policies: server only
create index if not exists usage_events_at on public.usage_events (at desc);
create index if not exists usage_events_user on public.usage_events (user_id, at desc);
-- One row per recap sent, so the 10-minute prefetch can call the recap endpoint and it only goes out once a day
create table if not exists public.report_log (
  day text primary key,                    -- e.g. 2026-12-01 (Eastern), or 'test'
  sent_at timestamptz not null default now()
);
alter table public.report_log enable row level security;
-- v45: send the daily recap from Supabase's own scheduler too, so it doesn't depend on GitHub's (sometimes hours-late)
-- schedules. 22:00 and 23:00 UTC = 6 PM Eastern in summer and winter; the endpoint only sends once a day, at/after 6 PM ET.
create extension if not exists pg_cron;
select cron.unschedule('breakline-daily-recap') where exists (select 1 from cron.job where jobname = 'breakline-daily-recap');
select cron.schedule('breakline-daily-recap', '0 22,23 * * *',
  $$select net.http_post(url := 'https://www.breaklinefishing.com/api/daily-recap', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 60000)$$);
-- v46: prefetch watchdog on Supabase's clock (GitHub's own schedules can run hours late). Every 10 minutes:
-- restart the prefetch chain if it stopped (needs GITHUB_TOKEN in Vercel) and email if charts go stale.
select cron.unschedule('breakline-prefetch-watch') where exists (select 1 from cron.job where jobname = 'breakline-prefetch-watch');
select cron.schedule('breakline-prefetch-watch', '*/10 * * * *',
  $$select net.http_post(url := 'https://www.breaklinefishing.com/api/daily-recap?watch=1', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 60000)$$);
-- v47: who was active, from Supabase sign-in activity (session refreshes happen about hourly while the app is open).
-- Covers people still running an older cached app.js that doesn't log usage. Server only (api/daily-recap.js).
create or replace function public.auth_activity(since timestamptz)
returns table (user_id uuid, first_seen timestamptz, last_seen timestamptz, refreshes bigint, device text, ip text)
language sql stable security definer set search_path = public, auth as $$
  select s.user_id,
    least(min(s.created_at), min(rt.created_at)) as first_seen,
    greatest(max(coalesce(s.refreshed_at, s.updated_at, s.created_at)), max(rt.updated_at), max(rt.created_at)) as last_seen,
    count(rt.id) as refreshes, max(s.user_agent) as device, max(host(s.ip)) as ip
  from auth.sessions s
  left join auth.refresh_tokens rt on rt.session_id = s.id and rt.created_at >= since
  where greatest(coalesce(s.refreshed_at, s.updated_at, s.created_at), coalesce(rt.created_at, s.created_at)) >= since
  group by s.user_id
$$;
revoke all on function public.auth_activity(timestamptz) from public, anon, authenticated;
grant execute on function public.auth_activity(timestamptz) to service_role;

-- ---------- v48: Pro + AI ($200/yr) with the Ask Breakline assistant ----------
-- subscriptions.plan is now 'pro' ($100, charts) or 'pro_ai' ($200, charts + assistant); stripe-webhook.js sets it from the price.
-- Assistant allowance per US-Eastern day: Pro + AI and free_accounts 30 questions, the 5-day trial 5, plain Pro none.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  n int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;      -- no policies: only the server (secret key) touches it

create or replace function public.ai_allowance(uid uuid) returns json
language sql stable security definer set search_path = public as $$
  with u as (select id, email, created_at from auth.users where id = uid),
  t as (
    select case
      when exists (select 1 from public.free_accounts f, u where lower(f.email) = lower(u.email)) then 'full'
      when exists (select 1 from public.subscriptions s where s.user_id = uid and s.plan = 'pro_ai'
                   and s.status in ('active', 'trialing', 'past_due')) then 'full'
      when exists (select 1 from public.subscriptions s where s.user_id = uid and s.plan = 'pro'
                   and s.status in ('active', 'trialing', 'past_due')) then 'upgrade'
      when (select created_at from u) > now() - interval '5 days' then 'trial'
      else 'none' end as tier)
  select json_build_object('tier', t.tier,
    'limit', case t.tier when 'full' then 30 when 'trial' then 5 else 0 end,
    'used', coalesce((select n from public.ai_usage a where a.user_id = uid and a.day = (now() at time zone 'America/New_York')::date), 0))
  from t;
$$;

-- take one question off today's allowance; {ok:false} when there's none left (or no allowance at all)
create or replace function public.ai_take(uid uuid) returns json
language plpgsql security definer set search_path = public as $$
declare a json := public.ai_allowance(uid); lim int := (a->>'limit')::int; d date := (now() at time zone 'America/New_York')::date; used int;
begin
  if lim = 0 then return json_build_object('ok', false, 'tier', a->>'tier', 'limit', 0, 'used', 0); end if;
  insert into public.ai_usage (user_id, day, n) values (uid, d, 1)
    on conflict (user_id, day) do update set n = ai_usage.n + 1 where ai_usage.n < lim
    returning n into used;
  if used is null then return json_build_object('ok', false, 'tier', a->>'tier', 'limit', lim, 'used', lim); end if;
  return json_build_object('ok', true, 'tier', a->>'tier', 'limit', lim, 'used', used);
end $$;
revoke execute on function public.ai_allowance(uuid) from public, anon, authenticated;
revoke execute on function public.ai_take(uuid) from public, anon, authenticated;
grant execute on function public.ai_allowance(uuid) to service_role;
grant execute on function public.ai_take(uuid) to service_role;

create or replace function public.my_access() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'status', case
      when exists (select 1 from public.free_accounts f where lower(f.email) = lower(u.email)) then 'free'
      when exists (select 1 from public.subscriptions s where s.user_id = u.id and s.plan in ('pro', 'pro_ai')
                   and s.status in ('active', 'trialing', 'past_due')) then 'pro'
      when u.created_at > now() - interval '5 days' then 'trial'
      else 'expired' end,
    'plan', (select s.plan from public.subscriptions s where s.user_id = u.id and s.status in ('active', 'trialing', 'past_due')),
    'ai', public.ai_allowance(u.id),
    'trial_ends', u.created_at + interval '5 days',
    'renews', (select s.current_period_end from public.subscriptions s where s.user_id = u.id))
  from auth.users u where u.id = auth.uid();
$$;
revoke execute on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- ---------- v49: bounced / spam-flagged customer emails (Resend webhook -> api/signup-notify.js) ----------
-- One row per email per event, so Resend's retries don't email the owner twice. Also a log to look back at.
create table if not exists public.email_events (
  email_id text not null,
  type text not null,
  recipient text,
  subject text,
  reason text,
  created_at timestamptz not null default now(),
  primary key (email_id, type)
);
alter table public.email_events enable row level security;   -- no policies: server only
-- ---------- v50: "how's it going?" check-in email a few hours after sign-up (api/_checkin.js, run by api/trial-followup.js) ----------
alter table public.profiles add column if not exists checkin_at timestamptz;
create or replace function public.checkins_due() returns table (id uuid, email text, first_name text, home_port text, confirmed boolean, used boolean, lon real)
language sql security definer set search_path = public as $$
  select p.id, coalesce(p.email, u.email), p.first_name, p.home_port, u.email_confirmed_at is not null,
    exists (select 1 from public.usage_events e where e.user_id = p.id and e.kind in ('open', 'active')),
    (select e.lon from public.usage_events e where e.user_id = p.id and e.lon is not null order by e.at desc limit 1)
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.checkin_at is null
    and u.created_at < now() - interval '3 hours'
    and u.created_at > now() - interval '30 hours'
    and u.created_at > '2026-12-03 15:00+00'          -- launch: nobody who signed up before this gets a late check-in
    and not exists (select 1 from public.free_accounts f where lower(f.email) = lower(coalesce(p.email, u.email)))
$$;
revoke all on function public.checkins_due() from public, anon, authenticated;
grant execute on function public.checkins_due() to service_role;

-- ---------- v51: "your water showed up" email on day 3-4 of the trial (api/_trialwater.js, run by api/trial-followup.js) ----------
alter table public.profiles add column if not exists trial_water_at timestamptz;      -- sent
alter table public.profiles add column if not exists trial_water_tried timestamptz;   -- last looked and found no water
create or replace function public.trial_water_due() returns table (id uuid, email text, first_name text, port text, species text, max_run real, created_at timestamptz, lon real)
language sql security definer set search_path = public as $$
  select p.id, coalesce(p.email, u.email), p.first_name,
    coalesce(nullif(p.settings->>'home', ''), p.home_port), p.settings->>'species',
    case when (p.settings->>'maxRun') ~ '^[0-9.]+$' then (p.settings->>'maxRun')::real end, u.created_at,
    (select e.lon from public.usage_events e where e.user_id = p.id and e.lon is not null order by e.at desc limit 1)
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.subscriptions s on s.user_id = p.id
  where p.trial_water_at is null
    and (p.trial_water_tried is null or p.trial_water_tried < now() - interval '2 hours')
    and u.created_at < now() - interval '60 hours'
    and u.created_at > now() - interval '100 hours'
    and u.email_confirmed_at is not null
    and s.stripe_subscription_id is null
    and coalesce(s.status, '') not in ('active', 'trialing', 'past_due')
    and not exists (select 1 from public.free_accounts f where lower(f.email) = lower(coalesce(p.email, u.email)))
  order by u.created_at
$$;
revoke all on function public.trial_water_due() from public, anon, authenticated;
grant execute on function public.trial_water_due() to service_role;

-- ---------- v52: Ask Breakline log (Tyler 2026-12-04: "what they asked, what they received", to improve the app) ----------
-- One row per assistant round (api/ask.js): the question, the chart tools it called and what they returned, and the
-- answer. Shown in the 6 PM recap (api/daily-recap.js), which also deletes rows older than 90 days. Server-only.
create table if not exists public.ai_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users (id) on delete cascade,
  chat text,          -- the chat's first question (groups the rounds of one chat)
  qn int,             -- which question in the chat (1, 2, ...)
  round int,          -- 0 = the round that answered the question itself, 1+ = rounds after tool results
  q text,             -- the question this round is working on (what they typed)
  ctx text,           -- the app's context line sent with it (date, home port, species, layer, map center)
  tools jsonb,        -- tool calls the assistant made this round: [{name, input}]
  results jsonb,      -- tool results the app sent back into this round: [{name, text}] (trimmed)
  answer text,        -- the assistant's text this round
  stop text, ms int, tokens jsonb, model text, err text
);
create index if not exists ai_log_at on public.ai_log (at);
alter table public.ai_log enable row level security;   -- no policies: only the server (secret key) reads or writes it
-- ---------- v99: Outlook. Good-day alerts + daily/weekly/monthly/quarterly reports (api/_outlook.js, run from
-- api/trial-followup.js?job=outlook every 10 minutes). Each report is kept so the app can show it again. ----------
create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,                      -- good | daily | weekly | monthly | quarterly
  period text not null,                    -- 2026-12-06 (day), 2026-12-06 (week ending Sunday), 2026-11 (month), 2026-Q4
  title text not null,
  html text not null,
  data jsonb,
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, kind, period)
);
create index if not exists user_reports_user on public.user_reports (user_id, created_at desc);
alter table public.user_reports enable row level security;
drop policy if exists "read own reports" on public.user_reports;
create policy "read own reports" on public.user_reports for select to authenticated using (user_id = auth.uid());
-- Everyone who can get outlook emails: confirmed email, with their settings (home, tz, limits, notify) and access
create or replace function public.outlook_recipients()
returns table (id uuid, email text, first_name text, home_port text, settings jsonb, access text)
language sql stable security definer set search_path = public, auth as $$
  select p.id, coalesce(p.email, u.email), p.first_name, coalesce(p.settings->>'home', p.home_port), p.settings,
    case
      when exists (select 1 from public.free_accounts f where lower(f.email) = lower(coalesce(p.email, u.email))) then 'free'
      when exists (select 1 from public.subscriptions s where s.user_id = u.id and s.status in ('active', 'trialing', 'past_due')) then 'pro'
      when u.created_at > now() - interval '5 days' then 'trial'
      else 'expired' end
  from public.profiles p join auth.users u on u.id = p.id
  where u.email_confirmed_at is not null
$$;
revoke all on function public.outlook_recipients() from public, anon, authenticated;
grant execute on function public.outlook_recipients() to service_role;
select cron.unschedule('breakline-outlook') where exists (select 1 from cron.job where jobname = 'breakline-outlook');
select cron.schedule('breakline-outlook', '*/10 * * * *',
  $$select net.http_post(url := 'https://www.breaklinefishing.com/api/trial-followup?job=outlook', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 60000)$$);
-- ---------- v101: daily usage rollup (kept for Breakline Wrapped; usage_events itself is pruned after 90 days) ----------
-- One row per user per UTC day: app opens, active minutes, minutes on each chart, nearest ports looked at, and active
-- minutes by UTC hour. api/daily-recap.js refreshes the last 3 days every evening before it prunes usage_events.
create table if not exists public.usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  opens int not null default 0,
  active_min int not null default 0,
  charts jsonb not null default '{}'::jsonb,      -- chart -> active minutes
  areas jsonb not null default '{}'::jsonb,       -- nearest port to the map -> minutes
  hours jsonb not null default '{}'::jsonb,       -- UTC hour -> minutes
  platform text,
  primary key (user_id, day)
);
alter table public.usage_daily enable row level security;   -- no policies: server only
create or replace function public.usage_rollup(since timestamptz) returns int
language sql security definer set search_path = public as $$
  with e as (
    select user_id, (at at time zone 'utc')::date d, kind, prod, area, extract(hour from at at time zone 'utc')::int h, platform
    from public.usage_events where user_id is not null and at >= date_trunc('day', since at time zone 'utc') at time zone 'utc'),
  base as (select user_id, d, count(*) filter (where kind = 'open') opens, count(*) filter (where kind = 'active') act,
             mode() within group (order by platform) plat from e group by 1, 2),
  ch as (select user_id, d, jsonb_object_agg(prod, n) j from (select user_id, d, prod, count(*) n from e where kind = 'active' and prod is not null group by 1, 2, 3) x group by 1, 2),
  ar as (select user_id, d, jsonb_object_agg(area, n) j from (select user_id, d, area, count(*) n from e where kind = 'active' and area is not null group by 1, 2, 3) x group by 1, 2),
  hr as (select user_id, d, jsonb_object_agg(h::text, n) j from (select user_id, d, h, count(*) n from e where kind in ('open', 'active') group by 1, 2, 3) x group by 1, 2),
  up as (
    insert into public.usage_daily (user_id, day, opens, active_min, charts, areas, hours, platform)
    select b.user_id, b.d, b.opens, b.act, coalesce(ch.j, '{}'), coalesce(ar.j, '{}'), coalesce(hr.j, '{}'), b.plat
    from base b left join ch using (user_id, d) left join ar using (user_id, d) left join hr using (user_id, d)
    on conflict (user_id, day) do update set opens = excluded.opens, active_min = excluded.active_min, charts = excluded.charts,
      areas = excluded.areas, hours = excluded.hours, platform = excluded.platform
    returning 1)
  select count(*)::int from up
$$;
revoke all on function public.usage_rollup(timestamptz) from public, anon, authenticated;
grant execute on function public.usage_rollup(timestamptz) to service_role;
select public.usage_rollup('2026-01-01');

-- ---------- v152: founding member month: every trial runs through Dec 31 (or 5 days, whichever is later) ----------
-- Applied 2026-12-07 from supabase/founding-month.sql: adds public.trial_ends_at() and rewrites my_access, ai_allowance,
-- outlook_recipients, trial_followups_due and the follow_up view to use it. Change the date there to end or extend it.

-- v165: which regions people jump to (Jump to menu) and set as home, anonymous (user_id and position are dropped by
-- api/usage.js for these kinds). area = the app's Jump-to key (sefl, keys, crc, pnw...), msg = home port name.
-- Admin report: select * from public.region_usage;            (last 30 days, busiest first)
create or replace view public.region_usage with (security_invoker = true) as
  select area as region,
         count(*) filter (where kind = 'jump') as jumps,
         count(*) filter (where kind = 'home') as homes_set,
         count(distinct sid) as sessions,
         max(at) as last_seen,
         (select string_agg(m, ', ') from (select msg as m from public.usage_events h where h.kind = 'home' and h.area = e.area and h.at > now() - interval '30 days' and h.msg is not null group by msg order by count(*) desc limit 5) t) as top_home_ports
  from public.usage_events e
  where kind in ('jump', 'home') and at > now() - interval '30 days' and area is not null
  group by area
  order by count(*) desc;
revoke all on public.region_usage from anon, authenticated;

-- v48: one-time "your account is free" welcome for people we comp by hand (Tyler 2026-12-09). Flag a row with
-- welcome_pending = true; POST /api/trial-followup?job=welcome&go=1 emails each flagged person once (claims the row
-- first), ?dry=1 shows what would go out without sending.
alter table public.free_accounts add column if not exists welcome_pending boolean not null default false;
alter table public.free_accounts add column if not exists welcomed_at timestamptz;
drop function if exists public.welcome_due();
create or replace function public.welcome_due() returns table (email text, first_name text, home_port text, confirmed boolean, founding boolean, paid boolean)
language sql stable security definer set search_path = public as $$
  select f.email, p.first_name, coalesce(nullif(p.settings->>'home', ''), p.home_port),
    u.email_confirmed_at is not null, p.founding_at is not null,
    exists (select 1 from public.subscriptions s where s.user_id = p.id and s.status in ('active', 'trialing', 'past_due'))
  from public.free_accounts f
  left join auth.users u on lower(u.email) = lower(f.email)
  left join public.profiles p on p.id = u.id
  where f.welcome_pending and f.welcomed_at is null;
$$;
revoke all on function public.welcome_due() from public, anon, authenticated;

-- ---------- v304: push notifications (same alerts and reports we email) ----------
-- One row per device that turned notifications on in Settings. Server-only (api/_push.js, api/account.js?op=push).
-- kind: web = browser / installed web app (data = the PushSubscription), fcm = Android app, apns = iPhone app.
create table if not exists public.push_devices (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('web', 'fcm', 'apns')),
  token text not null unique,
  data jsonb,
  created_at timestamptz not null default now(),
  last_ok timestamptz,
  fails int not null default 0
);
create index if not exists push_devices_user on public.push_devices (user_id);
alter table public.push_devices enable row level security;   -- no policies: only the service role reads or writes it

-- v340: "trial ended, didn't subscribe" email flow (api/_lapse.js, run by api/trial-followup.js every 10 minutes).
-- Tyler approved 2026-12-14. Steps: 0 heads-up before the trial ends, 1 day 0, 2 day 2 (the old "Quick question"),
-- 3 day 4-9 water (only when it shows up), 4 day 12, 5 day 25 with a personal 10% code. lapse_step = last step done
-- (or skipped); 99 = clicked "stop these emails". Free-list accounts (grandfathered, free forever) never get any of it.
alter table public.profiles add column if not exists lapse_step smallint;
alter table public.profiles add column if not exists lapse_at timestamptz;          -- last email of the flow sent
alter table public.profiles add column if not exists lapse_water_tried timestamptz; -- last looked for step 3 water, none
create or replace function public.lapse_due() returns table (id uuid, email text, first_name text, port text, species text,
  max_run real, lon real, trial_end timestamptz, founding boolean, asked boolean, step smallint, last_at timestamptz, water_tried timestamptz)
language sql security definer set search_path = public as $$
  select p.id, coalesce(p.email, u.email), p.first_name,
    coalesce(nullif(p.settings->>'home', ''), p.home_port), p.settings->>'species',
    case when (p.settings->>'maxRun') ~ '^[0-9.]+$' then (p.settings->>'maxRun')::real end,
    (select e.lon from public.usage_events e where e.user_id = p.id and e.lon is not null order by e.at desc limit 1),
    public.trial_ends_at(u.created_at), p.founding_at is not null, p.trial_followup_at is not null,
    p.lapse_step, p.lapse_at, p.lapse_water_tried
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.subscriptions s on s.user_id = p.id
  where public.trial_ends_at(u.created_at) < now() + interval '48 hours'
    and coalesce(p.lapse_step, -1) < 5
    and u.email_confirmed_at is not null
    and s.stripe_subscription_id is null
    and coalesce(s.status, '') not in ('active', 'trialing', 'past_due')
    and not exists (select 1 from public.free_accounts f where lower(f.email) = lower(coalesce(p.email, u.email)))
  order by public.trial_ends_at(u.created_at), u.created_at
$$;
revoke all on function public.lapse_due() from public, anon, authenticated;
grant execute on function public.lapse_due() to service_role;

-- v348: subscriptions bought inside the iPhone / Android apps (api/_store.js). Where the plan is billed:
-- 'stripe' (website, the default for every row so far), 'app_store' or 'play_store'.
alter table public.subscriptions add column if not exists store text not null default 'stripe';
-- Someone whose App Store / Google Play plan ended was a subscriber, not a trial that never paid: keep them out of the trial-ended emails.
do $mig$
declare r text; def text; new text;
begin
  foreach r in array array['public.lapse_due()', 'public.trial_followups_due()'] loop
    def := pg_get_functiondef(r::regprocedure);
    if def like '%s.store%' then continue; end if;
    new := replace(def, 's.stripe_subscription_id is null', 's.stripe_subscription_id is null and coalesce(s.store, ''stripe'') = ''stripe''');
    if new = def then raise exception 'no match in %', r; end if;
    execute new;
  end loop;
end $mig$;
-- ---------- v430: Ask Breakline chat history follows the account across devices (app.js chatSync).
-- One row per chat: the page as shown (html, spot buttons) and the assistant's memory (msgs, notes). Deletes are
-- tombstones so every device drops the chat; the app clears its own rows older than 90 days. ----------
create table if not exists public.ask_chats (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 2 and 40),
  title text not null default '',
  data jsonb,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (data is null or pg_column_size(data) < 2000000)
);
create index if not exists ask_chats_user_upd on public.ask_chats (user_id, updated_at desc);
alter table public.ask_chats enable row level security;
drop policy if exists "own chats" on public.ask_chats;
create policy "own chats" on public.ask_chats for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
