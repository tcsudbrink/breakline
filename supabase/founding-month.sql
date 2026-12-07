-- v152: founding member month (Tyler 2026-12-07). Every free trial runs through Dec 31 (midnight US Eastern), or
-- 5 days from sign-up, whichever is later. Stripe isn't live yet, so nobody should hit the paywall or get the
-- "your trial ended" email in December. One rule, public.trial_ends_at(), used everywhere the trial is checked.
-- To end the promo early or extend it, change the date in trial_ends_at() only.
create or replace function public.trial_ends_at(signed_up timestamptz) returns timestamptz
language sql immutable set search_path = public as $$
  select greatest(signed_up + interval '5 days', timestamptz '2027-01-01 00:00:00 America/New_York')
$$;
grant execute on function public.trial_ends_at(timestamptz) to authenticated, service_role;

-- Rewrite the live functions in place (keeps anything changed in the dashboard since schema.sql was written).
-- Each replacement must hit, or the whole thing rolls back.
do $mig$
declare
  r record; def text; new text;
begin
  for r in select * from (values
    ('public.my_access()',            'u.created_at > now() - interval ''5 days''',            'now() < public.trial_ends_at(u.created_at)'),
    ('public.my_access()',            'u.created_at + interval ''5 days''',                    'public.trial_ends_at(u.created_at)'),
    ('public.ai_allowance(uuid)',     '(select created_at from u) > now() - interval ''5 days''', 'now() < public.trial_ends_at((select created_at from u))'),
    ('public.outlook_recipients()',   'u.created_at > now() - interval ''5 days''',            'now() < public.trial_ends_at(u.created_at)'),
    ('public.trial_followups_due()',  'u.created_at < now() - interval ''5 days 2 hours''',    'public.trial_ends_at(u.created_at) < now() - interval ''2 hours''')
  ) as t(fn, old, rep)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    new := replace(def, r.old, r.rep);
    if new = def then raise exception 'no match in %: %', r.fn, r.old; end if;
    execute new;
  end loop;
end $mig$;

-- Dashboard follow-up list: "trial ended, never paid" by the same rule
create or replace view public.follow_up with (security_invoker = false) as
select p.first_name, p.last_name, p.email, p.phone, p.home_port,
  case
    when s.status = 'past_due' then 'card failed'
    when s.cancel_at_period_end and s.status = 'active' then 'cancelled (ends ' || to_char(s.current_period_end, 'Mon DD') || ')'
    when s.status in ('canceled', 'unpaid') then 'cancelled'
    when coalesce(s.status, '') not in ('active', 'trialing') and public.trial_ends_at(u.created_at) < now() then 'trial ended, never paid'
  end as reason,
  u.created_at as signed_up, s.current_period_end, p.signup_source->>'utm_campaign' as campaign
from public.profiles p
join auth.users u on u.id = p.id
left join public.subscriptions s on s.user_id = p.id
where not exists (select 1 from public.free_accounts f where lower(f.email) = lower(p.email))
  and (s.status in ('past_due', 'canceled', 'unpaid') or (s.cancel_at_period_end and s.status = 'active')
       or (coalesce(s.status, '') not in ('active', 'trialing') and public.trial_ends_at(u.created_at) < now()));
revoke all on public.follow_up from public, anon, authenticated;

-- check: everyone not paying and not on the free list should read 'trial' now
select count(*) filter (where public.trial_ends_at(u.created_at) > now()) as in_trial,
       count(*) filter (where public.trial_ends_at(u.created_at) <= now()) as ended
from auth.users u;
