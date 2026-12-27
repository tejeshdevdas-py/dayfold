-- Only revision signals leave the private schema. No planner body is replicated.
create table public.dayfold_changes (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null
);
alter table public.dayfold_changes enable row level security;
revoke all on public.dayfold_changes from public,anon,authenticated,service_role;
grant select on public.dayfold_changes to authenticated;
create policy own_signals on public.dayfold_changes for select to authenticated
  using ((select auth.uid())=owner_id);
do $$
begin
  if exists (select from pg_publication where pubname='supabase_realtime' and not puballtables)
    and not exists (select from pg_publication_tables where pubname='supabase_realtime'
                    and schemaname='public' and tablename='dayfold_changes') then
    alter publication supabase_realtime add table public.dayfold_changes;
  end if;
end $$;

-- Keep five previous encrypted revisions, scoped to the same account. There is
-- no server-side archive of plaintext tasks. Older versions carry the same
-- visible reminder metadata as the live planner.
create table dayfold_private.versions (
  owner_id uuid not null references auth.users(id) on delete cascade,
  revision bigint not null,
  saved_at timestamptz not null default now(),
  planner jsonb not null,
  primary key(owner_id,revision)
);
alter table dayfold_private.versions enable row level security;
revoke all on dayfold_private.versions from public,anon,authenticated,service_role;

create function dayfold_private.publish_revision() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.planner->>'version'='4' then
    if new.planner->>'version' is distinct from '4' or
       new.planner->>'salt' is distinct from old.planner->>'salt' then
      raise exception 'Unlock your encrypted planner in Dayfold 4' using errcode='22023';
    end if;
    insert into dayfold_private.versions(owner_id,revision,planner)
      values(old.owner_id,old.revision,old.planner);
    delete from dayfold_private.versions
      where owner_id=old.owner_id and revision<=new.revision-6;
  end if;
  insert into public.dayfold_changes(owner_id,revision) values(new.owner_id,new.revision)
    on conflict(owner_id) do update set revision=excluded.revision;
  return new;
end $$;
revoke all on function dayfold_private.publish_revision() from public,anon,authenticated,service_role;
create trigger dayfold_changed after update of revision on dayfold_private.planners
  for each row when (new.revision<>old.revision) execute function dayfold_private.publish_revision();

create function public.dayfold_seal(expected_revision bigint, envelope jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  account_id uuid := dayfold_private.account();
  current_revision bigint := dayfold_private.lock_account(account_id);
begin
  if current_revision is distinct from expected_revision then
    return jsonb_build_object('ok',false,'revision',current_revision);
  end if;
  if envelope is null or octet_length(envelope::text)>8388608 or
    envelope->'version' is distinct from '4'::jsonb or
    coalesce(envelope->>'salt','') !~ '^[A-Za-z0-9_-]{22}$' or
    coalesce(envelope->>'iv','') !~ '^[A-Za-z0-9_-]{16}$' or
    coalesce(envelope->>'body','') !~ '^[A-Za-z0-9_-]{24,}$' or
    jsonb_typeof(envelope->'tasks') is distinct from 'array' or
    envelope-array['version','iv','salt','body','tasks']<>'{}'::jsonb then
    raise exception 'Invalid encrypted snapshot' using errcode='22023';
  end if;
  perform dayfold_private.validate_plan(jsonb_build_object('version',1,'projects','[]'::jsonb,'tasks',envelope->'tasks'));
  if exists(select from jsonb_array_elements(envelope->'tasks') t
            where t->>'title' is distinct from 'Dayfold reminder' or t->>'reminder' is null or
                  t-array['id','title','when','time','timeZone','reminder']<>'{}'::jsonb) then
    raise exception 'Invalid notification metadata' using errcode='22023';
  end if;
  update dayfold_private.planners set revision=current_revision+1,planner=envelope where owner_id=account_id;
  perform dayfold_private.refresh_queue(account_id);
  return jsonb_build_object('ok',true,'revision',current_revision+1);
end $$;

create function public.dayfold_versions(wanted bigint default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare account_id uuid := dayfold_private.signed_in_user();
begin
  if wanted is not null then
    return (select planner from dayfold_private.versions where owner_id=account_id and revision=wanted);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('revision',revision,'savedAt',saved_at)
     order by revision desc),'[]'::jsonb) from dayfold_private.versions where owner_id=account_id);
end $$;
revoke all on function public.dayfold_seal(bigint,jsonb),public.dayfold_versions(bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.dayfold_seal(bigint,jsonb),public.dayfold_versions(bigint) to authenticated;

create function public.dayfold_archive() returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('format','dayfold-encrypted','owner',owner_id,'revision',revision,'planner',planner)
  from dayfold_private.planners where owner_id=dayfold_private.signed_in_user() and planner->>'version'='4';
$$;
revoke all on function public.dayfold_archive() from public,anon,authenticated,service_role;
grant execute on function public.dayfold_archive() to authenticated;
