-- Shared lists are deliberately separate from personal planner snapshots.
create table dayfold_private.shared_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 100),
  tasks jsonb not null default '[]',
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);
create index shared_projects_owner on dayfold_private.shared_projects(owner_id);
create table dayfold_private.shared_members (
  project_id uuid references dayfold_private.shared_projects on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  accepted boolean not null default false,
  primary key (project_id, user_id)
);
create index shared_members_account on dayfold_private.shared_members(user_id);
alter table dayfold_private.shared_projects enable row level security;
alter table dayfold_private.shared_members enable row level security;
revoke all on dayfold_private.shared_projects, dayfold_private.shared_members
  from public, anon, authenticated, service_role;

-- Only board fields are accepted. Never store personal notes, files or tokens.
create function dayfold_private.check_shared(body jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  t jsonb;
begin
  if jsonb_typeof(body) is distinct from 'object' or octet_length(body::text) > 400000
    or body - 'title' - 'tasks' <> '{}'::jsonb
    or jsonb_typeof(body->'title') is distinct from 'string'
    or length(btrim(body->>'title')) not between 1 and 100
    or jsonb_typeof(body->'tasks') is distinct from 'array'
    or jsonb_array_length(body->'tasks') > 500 then
    raise exception 'Invalid project' using errcode = '22023';
  end if;
  for t in select value from jsonb_array_elements(body->'tasks') loop
    if jsonb_typeof(t) is distinct from 'object' or t - 'id' - 'title' - 'done' - 'when' <> '{}'::jsonb
      or jsonb_typeof(t->'id') is distinct from 'string' or t->>'id' !~ '^[a-zA-Z0-9_-]{1,128}$'
      or jsonb_typeof(t->'title') is distinct from 'string' or length(btrim(t->>'title')) not between 1 and 500
      or jsonb_typeof(t->'done') is distinct from 'boolean'
      or jsonb_typeof(t->'when') is distinct from 'string'
      or (t->>'when' <> '' and (t->>'when' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or to_char((t->>'when')::date,'YYYY-MM-DD') <> t->>'when')) then
      raise exception 'Invalid task' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct value->>'id') from jsonb_array_elements(body->'tasks'))
      <> jsonb_array_length(body->'tasks') then
    raise exception 'Duplicate task' using errcode = '22023';
  end if;
end
$$;
revoke all on function dayfold_private.check_shared(jsonb) from public, anon, authenticated, service_role;

create function public.dayfold_shared(operation text, project_id uuid default null,
    expected_revision bigint default null, payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := dayfold_private.signed_in_user();
  project dayfold_private.shared_projects%rowtype;
  own boolean;
  active boolean;
  recipient uuid;
begin
  if operation = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'title', p.title, 'revision', p.revision, 'owner', p.owner_id,
      'role', case when p.owner_id = actor then 'owner' when m.accepted then 'editor' else 'pending' end
    ) order by p.updated_at desc, p.id)
    from dayfold_private.shared_projects p left join dayfold_private.shared_members m
      on m.project_id = p.id and m.user_id = actor
    where p.owner_id = actor or m.user_id = actor), '[]'::jsonb);
  end if;
  if operation = 'create' then
    perform dayfold_private.check_shared(payload);
    perform pg_advisory_xact_lock(hashtextextended(actor::text, 4));
    if (select count(*) from dayfold_private.shared_projects where owner_id = actor) >= 100 then
      raise exception 'Project limit reached' using errcode = '22023';
    end if;
    insert into dayfold_private.shared_projects(owner_id,title,tasks)
      values(actor,btrim(payload->>'title'),payload->'tasks') returning * into project;
    return jsonb_build_object('ok',true,'id',project.id,'revision',project.revision);
  end if;
  -- Acquire the project lock before testing membership. Removal, acceptance
  -- and edits share one revision, preventing writes after an access change.
  select p.* into project from dayfold_private.shared_projects p
    where p.id = $2 and (p.owner_id = actor or exists (
      select from dayfold_private.shared_members m where m.project_id = p.id and m.user_id = actor))
    for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  own := project.owner_id = actor;
  select m.accepted into active from dayfold_private.shared_members m
    where m.project_id = project.id and m.user_id = actor;
  if not own and (active is null or (not active and operation not in ('accept','leave'))) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if operation = 'read' then
    return jsonb_build_object('id',project.id,'title',project.title,'revision',project.revision,
      'owner',project.owner_id,'tasks',project.tasks,'role',case when own then 'owner' else 'editor' end,
      'members',case when own then coalesce((select jsonb_agg(jsonb_build_object(
          'id',m.user_id,'accepted',m.accepted) order by m.user_id)
        from dayfold_private.shared_members m where m.project_id = project.id),'[]'::jsonb)
        else '[]'::jsonb end);
  end if;
  if operation is null or not (
      (own and operation in ('invite','remove','delete','save'))
      or (not own and (operation = 'leave' or (active and operation = 'save')
        or (not active and operation = 'accept')))) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if expected_revision is distinct from project.revision then
    return jsonb_build_object('ok',false,'revision',project.revision);
  end if;
  if operation = 'save' then
    perform dayfold_private.check_shared(payload);
    project.title := btrim(payload->>'title');
    project.tasks := payload->'tasks';
  elsif operation = 'delete' then
    delete from dayfold_private.shared_projects p where p.id = project.id;
    return jsonb_build_object('ok',true);
  elsif operation = 'accept' then
    update dayfold_private.shared_members m set accepted = true
      where m.project_id = project.id and m.user_id = actor;
  elsif operation = 'leave' then
    delete from dayfold_private.shared_members m where m.project_id = project.id and m.user_id = actor;
  elsif operation in ('invite','remove') then
    recipient := (payload->>'user')::uuid;
    if operation = 'invite' then
      if recipient is null or recipient = actor or
        (select count(*) from dayfold_private.shared_members m where m.project_id = project.id) >= 32 then
        raise exception 'Invalid member or member limit' using errcode = '22023';
      end if;
      insert into dayfold_private.shared_members(project_id,user_id) values(project.id,recipient);
    else
      delete from dayfold_private.shared_members m where m.project_id = project.id and m.user_id = recipient;
      if not found then raise exception 'Unknown member' using errcode = '22023'; end if;
    end if;
  end if;
  update dayfold_private.shared_projects p set title = project.title, tasks = project.tasks,
    revision = p.revision + 1, updated_at = clock_timestamp() where p.id = project.id;
  return jsonb_build_object('ok',true,'id',project.id,'revision',project.revision + 1);
end
$$;
revoke all on function public.dayfold_shared(text,uuid,bigint,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dayfold_shared(text,uuid,bigint,jsonb) to authenticated;
