begin;

create schema if not exists pacer_sync;
create schema if not exists pacer_sync_private;
revoke all on schema pacer_sync from public, anon, authenticated;
grant usage on schema pacer_sync to authenticated;
revoke all on schema pacer_sync_private from public, anon, authenticated;

-- The administrator explicitly grants a Supabase Auth account access to one
-- existing Pacer workspace. An account cannot choose a numeric user ID.
create table if not exists pacer_sync_private.workspace_accounts (
  auth_user_id uuid primary key references auth.users (id) on delete cascade,
  pacer_user_id integer not null unique references public.users (id) on delete cascade,
  workspace_id uuid not null unique default gen_random_uuid()
);
alter table pacer_sync_private.workspace_accounts enable row level security;
revoke all on pacer_sync_private.workspace_accounts from public, anon, authenticated;

create or replace function pacer_sync_private.tables()
returns table (
  apply_order integer, api_name text, db_name text, ownership text,
  writable text[], defaults jsonb
)
language sql stable set search_path = '' as $$
  values
    (1, 'projects', 'projects', 't.user_id = $1',
      array['name','description','priority','status','type','start_date','end_date','total_estimated_hours','success_metrics','ai_plan_data'],
      '{"priority":"medium","status":"in_progress","type":"other"}'::jsonb),
    (2, 'phases', 'project_phases',
      't.project_id in (select p.id from public.projects p where p.user_id = $1)',
      array['project_id','title','description','deliverable','order','estimated_hours','status','is_expanded'],
      '{"order":1,"estimated_hours":0,"status":"outline","is_expanded":false}'::jsonb),
    (3, 'tasks', 'tasks',
      't.project_id in (select p.id from public.projects p where p.user_id = $1)',
      array['project_id','phase_id','title','description','status','estimated_hours','order','learning_resources'],
      '{"status":"pending"}'::jsonb),
    (4, 'subtasks', 'subtasks',
      't.task_id in (select task.id from public.tasks task join public.projects p on p.id = task.project_id where p.user_id = $1)',
      array['task_id','title','description','status','estimated_hours','order'],
      '{"status":"pending"}'::jsonb),
    (5, 'habits', 'habits', 't.user_id = $1',
      array['name','description','start_time','end_time','repeat_days'], '{}'::jsonb),
    (6, 'events', 'events', 't.user_id = $1',
      array['source_id','source_type','title','description','start_time','end_time','is_flexible','status','actual_start_time','actual_end_time'],
      '{"source_type":"custom","is_flexible":false,"status":"pending"}'::jsonb),
    (7, 'inspirations', 'inspiration_fragments', 't.user_id = $1',
      array['content','summary','tags'], '{"tags":[]}'::jsonb),
    (8, 'preferences', 'user_preferences_v2', 't.user_id = $1',
      array['daily_preferences','default_task_duration','auto_schedule_enabled','version'],
      '{"daily_preferences":[],"default_task_duration":1,"auto_schedule_enabled":true,"version":"2.0"}'::jsonb);
$$;

create or replace function pacer_sync_private.record_expression(api_name text)
returns text language sql immutable set search_path = '' as $$
  select case when api_name = 'tasks' then
    'to_jsonb(t) || jsonb_build_object(''launch_link'', (select jsonb_build_object(''url'', l.url, ''fallback_url'', l.fallback_url) from public.task_launch_links l where l.task_id = t.id))'
    else 'to_jsonb(t)' end;
$$;

create or replace function pacer_sync_private.record_version(value jsonb)
returns text language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(value::text, 'UTF8')), 'hex');
$$;

create or replace function pacer_sync_private.owns(api_name text, record_id integer, owner_id integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  spec record;
  found_id integer;
begin
  select * into strict spec from pacer_sync_private.tables() s where s.api_name = owns.api_name;
  execute format('select t.id from public.%I t where %s and t.id = $2 for share of t', spec.db_name, spec.ownership)
    into found_id using owner_id, record_id;
  return found_id is not null;
end;
$$;

create or replace function pacer_sync_private.check_link(link text, fallback boolean)
returns boolean language sql immutable set search_path = '' as $$
  select link is null or (
    length(link) <= 2048 and strpos(link, chr(92)) = 0 and link !~ '[[:space:][:cntrl:]]'
    and link ~* '^[a-z][a-z0-9+.-]*://'
    and lower(split_part(link, ':', 1)) not in (
      'about','blob','chrome','chrome-extension','content','data','devtools','file','ftp','intent','jar',
      'javascript','ms-appinstaller','resource','view-source','vbscript'
    )
    and substring(link from '://([^/?#]*)') !~ '@'
    and (not fallback or link ~* '^https?://')
    and (link !~* '^https?://' or link ~* '^https?://[^/?#]+')
  );
$$;

create or replace function pacer_sync_private.apply_change(owner_id integer, change jsonb)
returns boolean language plpgsql set search_path = '' as $$
declare
  spec record;
  record_id integer := (change->>'id')::integer;
  desired jsonb := nullif(change->'value', 'null'::jsonb);
  current_row jsonb;
  changes jsonb;
  candidate jsonb;
  typed jsonb;
  columns text;
  parent_project_id integer;
  parent_phase_id integer;
  source_type text;
  source_id integer;
  launch_url text;
  fallback_url text;
  changes_link boolean;
  identical boolean;
  selector text;
begin
  select * into strict spec from pacer_sync_private.tables() s where s.api_name = change->>'table';
  if record_id is null or record_id < 1 or not (change ? 'value') or
      (desired is not null and jsonb_typeof(desired) <> 'object') or
      (spec.api_name = 'preferences' and record_id <> 1) then
    raise invalid_parameter_value using message = 'Invalid workspace operation';
  end if;

  selector := spec.ownership || case when spec.api_name = 'preferences' then '' else ' and t.id = $2' end;
  execute format('select %s from public.%I t where %s for update of t',
    pacer_sync_private.record_expression(spec.api_name), spec.db_name, selector)
    into current_row using owner_id, record_id;
  if desired is null then
    if current_row is null then return true; end if;
    if pacer_sync_private.record_version(current_row) is distinct from change->>'version' then return false; end if;
    execute format('delete from public.%I t where %s', spec.db_name, selector) using owner_id, record_id;
    return true;
  end if;

  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into changes
    from jsonb_each(desired) where key = any(spec.writable);
  candidate := coalesce(current_row, spec.defaults) || changes;
  execute format('select to_jsonb(r) from jsonb_populate_record(null::public.%I, $1) r', spec.db_name)
    into typed using candidate;

  changes_link := spec.api_name = 'tasks' and desired ? 'launch_link';
  if changes_link then
    if jsonb_typeof(desired->'launch_link') not in ('object', 'null') then
      raise invalid_parameter_value using message = 'Invalid task launch link';
    end if;
    launch_url := nullif(btrim(desired #>> '{launch_link,url}'), '');
    fallback_url := nullif(btrim(desired #>> '{launch_link,fallback_url}'), '');
    if pacer_sync_private.check_link(launch_url, false) is not true or
        pacer_sync_private.check_link(fallback_url, true) is not true or
        (launch_url is null and fallback_url is not null) then
      raise invalid_parameter_value using message = 'Invalid task launch link';
    end if;
  end if;

  if current_row is not null then
    identical := not exists (
      select from jsonb_object_keys(changes) as fields(key)
      where current_row->fields.key is distinct from typed->fields.key
    ) and (not changes_link or current_row->'launch_link' =
      case when launch_url is null then 'null'::jsonb else jsonb_build_object('url', launch_url, 'fallback_url', fallback_url) end);
    if identical then return true; end if;
  end if;
  if pacer_sync_private.record_version(current_row) is distinct from change->>'version' then return false; end if;

  if spec.api_name in ('projects', 'phases', 'tasks', 'subtasks', 'events') and not coalesce((
    case spec.api_name
      when 'projects' then (typed->>'status' in ('pending','in_progress','completed','archived')
        and typed->>'priority' in ('low','medium','high','urgent') and typed->>'type' in ('learning','work','personal','research','other'))
      when 'phases' then typed->>'status' in ('outline','active','completed')
      when 'events' then (typed->>'status' in ('pending','in_progress','completed','canceled')
        and typed->>'source_type' in ('task','subtask','habit','meeting','custom'))
      else typed->>'status' in ('pending','in_progress','completed')
    end
  ), false) then raise invalid_parameter_value using message = 'Invalid workspace record status'; end if;

  if spec.api_name in ('phases', 'tasks') then
    parent_project_id := (typed->>'project_id')::integer;
    parent_phase_id := (typed->>'phase_id')::integer;
    if not pacer_sync_private.owns('projects', parent_project_id, owner_id) or
        (parent_phase_id is not null and not exists (
          select from public.project_phases p where p.id = parent_phase_id and p.project_id = parent_project_id for share of p
        )) then raise invalid_parameter_value using message = 'Invalid project or phase'; end if;
    -- Moving a phase with tasks would leave them associated with the wrong project.
    if spec.api_name = 'phases' and current_row is not null and (current_row->>'project_id')::integer <> parent_project_id and
        exists (select from public.tasks t where t.phase_id = record_id) then
      raise invalid_parameter_value using message = 'Phase has existing tasks';
    end if;
  elsif spec.api_name = 'subtasks' and not pacer_sync_private.owns('tasks', (typed->>'task_id')::integer, owner_id) then
    raise invalid_parameter_value using message = 'Invalid task';
  elsif spec.api_name = 'events' then
    source_id := (typed->>'source_id')::integer;
    source_type := typed->>'source_type';
    if source_id is not null and source_type in ('task','subtask','habit') and
        not pacer_sync_private.owns(source_type || 's', source_id, owner_id) then
      raise invalid_parameter_value using message = 'Invalid event source';
    end if;
  end if;

  if current_row is null then
    candidate := spec.defaults || changes;
    if spec.api_name <> 'preferences' then candidate := candidate || jsonb_build_object('id', record_id); end if;
    if spec.api_name not in ('phases','tasks','subtasks') then
      candidate := candidate || jsonb_build_object('user_id', owner_id);
    end if;
    if spec.api_name <> 'habits' then
      candidate := candidate || jsonb_build_object(
        'created_at', coalesce(nullif(desired->'created_at', 'null'::jsonb), to_jsonb(statement_timestamp())),
        'updated_at', statement_timestamp()
      );
    end if;
    select string_agg(format('%I', key), ', ' order by key) into columns from jsonb_object_keys(candidate) as fields(key);
    execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
      spec.db_name, columns, columns, spec.db_name) using candidate;
  else
    if spec.api_name <> 'habits' then changes := changes || jsonb_build_object('updated_at', statement_timestamp()); end if;
    select string_agg(format('%I', key), ', ' order by key) into columns from jsonb_object_keys(changes) as fields(key);
    if columns is not null then
      execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $3)) where %s',
        spec.db_name, columns, columns, spec.db_name, selector) using owner_id, record_id, changes;
    end if;
  end if;

  if changes_link then
    if launch_url is null then
      delete from public.task_launch_links where task_id = record_id;
    else
      insert into public.task_launch_links (task_id, url, fallback_url) values (record_id, launch_url, fallback_url)
      on conflict (task_id) do update set url = excluded.url, fallback_url = excluded.fallback_url;
    end if;
  end if;
  return true;
end;
$$;

create or replace function pacer_sync.sync_device_workspace(p_changes jsonb, p_workspace_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  account pacer_sync_private.workspace_accounts%rowtype;
  spec record;
  entry record;
  key text;
  accepted text[] := '{}';
  conflicts text[] := '{}';
  rows jsonb;
  records jsonb := '{}'::jsonb;
begin
  select * into account from pacer_sync_private.workspace_accounts where auth_user_id = auth.uid() for share;
  if account.pacer_user_id is null or (p_workspace_id is not null and p_workspace_id <> account.workspace_id) then
    raise insufficient_privilege using message = 'No matching workspace for this account';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' then
    raise invalid_parameter_value using message = 'Expected an array of workspace changes';
  end if;
  if jsonb_array_length(p_changes) > 250 then
    raise invalid_parameter_value using message = 'Too many workspace changes';
  end if;
  if p_workspace_id is null then
    if jsonb_array_length(p_changes) <> 0 then raise insufficient_privilege using message = 'Workspace binding required'; end if;
    return jsonb_build_object('workspace_id', account.workspace_id);
  end if;
  perform pg_advisory_xact_lock(21232001, account.pacer_user_id);

  for entry in
    select c.change, s.apply_order
    from jsonb_array_elements(p_changes) with ordinality as c(change, ord)
    left join pacer_sync_private.tables() s on s.api_name = c.change->>'table'
    order by (c.change->'value' = 'null'::jsonb),
      case when c.change->'value' = 'null'::jsonb then -s.apply_order else s.apply_order end, c.ord
  loop
    key := (entry.change->>'table') || '/' || (entry.change->>'id');
    if entry.apply_order is null or key is null then
      raise invalid_parameter_value using message = 'Unknown workspace record';
    end if;
    begin
      if pacer_sync_private.apply_change(account.pacer_user_id, entry.change) then
        accepted := array_append(accepted, key);
      else
        conflicts := array_append(conflicts, key);
      end if;
    exception when integrity_constraint_violation or data_exception then
      conflicts := array_append(conflicts, key);
    end;
  end loop;

  for spec in select * from pacer_sync_private.tables() loop
    execute format(
      'select coalesce(jsonb_agg(jsonb_build_object(''value'', %s, ''version'', pacer_sync_private.record_version(value)) order by id), ''[]''::jsonb)
       from (select t.id, %s as value from public.%I t where %s) as owned',
      case when spec.api_name = 'preferences' then 'value || ''{"id":1}''::jsonb' else 'value' end,
      pacer_sync_private.record_expression(spec.api_name), spec.db_name, spec.ownership
    ) into rows using account.pacer_user_id;
    records := records || jsonb_build_object(spec.api_name, rows);
  end loop;
  return jsonb_build_object('workspace_id', account.workspace_id, 'records', records, 'accepted', accepted, 'conflicts', conflicts);
end;
$$;

revoke all on all functions in schema pacer_sync_private from public, anon, authenticated;
revoke all on function pacer_sync.sync_device_workspace(jsonb, uuid) from public, anon, authenticated;
grant execute on function pacer_sync.sync_device_workspace(jsonb, uuid) to authenticated;

commit;
