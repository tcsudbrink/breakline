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
