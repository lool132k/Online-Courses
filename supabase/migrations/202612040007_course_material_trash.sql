begin;

create table private.removed_course_materials (
  course_id text not null references private.course_workspaces(course_id) on delete cascade,
  path text not null,
  material jsonb not null,
  restore_until timestamptz not null,
  primary key (course_id,path)
);

alter table private.removed_course_materials enable row level security;
revoke all on private.removed_course_materials from public,anon,authenticated;

create function private.course_draft_materials(draft jsonb)
returns table (path text, material jsonb)
language sql immutable set search_path='' as $$
  select distinct on (m.item->>'path') m.item->>'path',m.item
  from jsonb_array_elements(draft->'lessons') with ordinality l(lesson,position)
  cross join lateral jsonb_array_elements(l.lesson->'materials') with ordinality m(item,position)
  order by m.item->>'path',l.position,m.position;
$$;
revoke all on function private.course_draft_materials(jsonb) from public,anon,authenticated;

create function private.track_removed_course_materials() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  saved_at timestamptz := clock_timestamp();
  attached_paths text[];
begin
  select coalesce(array_agg(path),'{}') into attached_paths
  from private.course_draft_materials(new.draft);

  if exists (
    select 1 from private.removed_course_materials r where r.course_id=new.course_id
      and r.path=any(attached_paths) and r.restore_until<=saved_at
  ) then
    raise exception using errcode='BM001', message='The material restoration window has ended';
  end if;

  delete from private.removed_course_materials r where r.course_id=new.course_id and r.path=any(attached_paths);
  insert into private.removed_course_materials(course_id,path,material,restore_until)
  select new.course_id,m.path,m.material,saved_at + interval '30 days'
  from private.course_draft_materials(old.draft) m where not (m.path=any(attached_paths));
  return new;
end;
$$;
revoke all on function private.track_removed_course_materials() from public,anon,authenticated;

create trigger track_removed_course_materials
after update of draft on private.course_workspaces for each row
when (old.draft is distinct from new.draft)
execute function private.track_removed_course_materials();

alter function public.course_studio(text,text,jsonb) rename to course_studio_with_roles;
alter function public.course_studio_with_roles(text,text,jsonb) set schema private;
revoke all on function private.course_studio_with_roles(text,text,jsonb) from public,anon,authenticated;

create function public.course_studio(p_action text,p_course text default null,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  outcome jsonb;
  removed jsonb;
begin
  outcome := private.course_studio_with_roles(p_action,p_course,p_data);
  if p_action='get' and outcome->>'owned'='true' and outcome->>'status' in ('draft','unpublished') then
    select coalesce(jsonb_agg(
      jsonb_build_object('material',r.material,'restoreUntil',r.restore_until)
      order by r.restore_until desc,r.path
    ),'[]') into removed
    from private.removed_course_materials r
    join storage.objects s on s.bucket_id='course-materials' and s.name=r.path
    where r.course_id=p_course and r.restore_until>clock_timestamp();
    return outcome || jsonb_build_object('removedMaterials',removed);
  end if;
  return outcome;
exception when sqlstate 'BM001' then
  return jsonb_build_object('error','material_restore_expired');
end;
$$;
revoke all on function public.course_studio(text,text,jsonb) from public,anon;
grant execute on function public.course_studio(text,text,jsonb) to authenticated;

commit;
