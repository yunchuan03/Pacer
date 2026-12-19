begin;

alter table public.tasks
  add column if not exists remaining_minutes integer,
  add column if not exists defer_until timestamp;
alter table public.subtasks
  add column if not exists remaining_minutes integer,
  add column if not exists defer_until timestamp;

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
      array['project_id','phase_id','title','description','status','estimated_hours','remaining_minutes','defer_until','order','learning_resources'],
      '{"status":"pending"}'::jsonb),
    (4, 'subtasks', 'subtasks',
      't.task_id in (select task.id from public.tasks task join public.projects p on p.id = task.project_id where p.user_id = $1)',
      array['task_id','title','description','status','estimated_hours','remaining_minutes','defer_until','order'],
      '{"status":"pending"}'::jsonb),
    (5, 'habits', 'habits', 't.user_id = $1',
      array['name','description','start_time','end_time','repeat_days'], '{}'::jsonb),
    (6, 'events', 'events', 't.user_id = $1',
      array['source_id','source_type','title','description','start_time','end_time','is_flexible','status','actual_start_time','actual_end_time','work_log'],
      '{"source_type":"custom","is_flexible":false,"status":"pending"}'::jsonb),
    (7, 'inspirations', 'inspiration_fragments', 't.user_id = $1',
      array['content','summary','tags'], '{"tags":[]}'::jsonb),
    (8, 'preferences', 'user_preferences_v2', 't.user_id = $1',
      array['daily_preferences','default_task_duration','auto_schedule_enabled','version'],
      '{"daily_preferences":[],"default_task_duration":1,"auto_schedule_enabled":true,"version":"2.0"}'::jsonb);
$$;

-- Adding nullable fields alone must not invalidate pending edits from older clients.
-- Keep the full response shape so devices can distinguish a reset from an omitted field.
create or replace function pacer_sync_private.record_version(value jsonb)
returns text language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(
    (case when value->'remaining_minutes' = 'null'::jsonb and value->'defer_until' = 'null'::jsonb
      then value - 'remaining_minutes' - 'defer_until'
      else value end)::text, 'UTF8')), 'hex');
$$;

commit;
