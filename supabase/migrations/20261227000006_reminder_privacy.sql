-- A worker may already hold a copy of the old title when a task is renamed
-- or encrypted. Revoke that lease before the worker's eligibility check.
-- Leave completed deliveries, retry backoff and rescheduling untouched.
create function dayfold_private.invalidate_reminder_title() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.lease := null;
  new.available_at := new.due_at;
  -- Refund only the invalidated claim, even on the fifth and final attempt.
  new.attempts := greatest(old.attempts - 1, 0);
  return new;
end
$$;
revoke all on function dayfold_private.invalidate_reminder_title()
  from public, anon, authenticated, service_role;

create trigger dayfold_reminder_title_changed
  before update of title on dayfold_private.deliveries
  for each row when (old.lease is not null and old.due_at = new.due_at
    and old.title is distinct from new.title)
  execute function dayfold_private.invalidate_reminder_title();
