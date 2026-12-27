-- Run with ON_ERROR_STOP as postgres on a disposable migrated database.
-- All fixtures, grants and modifications roll back. Never run on production.
begin;
insert into auth.users(id) values ('a0000000-0000-4000-8000-000000000001'),
                                  ('b0000000-0000-4000-8000-000000000002');

create function pg_temp.check_that(ok boolean, label text) returns void
language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Failed %', label; end if;
end
$$;

create function pg_temp.device() returns jsonb language sql as $$
  select jsonb_build_object('endpoint','https://fcm.googleapis.com/fcm/send/testing',
    'keys',jsonb_build_object('auth',repeat('A',22),'p256dh','B' || repeat('A',86)))
$$;

create function pg_temp.check_locked() returns void language plpgsql as $$
begin
  perform pg_temp.check_that(public.dayfold_premium() is false, 'no active Premium');
  begin
    perform public.dayfold_read();
    raise exception 'Premium read accepted';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.dayfold_write(0,'{"version":1,"projects":[],"tasks":[]}');
    raise exception 'Premium write accepted';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.dayfold_subscribe(pg_temp.device());
    raise exception 'Premium device registration accepted';
  exception when sqlstate '42501' then null;
  end;
end
$$;

select pg_temp.check_that(not has_function_privilege('anon','public.dayfold_export()','execute'), 'anonymous export');
select pg_temp.check_that(not has_function_privilege('anon','public.dayfold_premium()','execute'), 'anonymous status');
select pg_temp.check_that(not has_function_privilege('authenticated','public.dayfold_eligible(uuid[])','execute'), 'delivery eligibility access');
select pg_temp.check_that(not has_table_privilege('authenticated','dayfold_private.premium_accounts','insert'), 'no self-grants');
select pg_temp.check_that(not has_function_privilege('anon','public.dayfold_read()','execute'), 'anonymous read');
select pg_temp.check_that(not has_function_privilege('anon','public.dayfold_write(bigint,jsonb)','execute'), 'anonymous write');
select pg_temp.check_that(not has_function_privilege('authenticated','public.dayfold_claim()','execute'), 'claim access');
select pg_temp.check_that(not has_function_privilege('authenticated','public.dayfold_finish(jsonb)','execute'), 'finish access');
select pg_temp.check_that(not has_schema_privilege('authenticated','dayfold_private','usage'), 'schema isolation');

set local role authenticated;
do $$
begin
  perform public.dayfold_read();
  raise exception 'Unauthenticated call accepted';
exception when insufficient_privilege then null;
end
$$;
-- Client-supplied profile metadata cannot unlock Premium.
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","user_metadata":{"premium":true}}';
select pg_temp.check_locked();
select pg_temp.check_that(public.dayfold_export() is null, 'no backup yet');
select pg_temp.check_that(public.dayfold_unsubscribe(pg_temp.device()->>'endpoint'), 'free unsubscribe');
reset role;
select pg_temp.check_that(not exists(select from dayfold_private.planners), 'no accidental planner creation');
insert into dayfold_private.premium_accounts(user_id,expires_at) values
  ('a0000000-0000-4000-8000-000000000001',null),
  ('b0000000-0000-4000-8000-000000000002',now() + interval '1 day');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
select pg_temp.check_that(public.dayfold_premium(), 'perpetual grant');
select pg_temp.check_that(public.dayfold_read() = '{"revision":0,"planner":null}', 'first read');

do $$
declare
  -- Rounded down to the previous minute in a zone with a half-hour offset.
  wall timestamp := (now() at time zone 'Asia/Kolkata') + interval '14 minutes';
  active jsonb := jsonb_build_object('id','task','title','Phone the dentist',
    'when',to_char(wall,'YYYY-MM-DD'),'time',to_char(wall,'HH24:MI'),
    'timeZone','Asia/Kolkata','reminder',15);
  plan jsonb := jsonb_build_object('version',1,'projects','[]'::jsonb,
    'tasks',jsonb_build_array(
      active,
      active || '{"id":"deleted","deleted":"2026-01-01"}',
      active || '{"id":"done","completed":"2026-01-01"}',
      active || '{"id":"sample","sample":true}',
      active || '{"id":"disabled","reminder":null}',
      active || '{"id":"stale","when":"2020-01-01"}',
      active || '{"id":"later","when":"2200-01-01"}'
    ));
begin
  perform pg_temp.check_that(public.dayfold_write(0,plan) = '{"revision":1,"ok":true}', 'first save');
  perform pg_temp.check_that(public.dayfold_write(0,'{}') = '{"revision":1,"ok":false}', 'stale save');
  perform pg_temp.check_that(public.dayfold_read()->'planner' = plan, 'conflict preserves contents');
  begin
    perform public.dayfold_write(1,jsonb_set(plan,'{tasks,0,timeZone}','"Bad/Zone"'));
    raise exception 'Invalid time zone accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.dayfold_write(1,jsonb_set(plan,'{tasks,0,reminder}','-1'));
    raise exception 'Negative offset accepted';
  exception when invalid_parameter_value then null;
  end;
  perform pg_temp.check_that(public.dayfold_read()->>'revision' = '1','failed write rollback');
  begin
    perform public.dayfold_subscribe(jsonb_set(pg_temp.device(),'{endpoint}','"https://fcm.googleapis.com@127.0.0.1/x"'));
    raise exception 'Invalid endpoint accepted';
  exception when invalid_parameter_value then null;
  end;
  perform pg_temp.check_that(public.dayfold_subscribe(pg_temp.device()), 'register after scheduling');
  perform pg_temp.check_that(public.dayfold_subscribe(pg_temp.device()), 'repeat subscription');
end
$$;

-- A worker may have fetched an unmasked title before the user turned on
-- encrypted sync. Exercise the same RPCs and role transitions as the worker.
savepoint reminder_privacy;
set local role service_role;
select set_config('test.old_lease', (select lease::text from public.dayfold_claim()), true);
set local role authenticated;
select pg_temp.check_that(public.dayfold_seal(1, jsonb_build_object(
  'version',4,'salt',repeat('A',22),'iv',repeat('B',16),'body',repeat('C',24),
  'tasks',jsonb_build_array((public.dayfold_read()#>'{planner,tasks,0}') ||
    '{"title":"Dayfold reminder"}'::jsonb)
)) = '{"ok":true,"revision":2}', 'mask queued task title');
set local role service_role;
do $$
declare
  old_lease uuid := current_setting('test.old_lease')::uuid;
  replacement record;
begin
  perform pg_temp.check_that(public.dayfold_eligible(array[old_lease]) = '[]', 'old title ineligible');
  select * into strict replacement from public.dayfold_claim();
  perform pg_temp.check_that(replacement.lease <> old_lease and
    replacement.payload->>'title' = 'Dayfold reminder', 'replacement uses masked title');
  perform pg_temp.check_that(not exists(select from public.dayfold_claim()), 'only one replacement');
  perform public.dayfold_finish(jsonb_build_array(jsonb_build_object('lease',old_lease,'outcome','expired')));
  perform pg_temp.check_that(public.dayfold_eligible(array[replacement.lease]) =
    jsonb_build_array(replacement.lease), 'stale acknowledgement leaves replacement eligible');
  perform public.dayfold_finish(jsonb_build_array(jsonb_build_object('lease',replacement.lease,'outcome','sent')));
end
$$;
reset role;
update dayfold_private.deliveries set title = 'Changed after delivery' where task_id = 'task';
select pg_temp.check_that((select available_at is null and lease is null and attempts = 1
  from dayfold_private.deliveries where task_id = 'task'), 'completed delivery stays terminal');
select pg_temp.check_that((select sent = 1 and expired = 0 from dayfold_private.delivery_totals
  where day = (statement_timestamp() at time zone 'UTC')::date), 'only valid acknowledgements counted');
rollback to reminder_privacy;

set local request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
select pg_temp.check_that(public.dayfold_premium(), 'time-limited grant');
select pg_temp.check_that(public.dayfold_export() is null, 'other backup hidden');
select pg_temp.check_that(public.dayfold_read() = '{"revision":0,"planner":null}', 'other planner hidden');
select pg_temp.check_that(public.dayfold_write(0,'{"version":1,"projects":[],"tasks":[]}') =
  '{"revision":1,"ok":true}', 'independent revisions');
select public.dayfold_unsubscribe(pg_temp.device()->>'endpoint');
do $$
begin
  perform public.dayfold_subscribe(pg_temp.device());
  raise exception 'Device reassigned across accounts';
exception when invalid_parameter_value then null;
end
$$;

reset role;
select pg_temp.check_that((select count(*)=2 from dayfold_private.deliveries), 'only active and future reminders');
-- Even an accidental table grant is denied by RLS.
grant usage on schema dayfold_private to authenticated;
grant select on all tables in schema dayfold_private to authenticated;
set local role authenticated;
select pg_temp.check_that(not exists(select from dayfold_private.premium_accounts), 'RLS on Premium');
select pg_temp.check_that(not exists(select from dayfold_private.planners), 'RLS on planners');
select pg_temp.check_that(not exists(select from dayfold_private.devices), 'RLS on devices');
select pg_temp.check_that(not exists(select from dayfold_private.deliveries), 'RLS on deliveries');

reset role;
update dayfold_private.premium_accounts set expires_at = statement_timestamp();
set local role authenticated;
select pg_temp.check_locked();
select pg_temp.check_that(public.dayfold_export() = '{"version":1,"projects":[],"tasks":[]}', 'expired backup contains own data only');
set local role service_role;
select pg_temp.check_that(not exists(select from public.dayfold_claim()), 'expired reminders cannot be claimed');
reset role;
update dayfold_private.premium_accounts set expires_at = null where user_id = 'a0000000-0000-4000-8000-000000000001';
set local role service_role;
do $$
declare
  job record;
begin
  select * into strict job from public.dayfold_claim();
  perform pg_temp.check_that(public.dayfold_eligible(array[job.lease]) = jsonb_build_array(job.lease), 'live lease eligible');
  perform pg_temp.check_that(job.payload->>'id' = 'task' and job.payload->>'title' = 'Phone the dentist', 'payload');
  perform pg_temp.check_that((job.payload->>'at')::bigint =
    (extract(epoch from date_trunc('minute',now()) - interval '1 minute')*1000)::bigint, 'UTC epoch milliseconds');
  perform pg_temp.check_that(not exists(select from public.dayfold_claim()), 'no double claim');
  perform public.dayfold_finish(jsonb_build_array(jsonb_build_object('lease',job.lease,'outcome','retry')));
  perform pg_temp.check_that(public.dayfold_eligible(array[job.lease]) = '[]', 'old lease ineligible');
  perform pg_temp.check_that(not exists(select from public.dayfold_claim()), 'retry backoff');
  perform public.dayfold_finish(jsonb_build_array(jsonb_build_object('lease',job.lease,'outcome','expired')));
end
$$;

savepoint reminder_retries;
reset role;
update dayfold_private.deliveries set title = 'Changed during backoff' where task_id = 'task';
select pg_temp.check_that((select available_at > now() and attempts = 1 and lease is null
  from dayfold_private.deliveries where task_id = 'task'), 'title edit preserves retry backoff');
update dayfold_private.deliveries set attempts = 4, available_at = now() where task_id = 'task';
set local role service_role;
select set_config('test.final_lease', (select lease::text from public.dayfold_claim()), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.dayfold_write(1,jsonb_set(public.dayfold_read()->'planner','{tasks,0,title}','"Updated title"'));
set local role service_role;
do $$
declare
  replacement record;
begin
  select * into strict replacement from public.dayfold_claim();
  perform pg_temp.check_that(replacement.lease <> current_setting('test.final_lease')::uuid and
    replacement.payload->>'title' = 'Updated title', 'final claim replaced after renaming');
  perform public.dayfold_finish(jsonb_build_array(jsonb_build_object('lease',replacement.lease,'outcome','retry')));
end
$$;
reset role;
select pg_temp.check_that((select available_at is null and attempts = 5 and lease is null
  from dayfold_private.deliveries where task_id = 'task'), 'final attempt still exhausts retry budget');
rollback to reminder_retries;

reset role;
update dayfold_private.deliveries set available_at = now() where task_id = 'task';
set local role service_role;
do $$
declare
  job record;
begin
  select * into strict job from public.dayfold_claim();
  perform public.dayfold_finish(jsonb_build_array(jsonb_build_object('lease',job.lease,'outcome','sent')));
end
$$;
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
select pg_temp.check_that(public.dayfold_write(1,public.dayfold_read()->'planner') =
  '{"revision":2,"ok":true}', 'owner can still write');
set local role service_role;
select pg_temp.check_that(not exists(select from public.dayfold_claim()), 'save preserves completed delivery');
set local role authenticated;
select public.dayfold_write(2,jsonb_set(public.dayfold_read()->'planner','{tasks,0,completed}','"2026-01-01"'));
reset role;
select pg_temp.check_that((select count(*)=1 from dayfold_private.deliveries), 'completion removes pending item');
set local role authenticated;
select public.dayfold_write(3,jsonb_set(public.dayfold_read()->'planner','{tasks,0,completed}','""'));
set local role service_role;
select public.dayfold_finish(jsonb_agg(jsonb_build_object('lease',lease,'outcome','expired'))) from public.dayfold_claim();
reset role;
select pg_temp.check_that(not exists(select from dayfold_private.devices), 'expired device removed');
select pg_temp.check_that(not exists(select from dayfold_private.deliveries), 'device removal cascades');

-- Expiry or revocation between claiming a job and contacting its provider.
set local role authenticated;
select public.dayfold_subscribe(pg_temp.device());
set local role service_role;
select set_config('test.lease', (select lease::text from public.dayfold_claim()), true);
reset role;
update dayfold_private.premium_accounts set expires_at = now() - interval '1 second';
set local role service_role;
select pg_temp.check_that(public.dayfold_eligible(array[current_setting('test.lease')::uuid]) = '[]', 'expired grant blocks dispatch');
reset role;
delete from dayfold_private.premium_accounts;
set local role service_role;
select pg_temp.check_that(public.dayfold_eligible(array[current_setting('test.lease')::uuid]) = '[]', 'revocation blocks dispatch');
set local role authenticated;
select pg_temp.check_locked();
select pg_temp.check_that(public.dayfold_export()#>>'{tasks,0,id}' = 'task', 'revoked backup preserved');
select pg_temp.check_that(public.dayfold_unsubscribe(pg_temp.device()->>'endpoint'), 'revoked account can unsubscribe');
reset role;
select pg_temp.check_that(not exists(select from dayfold_private.devices), 'unsubscribed after revocation');
rollback;
