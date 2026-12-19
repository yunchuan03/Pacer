begin;

-- Device deletes are already sorted child-first by sync_device_workspace.
-- A remaining child was either created elsewhere or rejected as a conflict.
-- Never let ON DELETE CASCADE / SET NULL silently bypass its version check.
create or replace function pacer_sync_private.guard_device_delete()
returns trigger language plpgsql set search_path = '' as $$
declare
  has_children boolean;
begin
  -- Desktop FastAPI uses its own explicit project deletion transaction.
  if auth.uid() is null then return old; end if;

  case tg_table_name
    when 'projects' then
      has_children := exists (select from public.tasks where project_id = old.id)
                   or exists (select from public.project_phases where project_id = old.id);
    when 'project_phases' then
      has_children := exists (select from public.tasks where phase_id = old.id);
    when 'tasks' then
      has_children := exists (select from public.subtasks where task_id = old.id);
  end case;
  if has_children then
    -- The per-record exception handler reports this as a recoverable conflict.
    raise foreign_key_violation using message = 'Workspace children changed on another device';
  end if;
  return old;
end;
$$;

revoke all on function pacer_sync_private.guard_device_delete() from public, anon, authenticated;
create or replace trigger pacer_guard_device_delete before delete on public.projects
  for each row execute function pacer_sync_private.guard_device_delete();
create or replace trigger pacer_guard_device_delete before delete on public.project_phases
  for each row execute function pacer_sync_private.guard_device_delete();
create or replace trigger pacer_guard_device_delete before delete on public.tasks
  for each row execute function pacer_sync_private.guard_device_delete();

commit;
