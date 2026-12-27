-- Claim a small batch in one transaction. The per-attempt lease makes stale
-- acknowledgements harmless and a crashed worker's rows become eligible again.
create function public.dayfold_claim()
returns table (lease uuid, subscription jsonb, payload jsonb)
language sql security definer set search_path = '' as $$
  with ready as (
    select q.device_id, q.task_id from dayfold_private.deliveries q
    where q.available_at <= now() and q.due_at > now() - interval '15 minutes'
      and q.attempts < 5
    order by q.available_at, q.device_id, q.task_id
    limit 24 for update skip locked
  ), claimed as (
    update dayfold_private.deliveries q
    set attempts = q.attempts + 1, lease = gen_random_uuid(),
        available_at = now() + interval '2 minutes'
    from ready r where (q.device_id,q.task_id) = (r.device_id,r.task_id)
    returning q.*
  )
  select c.lease,
    jsonb_build_object('endpoint',d.endpoint,'keys',
      jsonb_build_object('p256dh',d.p256dh,'auth',d.auth_key)),
    jsonb_build_object('id',c.task_id,'title',c.title,
      'at',(extract(epoch from c.due_at)*1000)::bigint)
  from claimed c join dayfold_private.devices d on c.device_id = d.id;
$$;

create function public.dayfold_finish(results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(results) is distinct from 'array' or jsonb_array_length(results) > 24 then
    raise exception 'Invalid delivery batch' using errcode = '22023';
  end if;
  -- Dropping an expired subscription cascades to all its queued deliveries.
  delete from dayfold_private.devices d
    using dayfold_private.deliveries q, jsonb_to_recordset(results) r(lease uuid, outcome text)
    where d.id = q.device_id and r.lease = q.lease and r.outcome = 'expired';

  update dayfold_private.deliveries q set
    available_at = case when r.outcome = 'retry' and q.attempts < 5
                        then now() + make_interval(mins => q.attempts) end,
    lease = null
    from jsonb_to_recordset(results) r(lease uuid, outcome text)
    where r.lease = q.lease and r.outcome in ('sent','retry','discard');
end
$$;

revoke all on function public.dayfold_claim(), public.dayfold_finish(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.dayfold_claim(), public.dayfold_finish(jsonb) to service_role;
