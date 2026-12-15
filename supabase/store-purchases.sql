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
