begin;

alter table public.profiles add column sessions_valid_after timestamptz not null default '-infinity';
alter table public.courses add column deleted_at timestamptz, add column status_before_block text;
create index course_workspaces_by_owner on private.course_workspaces(owner_id,course_id);
create index teacher_requests_by_status on public.teacher_requests(status,created_at desc,id);

create table private.course_choices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('category','level')),
  name text not null check (char_length(name) between 2 and 80 and name=trim(name)),
  active boolean not null default true
);
alter table private.course_choices enable row level security;
revoke all on private.course_choices from public,anon,authenticated;
create unique index course_choices_unique_name on private.course_choices(kind,lower(name));

insert into private.course_choices(kind,name)
select 'level',level from (values ('Начальный'),('Средний'),('Продвинутый')) v(level);
insert into private.course_choices(kind,name)
select distinct on (lower(category)) 'category',category
from (
  select trim(category) category from public.courses
  union
  select trim(draft->>'category') from private.course_workspaces
) categories where char_length(category) between 2 and 80 order by lower(category),category;

create or replace function private.active_student() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles p join auth.users u on u.id=p.id
    join auth.sessions s on s.user_id=p.id
    where p.id=(select auth.uid()) and not p.blocked and u.email_confirmed_at is not null
      and s.id::text=(select auth.jwt()->>'session_id')
      and s.created_at>greatest(p.sessions_valid_after,now()-interval '7 days')
      and (s.not_after is null or s.not_after>now())
  );
$$;

create table private.admin_audit (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid,
  object_type text not null,
  object_id text not null,
  action text not null,
  before_state jsonb,
  after_state jsonb,
  reason text
);
alter table private.admin_audit enable row level security;
revoke all on private.admin_audit from public,anon,authenticated;
create index admin_audit_by_date on private.admin_audit(occurred_at desc,id desc);
create index admin_audit_by_action on private.admin_audit(action,occurred_at desc,id desc);

-- Each event declares its allowed fields. Never serialize full rows, auth tokens or quiz answers.
create function private.write_course_audit() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  subject text;
  subject_id text;
  event text;
  before_value jsonb;
  after_value jsonb;
begin
  case tg_table_name
  when 'profiles' then
    subject := 'user';
    subject_id := new.id::text;
    before_value := jsonb_build_object('teacher',old.is_teacher,'admin',old.is_admin,'blocked',old.blocked);
    after_value := jsonb_build_object('teacher',new.is_teacher,'admin',new.is_admin,'blocked',new.blocked);
    event := case when old.blocked<>new.blocked then
      case when new.blocked then 'block_user' else 'unblock_user' end else 'change_roles' end;
  when 'teacher_requests' then
    subject := 'request';
    subject_id := new.id::text;
    if tg_op='UPDATE' then before_value := jsonb_build_object('status',old.status); end if;
    after_value := jsonb_build_object('status',new.status,'userId',new.user_id);
    event := case new.status when 'approved' then 'approve_teacher' when 'rejected' then 'reject_teacher' else 'request_teacher' end;
  when 'courses' then
    subject := 'course';
    subject_id := new.id;
    if tg_op='UPDATE' then before_value := jsonb_build_object('status',old.status); end if;
    after_value := jsonb_build_object('status',new.status);
    event := 'course_' || new.status;
  when 'course_enrollments' then
    subject := 'enrollment';
    subject_id := new.course_id || '/' || new.user_id::text;
    if tg_op='UPDATE' then before_value := jsonb_build_object('active',old.active,'completed',old.completed); end if;
    after_value := jsonb_build_object('active',new.active,'completed',new.completed);
    event := case when tg_op='INSERT' then 'enroll'
      when old.active<>new.active then case when new.active then 'enroll' else 'leave' end
      else 'complete_lesson' end;
  when 'quiz_attempts' then
    subject := 'attempt';
    subject_id := new.id::text;
    if tg_op='UPDATE' then before_value := jsonb_build_object('status',old.status); end if;
    after_value := jsonb_build_object('status',new.status,'score',new.score,'courseId',new.course_id,'lesson',new.lesson);
    event := 'attempt_' || new.status;
  when 'course_choices' then
    subject := 'choice';
    subject_id := new.id::text;
    if tg_op='UPDATE' then before_value := jsonb_build_object('active',old.active); end if;
    after_value := jsonb_build_object('active',new.active,'kind',new.kind,'name',new.name);
    event := case when tg_op='INSERT' then 'create_choice'
      when new.active then 'enable_choice' else 'disable_choice' end;
  end case;
  insert into private.admin_audit(actor_id,object_type,object_id,action,before_state,after_state,reason)
  values(auth.uid(),subject,subject_id,event,before_value,after_value,
    nullif(current_setting('bmbcourses.audit_reason',true),''));
  return new;
end;
$$;
create trigger audit_profile_roles after update of is_teacher,is_admin,blocked on public.profiles
for each row when ((old.is_teacher,old.is_admin,old.blocked) is distinct from (new.is_teacher,new.is_admin,new.blocked))
execute function private.write_course_audit();
create trigger audit_teacher_request_insert after insert on public.teacher_requests
for each row execute function private.write_course_audit();
create trigger audit_teacher_request_status after update of status on public.teacher_requests
for each row when (old.status<>new.status) execute function private.write_course_audit();
create trigger audit_course_insert after insert on public.courses
for each row execute function private.write_course_audit();
create trigger audit_course_status after update of status on public.courses
for each row when (old.status<>new.status) execute function private.write_course_audit();
create trigger audit_enrollment_insert after insert on private.course_enrollments
for each row execute function private.write_course_audit();
create trigger audit_enrollment_progress after update of active,completed on private.course_enrollments
for each row when ((old.active,old.completed) is distinct from (new.active,new.completed))
execute function private.write_course_audit();
create trigger audit_attempt_insert after insert on private.quiz_attempts
for each row execute function private.write_course_audit();
create trigger audit_attempt_status after update of status on private.quiz_attempts
for each row when (old.status<>new.status) execute function private.write_course_audit();
create trigger audit_choice_insert after insert on private.course_choices
for each row execute function private.write_course_audit();
create trigger audit_choice_status after update of active on private.course_choices
for each row when (old.active<>new.active) execute function private.write_course_audit();
revoke all on function private.write_course_audit() from public,anon,authenticated;

-- Keep the existing studio implementation and move its entry point behind shared moderation checks.
alter function public.course_studio(text,text,jsonb) set schema private;
revoke all on function private.course_studio(text,text,jsonb) from public,anon,authenticated;

create function private.admin_console_list(p_action text,p_data jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  q text := lower(trim(coalesce(p_data->>'q','')));
  filter text := coalesce(p_data->>'filter','');
  event_filter text := coalesce(p_data->>'event','');
  page_text text := coalesce(p_data->>'page','1');
  page_number integer;
  from_day date;
  matches bigint;
  items jsonb;
begin
  if p_action='overview' then
    return jsonb_build_object(
      'requests',(select count(*) from public.teacher_requests where status='pending'),
      'reviews',(select count(*) from public.courses where status='review'),
      'published',(select count(*) from public.courses where status='published'),
      'teachers',(select count(*) from public.profiles where is_teacher and not blocked));
  end if;
  if char_length(q)>120 or char_length(filter)>80 or char_length(event_filter)>80 or page_text !~ '^[1-9][0-9]{0,5}$' then
    return jsonb_build_object('error','invalid');
  end if;
  page_number := page_text::integer;
  if p_action='requests' then
    with filtered as (
      select r.id,r.status,r.reason,r.created_at as "createdAt",p.name,u.email,p.blocked,
        (u.email_confirmed_at is not null) as confirmed
      from public.teacher_requests r join public.profiles p on p.id=r.user_id join auth.users u on u.id=p.id
      where (filter='' or r.status=filter) and strpos(lower(concat_ws(' ',p.name,u.email)),q)>0
    ), paged as (
      select * from filtered order by "createdAt" desc,id offset (page_number-1)*20 limit 20
    )
    select (select count(*) from filtered),jsonb_agg(to_jsonb(paged) order by "createdAt" desc,id) into matches,items from paged;
  elsif p_action='users' then
    with filtered as (
      select p.id,p.name,u.email,p.is_teacher as teacher,p.is_admin as admin,p.blocked,
        (u.email_confirmed_at is not null) as confirmed,p.id=auth.uid() as self
      from public.profiles p join auth.users u on u.id=p.id
      where strpos(lower(concat_ws(' ',p.name,u.email)),q)>0 and case filter
        when 'teacher' then p.is_teacher
        when 'eligible_teacher' then p.is_teacher and not p.blocked and u.email_confirmed_at is not null
        when 'admin' then p.is_admin
        when 'student' then not p.is_teacher and not p.is_admin when 'blocked' then p.blocked else filter='' end
    ), paged as (
      select * from filtered order by lower(name),id offset (page_number-1)*20 limit 20
    )
    select (select count(*) from filtered),jsonb_agg(to_jsonb(paged) order by lower(name),id) into matches,items from paged;
  elsif p_action='courses' then
    with filtered as (
      select c.id,coalesce(w.draft->>'title',c.title) as title,c.status,coalesce(p.name,c.author) as author,
        c.category,c.level,c.deleted_at as "deletedAt",(w.draft is not null) as "hasDraft",
        (w.owner_id is null and w.draft is null and w.published_revision_id is not null
          and c.status in ('published','unpublished','archived')) as "canAssignAuthor",
        w.review_reason as reason
      from public.courses c left join private.course_workspaces w on w.course_id=c.id
      left join public.profiles p on p.id=w.owner_id
      where (filter='' or c.status=filter) and
        strpos(lower(concat_ws(' ',coalesce(w.draft->>'title',c.title),coalesce(p.name,c.author),c.category)),q)>0
    ), paged as (
      select * from filtered order by (status='review') desc,lower(title),id offset (page_number-1)*20 limit 20
    )
    select (select count(*) from filtered),jsonb_agg(to_jsonb(paged) order by (status='review') desc,lower(title),id) into matches,items from paged;
  elsif p_action='choices' then
    with filtered as (
      select id,kind,name,active from private.course_choices
      where (filter='' or kind=filter) and strpos(lower(name),q)>0
    ), paged as (
      select * from filtered order by kind,not active,lower(name),id offset (page_number-1)*20 limit 20
    )
    select (select count(*) from filtered),jsonb_agg(to_jsonb(paged) order by kind,not active,lower(name),id) into matches,items from paged;
  elsif p_action='audit' then
    if coalesce(p_data->>'since','')<>'' then
      if p_data->>'since' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return jsonb_build_object('error','invalid'); end if;
      begin from_day := (p_data->>'since')::date;
      exception when datetime_field_overflow or invalid_datetime_format then return jsonb_build_object('error','invalid');
      end;
    end if;
    with filtered as (
      select e.id,e.occurred_at as "occurredAt",e.actor_id as "actorId",p.name as actor,
        e.object_type as "objectType",e.object_id as "objectId",e.action,e.before_state as before,e.after_state as after,e.reason
      from private.admin_audit e left join public.profiles p on p.id=e.actor_id
      where e.occurred_at>=now()-interval '180 days' and (filter='' or e.object_type=filter)
        and (event_filter='' or e.action=event_filter)
        and (from_day is null or e.occurred_at>=from_day::timestamp at time zone 'Europe/Minsk')
        and strpos(lower(concat_ws(' ',e.action,e.object_id,p.name)),q)>0
    ), paged as (
      select * from filtered order by "occurredAt" desc,id desc offset (page_number-1)*20 limit 20
    )
    select (select count(*) from filtered),jsonb_agg(to_jsonb(paged) order by "occurredAt" desc,id desc) into matches,items from paged;
  end if;
  return jsonb_build_object('items',coalesce(items,'[]'::jsonb),'total',matches,'page',page_number,'pages',greatest(1,ceil(matches/20.0)));
end;
$$;
revoke all on function private.admin_console_list(text,jsonb) from public,anon,authenticated;

create function public.admin_console(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles%rowtype;
  target public.profiles%rowtype;
  req public.teacher_requests%rowtype;
  course public.courses%rowtype;
  workspace private.course_workspaces%rowtype;
  study_copy jsonb;
  requested_id text := coalesce(p_data->>'id','');
  teacher_id text := coalesce(p_data->>'teacherId','');
  decision_reason text := nullif(trim(p_data->>'reason'),'');
  new_status text;
  request_action boolean := p_action in ('approve_teacher','reject_teacher');
  user_action boolean := p_action in ('grant_teacher','revoke_teacher','grant_admin','revoke_admin','block_user','unblock_user');
  choice_name text := trim(coalesce(p_data->>'name',''));
  choice_kind text := coalesce(p_data->>'kind','');
  choice_id uuid;
begin
  if not private.active_student() then return jsonb_build_object('error','unauthorized'); end if;
  select * into actor from public.profiles where id=auth.uid();
  if not actor.is_admin then return jsonb_build_object('error','forbidden'); end if;
  if p_action in ('overview','requests','users','courses','choices','audit') then return private.admin_console_list(p_action,p_data); end if;

  if p_action in ('create_choice','enable_choice','disable_choice') then
    select * into actor from public.profiles where id=auth.uid() for share;
    if not private.active_student() or not coalesce(actor.is_admin,false) then return jsonb_build_object('error','forbidden'); end if;
    if p_action='create_choice' then
      if choice_kind not in ('category','level') or char_length(choice_name) not between 2 and 80
        or choice_name ~ '[[:cntrl:]]' then return jsonb_build_object('error','invalid'); end if;
      insert into private.course_choices(kind,name) values(choice_kind,choice_name)
        on conflict (kind,lower(name)) do nothing returning id into choice_id;
      if not found then return jsonb_build_object('error','duplicate_choice'); end if;
    else
      if requested_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return jsonb_build_object('error','invalid'); end if;
      update private.course_choices set active=(p_action='enable_choice') where id=requested_id::uuid;
      if not found then return jsonb_build_object('error','admin_missing'); end if;
    end if;
    return jsonb_build_object('ok',true);
  end if;

  if requested_id='' or char_length(decision_reason)>1000
    or (decision_reason is null and p_action not in ('approve_teacher','restore_course')) then
    return jsonb_build_object('error','invalid');
  end if;
  if request_action or user_action then
    if requested_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return jsonb_build_object('error','invalid'); end if;
    -- Serialize role changes before locking any profiles so two administrators cannot remove each other.
    perform pg_advisory_xact_lock(50612,1);
    select * into actor from public.profiles where id=auth.uid() for update;
    if not private.active_student() or not coalesce(actor.is_admin,false) then return jsonb_build_object('error','forbidden'); end if;
    if request_action then
      select * into req from public.teacher_requests where id=requested_id::uuid for update;
      if not found or req.status<>'pending' then return jsonb_build_object('error','admin_conflict'); end if;
      if p_action='reject_teacher' then
        perform set_config('bmbcourses.audit_reason',decision_reason,true);
        update public.teacher_requests set status='rejected',reason=decision_reason where id=req.id;
        perform set_config('bmbcourses.audit_reason','',true);
        return jsonb_build_object('ok',true);
      end if;
    end if;
    select * into target from public.profiles where id=case when request_action then req.user_id else requested_id::uuid end for update;
    if not found then return jsonb_build_object('error','admin_missing'); end if;
    if p_action in ('grant_admin','grant_teacher','approve_teacher') and
      (target.blocked or not exists(select 1 from auth.users where id=target.id and email_confirmed_at is not null)) then
      return jsonb_build_object('error','admin_target_inactive');
    end if;
    if p_action in ('revoke_admin','block_user') and target.is_admin and not target.blocked and
      not exists(select 1 from public.profiles p join auth.users u on u.id=p.id
        where p.is_admin and not p.blocked and p.id<>target.id and u.email_confirmed_at is not null) then
      return jsonb_build_object('error','last_admin');
    end if;
    perform set_config('bmbcourses.audit_reason',coalesce(decision_reason,''),true);
    if p_action in ('approve_teacher','grant_teacher') then
      update public.profiles set is_teacher=true where id=target.id and not is_teacher;
      update public.teacher_requests set status='approved' where user_id=target.id and status='pending';
    elsif p_action='revoke_teacher' then
      update public.profiles set is_teacher=false where id=target.id and is_teacher;
      perform c.id from public.courses c join private.course_workspaces w on w.course_id=c.id
        where w.owner_id=target.id and c.status in ('review','published') order by c.id for update of c;
      with hidden as (
        update public.courses c set status='unpublished' from private.course_workspaces w
        where w.course_id=c.id and w.owner_id=target.id and c.status in ('review','published') returning c.id
      )
      update private.course_workspaces w set review_reason=decision_reason,edited_at=clock_timestamp()
        from hidden where w.course_id=hidden.id;
    elsif p_action in ('grant_admin','revoke_admin') then
      update public.profiles set is_admin=(p_action='grant_admin') where id=target.id;
    elsif p_action='block_user' then
      update public.profiles set blocked=true,sessions_valid_after=clock_timestamp() where id=target.id and not blocked;
    elsif p_action='unblock_user' then
      -- Sessions issued while blocked must also require a new sign-in.
      update public.profiles set blocked=false,sessions_valid_after=clock_timestamp() where id=target.id and blocked;
    end if;
    perform set_config('bmbcourses.audit_reason','',true);
    return jsonb_build_object('ok',true);
  end if;

  if p_action='assign_course_author' then
    if teacher_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return jsonb_build_object('error','invalid'); end if;
    perform pg_advisory_xact_lock(50612,1);
  end if;
  select * into actor from public.profiles where id=auth.uid() for share;
  if not private.active_student() or not coalesce(actor.is_admin,false) then return jsonb_build_object('error','forbidden'); end if;
  if p_action='assign_course_author' then
    select * into target from public.profiles where id=teacher_id::uuid for share;
    if not found or not target.is_teacher or target.blocked
      or not exists(select 1 from auth.users where id=target.id and email_confirmed_at is not null) then
      return jsonb_build_object('error','admin_target_inactive');
    end if;
  end if;
  select * into course from public.courses where id=requested_id for update;
  if not found then return jsonb_build_object('error','admin_missing'); end if;
  if p_action='assign_course_author' then
    select * into workspace from private.course_workspaces where course_id=course.id for update;
    if not found or workspace.owner_id is not null or workspace.draft is not null
      or workspace.published_revision_id is null or course.status not in ('published','unpublished','archived') then
      return jsonb_build_object('error','admin_conflict');
    end if;
    if exists(select 1 from private.course_enrollments where course_id=course.id and user_id=target.id) then
      return jsonb_build_object('error','author_enrolled');
    end if;
    select lessons into study_copy from private.course_revisions where id=workspace.published_revision_id;
    -- Original files remain tied to their author. Assign only starter courses with no uploaded files.
    if exists(select 1 from jsonb_array_elements(study_copy) lesson where jsonb_array_length(lesson->'materials')>0) then
      return jsonb_build_object('error','admin_conflict');
    end if;
    update private.course_workspaces set owner_id=target.id,edited_at=clock_timestamp(),
      draft=jsonb_build_object('title',course.title,'description',course.description,
        'category',course.category,'level',course.level,'lessons',study_copy)
      where course_id=course.id;
    update public.courses set author=target.name where id=course.id;
    insert into private.admin_audit(actor_id,object_type,object_id,action,before_state,after_state,reason)
      values(actor.id,'course',course.id,'assign_course_author','{"ownerId":null}',
        jsonb_build_object('ownerId',target.id),decision_reason);
    return jsonb_build_object('ok',true);
  end if;
  new_status := case
    when p_action='unpublish_course' and course.status='published' then 'unpublished'
    when p_action='archive_course' and course.status in ('published','draft','unpublished') then 'archived'
    when p_action='block_course' and course.status not in ('blocked','deleted') then 'blocked'
    when p_action='unblock_course' and course.status='blocked' then 'unpublished'
    when p_action='delete_course' and course.status in ('draft','unpublished','archived','blocked') then 'deleted'
    when p_action='restore_course' and (course.status='archived' or
      (course.status='deleted' and course.deleted_at>now()-interval '30 days')) then 'unpublished'
  end;
  if new_status is null then return jsonb_build_object('error','admin_conflict'); end if;
  perform set_config('bmbcourses.audit_reason',coalesce(decision_reason,''),true);
  if p_action='archive_course' and course.status='published' then
    update public.courses set status='unpublished' where id=course.id;
  end if;
  update public.courses set status=new_status,
    status_before_block=case when new_status='blocked' then course.status end,
    deleted_at=case when new_status='deleted' then clock_timestamp() end
    where id=course.id;
  update private.course_workspaces set review_reason=decision_reason,edited_at=clock_timestamp() where course_id=course.id;
  if new_status in ('archived','blocked','deleted') then
    update private.quiz_attempts set status='cancelled_system',finished_at=clock_timestamp()
      where course_id=course.id and status='active';
  end if;
  perform set_config('bmbcourses.audit_reason','',true);
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.admin_console(text,jsonb) from public,anon;
grant execute on function public.admin_console(text,jsonb) to authenticated;

create function public.course_studio(p_action text,p_course text default null,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  outcome jsonb;
  owner_delete boolean;
  old_draft jsonb;
  choice text;
  label text;
begin
  if p_action in ('approve_teacher','reject_teacher') then return public.admin_console(p_action,p_data); end if;
  if not private.active_student() then return jsonb_build_object('error','unauthorized'); end if;
  if p_action='choices' then
    if not exists (select 1 from public.profiles where id=auth.uid() and (is_teacher or is_admin)) then
      return jsonb_build_object('error','forbidden');
    end if;
    return (
      select jsonb_build_object(
        'categories',coalesce(jsonb_agg(name order by name) filter(where kind='category'),'[]'::jsonb),
        'levels',coalesce(jsonb_agg(name order by case name when 'Начальный' then 0 when 'Средний' then 1
          when 'Продвинутый' then 2 else 3 end,name) filter(where kind='level'),'[]'::jsonb))
      from private.course_choices where active
    );
  end if;
  if p_action not in ('get','list','stats') then
    perform id from public.profiles where id=auth.uid() for share;
    if not private.active_student() then return jsonb_build_object('error','unauthorized'); end if;
  end if;
  if p_action in ('create','save') and exists (select 1 from public.profiles where id=auth.uid() and is_teacher) then
    if p_action='save' then
      select draft into old_draft from private.course_workspaces where course_id=p_course and owner_id=auth.uid();
    end if;
    if p_action='create' or old_draft is not null then
      foreach choice in array array['category','level'] loop
        label := trim(p_data->>choice);
        if label is distinct from (old_draft->>choice) then
          perform id from private.course_choices where kind=choice and name=label and active for share;
          if not found then return jsonb_build_object('error','inactive_choice'); end if;
        end if;
      end loop;
      p_data := p_data || jsonb_build_object('level',trim(p_data->>'level'));
    end if;
  end if;
  if p_action='delete_draft' then
    select coalesce(w.owner_id=auth.uid() and p.is_teacher and c.status='draft',false) into owner_delete
    from public.courses c join private.course_workspaces w on w.course_id=c.id
    join public.profiles p on p.id=auth.uid() where c.id=p_course for update of c;
    if not coalesce(owner_delete,false) or exists(select 1 from private.course_enrollments where course_id=p_course) then
      return jsonb_build_object('error','forbidden');
    end if;
    update public.courses set status='deleted',deleted_at=clock_timestamp() where id=p_course;
    return jsonb_build_object('ok',true);
  end if;
  if p_action='reject' then
    perform set_config('bmbcourses.audit_reason',left(trim(coalesce(p_data->>'reason','')),1000),true);
  end if;
  outcome := private.course_studio(p_action,p_course,p_data);
  if p_action='reject' then perform set_config('bmbcourses.audit_reason','',true); end if;
  return outcome;
end;
$$;
revoke all on function public.course_studio(text,text,jsonb) from public,anon;
grant execute on function public.course_studio(text,text,jsonb) to authenticated;

commit;
