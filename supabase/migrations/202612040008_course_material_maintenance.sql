begin;

-- A reserved path cannot be attached or reused while Storage deletion is in flight.
create table private.course_material_purges (
  path text primary key,
  claimed_at timestamptz not null
);
alter table private.course_material_purges enable row level security;
revoke all on private.course_material_purges from public,anon,authenticated;
create index removed_course_materials_by_path on private.removed_course_materials(path,restore_until);

create function private.lock_course_material(p_path text) returns void
language sql set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended('course-materials/'||p_path,0));
$$;

create function private.guard_course_materials() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  paths jsonb;
  item_path text;
begin
  if tg_table_name='course_workspaces' then
    paths := new.draft;
  else
    paths := jsonb_build_object('lessons',new.lessons);
  end if;
  -- Acquire locks in the same order as the cleanup worker.
  for item_path in select m.path from private.course_draft_materials(paths) m order by m.path loop
    perform private.lock_course_material(item_path);
    if exists(select 1 from private.course_material_purges p where p.path=item_path) then
      raise exception using errcode='BM001', message='The material storage window has ended';
    end if;
  end loop;
  return new;
end;
$$;
create trigger guard_course_workspace_materials
before insert or update of draft on private.course_workspaces
for each row execute function private.guard_course_materials();
create trigger guard_course_revision_materials
before insert or update of lessons on private.course_revisions
for each row execute function private.guard_course_materials();

create or replace function private.can_upload_material(object_name text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(private.active_student() and exists(select 1 from public.profiles p
    where p.id=auth.uid() and p.is_teacher)
    and object_name ~ ('^'||auth.uid()::text||'/[0-9a-f-]{36}\.(pdf|docx|pptx|xlsx|txt|png|jpeg|jpg|webp|zip)$'),false) then
    return false;
  end if;
  perform private.lock_course_material(object_name);
  return not exists(select 1 from private.course_material_purges p where p.path=object_name);
end;
$$;

create function private.course_material_can_expire(p_path text,p_created_at timestamptz,p_now timestamptz)
returns boolean language sql stable set search_path='' as $$
  select coalesce(
      (select max(r.restore_until)<=p_now from private.removed_course_materials r where r.path=p_path),
      p_created_at<=p_now-interval '24 hours'
    )
    and not exists (
      select 1 from private.course_workspaces w, lateral private.course_draft_materials(w.draft) m
      where m.path=p_path
    )
    and not exists (
      select 1 from private.course_revisions r, lateral private.course_draft_materials(jsonb_build_object('lessons',r.lessons)) m
      where m.path=p_path
    );
$$;

create function private.claim_course_material_purges() returns text[]
language plpgsql set search_path='' as $$
declare
  cutoff timestamptz := clock_timestamp();
  item record;
  paths text[] := '{}';
begin
  for item in
    select s.name,s.created_at from storage.objects s
    left join private.course_material_purges p on p.path=s.name
    where s.bucket_id='course-materials' and s.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|pptx|xlsx|txt|png|jpeg|jpg|webp|zip)$'
      and (p.claimed_at is null or p.claimed_at<=cutoff-interval '15 minutes')
      and private.course_material_can_expire(s.name,s.created_at,cutoff)
    order by s.name limit 50
  loop
    perform private.lock_course_material(item.name);
    -- Read again after the lock in case an editor just saved this attachment.
    if private.course_material_can_expire(item.name,item.created_at,cutoff) then
      insert into private.course_material_purges(path,claimed_at) values(item.name,cutoff)
      on conflict (path) do update set claimed_at=excluded.claimed_at
      where private.course_material_purges.claimed_at<=cutoff-interval '15 minutes';
      if found then paths := array_append(paths,item.name); end if;
    end if;
  end loop;
  return paths;
end;
$$;

create function public.claim_course_material_purges(p_cleanup_token text) returns text[]
language plpgsql security definer set search_path='' as $$
begin
  if to_regclass('vault.decrypted_secrets') is null or p_cleanup_token is null or p_cleanup_token !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  if not exists (
    select 1 from vault.decrypted_secrets s where s.name='bmbcourses_material_cleanup_token'
    and sha256(convert_to(s.decrypted_secret,'UTF8'))=sha256(convert_to(p_cleanup_token,'UTF8'))
  ) then
    return null;
  end if;
  return private.claim_course_material_purges();
end;
$$;
revoke all on function private.lock_course_material(text),private.guard_course_materials(),
  private.course_material_can_expire(text,timestamptz,timestamptz),private.claim_course_material_purges(),
  public.claim_course_material_purges(text) from public,anon,authenticated;
grant execute on function public.claim_course_material_purges(text) to service_role;

create function private.request_course_material_cleanup(p_project_url text) returns bigint
language plpgsql set search_path='' as $$
declare
  cleanup_token text;
begin
  if p_project_url is null or p_project_url !~ '^https://[a-z0-9]{20}\.supabase\.co$' then
    raise exception 'Expected the hosted Supabase project URL';
  end if;
  select decrypted_secret into strict cleanup_token
  from vault.decrypted_secrets where name='bmbcourses_material_cleanup_token';
  return net.http_post(
    url := p_project_url||'/functions/v1/course-material-cleanup',
    headers := jsonb_build_object('X-Cleanup-Token',cleanup_token),
    timeout_milliseconds := 20000
  );
end;
$$;
revoke all on function private.request_course_material_cleanup(text) from public,anon,authenticated,service_role;

commit;
