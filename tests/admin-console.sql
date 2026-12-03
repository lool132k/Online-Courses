-- Run against an isolated Supabase database. The test data is rolled back.
begin;
create function pg_temp.admin_identity(user_id uuid, session_id uuid) returns void
language sql as $$
  select set_config('request.jwt.claim.sub',user_id::text,true),
    set_config('request.jwt.claims',jsonb_build_object('sub',user_id,'session_id',session_id,'role','authenticated')::text,true);
$$;

do $test$
<<admin_console_test>>
declare
  admin uuid := gen_random_uuid();
  successor uuid := gen_random_uuid();
  teacher uuid := gen_random_uuid();
  learner uuid := gen_random_uuid();
  admin_session uuid := gen_random_uuid();
  successor_session uuid := gen_random_uuid();
  teacher_session uuid := gen_random_uuid();
  learner_session uuid := gen_random_uuid();
  fresh_learner_session uuid := gen_random_uuid();
  teacher_request uuid;
  learner_request uuid;
  dictionary_id uuid;
  course_id text;
  version text;
  settled_attempt uuid;
  pending_attempt uuid;
  stale_event bigint;
  result jsonb;
  other_admin boolean;
  draft jsonb := '{
    "title":"Admin QA Photoshop","description":"An adequate description for a test course with one lesson and a quiz.",
    "category":"Дизайн","level":"Начальный",
    "lessons":[{"title":"Test lesson","section":"Basics","body":"Private test lesson","video":"",
      "materials":[],"quiz":[{"prompt":"Which choice?","options":["A","B"],"correct":[0],"weight":1}]}]
  }'::jsonb;
begin
  select exists (select 1 from public.profiles where is_admin and not blocked) into other_admin;
  insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at)
  select id,id::text||'@example.invalid',jsonb_build_object('name',name),now()
  from (values (admin,'Admin QA'),(successor,'Successor QA'),(teacher,'Applicant QA'),(learner,'Learner QA')) fixture(id,name);
  insert into auth.sessions(id,user_id,created_at,updated_at)
  select id,user_id,now(),now() from (values (admin_session,admin),(successor_session,successor),
    (teacher_session,teacher),(learner_session,learner)) fixture(id,user_id);
  update public.profiles set is_admin=true where id=admin;

  set local role anon;
  assert not has_function_privilege(current_user,'public.admin_console(text,jsonb)','execute');
  reset role;
  perform pg_temp.admin_identity(teacher,teacher_session);
  set local role authenticated;
  assert public.admin_console('users')->>'error'='forbidden';
  assert public.admin_console('grant_teacher',jsonb_build_object('id',teacher,'reason','Self promotion'))->>'error'='forbidden';
  assert not has_function_privilege(current_user,'private.course_studio(text,text,jsonb)','execute');
  assert not has_table_privilege(current_user,'private.admin_audit','select');
  insert into public.teacher_requests(user_id) values(teacher) returning id into teacher_request;
  reset role;

  perform pg_temp.admin_identity(learner,learner_session);
  set local role authenticated;
  insert into public.teacher_requests(user_id) values(learner) returning id into learner_request;
  reset role;

  perform pg_temp.admin_identity(admin,admin_session);
  set local role authenticated;
  assert (public.admin_console('overview')->>'requests')::int >= 2;
  result := public.admin_console('requests','{"q":"applicant qa","filter":"pending"}');
  assert result#>>'{items,0,id}'=teacher_request::text, result::text;
  assert public.admin_console('users','{"page":"9999999999999"}')->>'error'='invalid';
  assert public.admin_console('reject_teacher',jsonb_build_object('id',learner_request,'reason','  '))->>'error'='invalid';
  assert public.admin_console('reject_teacher',jsonb_build_object('id',learner_request,'reason','Дополни заявку'))->>'ok'='true';
  assert public.course_studio('approve_teacher',null,jsonb_build_object('id',teacher_request))->>'ok'='true';
  assert public.admin_console('approve_teacher',jsonb_build_object('id',teacher_request))->>'error'='admin_conflict';
  if not other_admin then
    assert public.admin_console('revoke_admin',jsonb_build_object('id',admin,'reason','Last admin check'))->>'error'='last_admin';
    assert public.admin_console('block_user',jsonb_build_object('id',admin,'reason','Last admin check'))->>'error'='last_admin';
  end if;
  assert public.admin_console('grant_admin',jsonb_build_object('id',successor,'reason','Handoff'))->>'ok'='true';
  assert public.admin_console('create_choice','{"kind":"category","name":" QA category "}') ->>'ok'='true';
  assert public.admin_console('create_choice','{"kind":"category","name":"qa CATEGORY"}')->>'error'='duplicate_choice';
  result := public.admin_console('choices','{"q":"qa category","filter":"category"}');
  dictionary_id := (result#>>'{items,0,id}')::uuid;
  assert dictionary_id is not null, result::text;
  reset role;

  perform pg_temp.admin_identity(teacher,teacher_session);
  set local role authenticated;
  assert (public.course_studio('choices')->'categories') ? 'QA category';
  assert public.course_studio('create',null,draft || '{"category":"Missing category"}')->>'error'='inactive_choice';
  result := public.course_studio('create',null,draft || '{"category":"QA category"}');
  course_id := result->>'id';
  assert course_id is not null, result::text;
  version := public.course_studio('get',course_id)->>'editedAt';
  assert public.course_studio('submit',course_id,jsonb_build_object('editedAt',version))->>'ok'='true';
  reset role;

  perform pg_temp.admin_identity(successor,successor_session);
  set local role authenticated;
  assert public.admin_console('disable_choice',jsonb_build_object('id',dictionary_id))->>'ok'='true';
  assert public.course_studio('publish',course_id)->>'ok'='true';
  reset role;
  perform pg_temp.admin_identity(learner,learner_session);
  set local role authenticated;
  assert public.learning_action('enroll',course_id)->>'ok'='true';
  result := public.learning_action('start_quiz',course_id,1);
  settled_attempt := (result->>'id')::uuid;
  assert settled_attempt is not null, result::text;
  assert public.learning_action('save_quiz',course_id,1,jsonb_build_object(
    'id',settled_attempt,'version',0,'answers','{"0":[0]}'::jsonb))->>'status'='active';
  assert not has_function_privilege(current_user,'private.expire_quiz_attempts()','execute');
  assert not has_function_privilege(current_user,'private.prune_admin_audit()','execute');
  reset role;
  update private.quiz_attempts set deadline=now()-interval '1 minute' where id=settled_attempt;
  assert private.expire_quiz_attempts()>=1;
  assert (select a.status='expired' and a.finished_at=a.deadline and a.score=100 from private.quiz_attempts a where a.id=settled_attempt);
  assert private.expire_quiz_attempts()=0;
  insert into private.admin_audit(occurred_at,object_type,object_id,action)
    values(now()-interval '181 days','course',course_id,'fixture_retention') returning id into stale_event;
  assert private.prune_admin_audit()>=1;
  assert not exists(select 1 from private.admin_audit where id=stale_event);
  set local role authenticated;
  pending_attempt := (public.learning_action('start_quiz',course_id,1)->>'id')::uuid;
  assert pending_attempt<>settled_attempt;
  reset role;

  perform pg_temp.admin_identity(teacher,teacher_session);
  set local role authenticated;
  assert not ((public.course_studio('choices')->'categories') ? 'QA category');
  assert public.course_studio('create',null,draft || '{"category":"QA category"}')->>'error'='inactive_choice';
  reset role;

  perform pg_temp.admin_identity(admin,admin_session);
  set local role authenticated;
  assert public.admin_console('revoke_teacher',jsonb_build_object('id',teacher,'reason','Role review'))->>'ok'='true';
  result := public.admin_console('courses','{"q":"Admin QA Photoshop"}');
  assert result#>>'{items,0,status}'='unpublished', result::text;
  reset role;
  perform pg_temp.admin_identity(teacher,teacher_session);
  set local role authenticated;
  assert public.course_studio('create',null,draft)->>'error'='forbidden';
  reset role;
  perform pg_temp.admin_identity(learner,learner_session);
  set local role authenticated;
  assert public.learning_action('lesson',course_id,1)->>'title'='Test lesson';
  reset role;

  perform pg_temp.admin_identity(admin,admin_session);
  set local role authenticated;
  assert public.admin_console('block_course',jsonb_build_object('id',course_id,'reason','Policy review'))->>'ok'='true';
  reset role;
  assert (select status_before_block from public.courses where id=course_id)='unpublished';
  assert (select a.status from private.quiz_attempts a where a.id=pending_attempt)='cancelled_system';
  perform pg_temp.admin_identity(learner,learner_session);
  set local role authenticated;
  assert public.learning_action('lesson',course_id,1)->>'error'='unavailable';
  reset role;

  perform pg_temp.admin_identity(admin,admin_session);
  set local role authenticated;
  assert public.admin_console('unblock_course',jsonb_build_object('id',course_id,'reason','Policy review complete'))->>'ok'='true';
  assert public.admin_console('delete_course',jsonb_build_object('id',course_id,'reason','Obsolete'))->>'ok'='true';
  assert public.admin_console('restore_course',jsonb_build_object('id',course_id))->>'ok'='true';
  assert public.admin_console('block_user',jsonb_build_object('id',learner,'reason','Testing session cutoff'))->>'ok'='true';
  assert public.admin_console('unblock_user',jsonb_build_object('id',learner,'reason','Checking old session'))->>'ok'='true';
  assert public.admin_console('assign_course_author',jsonb_build_object('id','design','teacherId',learner,'reason','Starter course'))->>'error'='admin_target_inactive';
  assert public.admin_console('grant_teacher',jsonb_build_object('id',teacher,'reason','Second grant'))->>'ok'='true';
  assert public.admin_console('assign_course_author',jsonb_build_object('id','design','teacherId',teacher,'reason','Starter course'))->>'ok'='true';
  assert public.admin_console('assign_course_author',jsonb_build_object('id','design','teacherId',teacher,'reason','Already assigned'))->>'error'='admin_conflict';
  result := public.admin_console('audit','{"q":"change_roles","filter":"user"}');
  assert (result->>'total')::int >= 3, result::text;
  assert public.admin_console('audit','{"filter":"choice","event":"disable_choice"}')#>>'{items,0,objectId}'=dictionary_id::text;
  assert result::text not like '%answers%' and result::text not like '%sessions_valid_after%';
  assert public.admin_console('audit','{"since":"2026-02-31"}')->>'error'='invalid';
  reset role;
  assert (select c.status from public.courses c where c.id='design')='published';

  perform pg_temp.admin_identity(teacher,teacher_session);
  set local role authenticated;
  result := public.course_studio('get','design');
  assert result#>>'{draft,title}'='UX/UI дизайн с нуля' and result->>'owned'='true', result::text;
  reset role;

  perform pg_temp.admin_identity(learner,learner_session);
  set local role authenticated;
  assert not public.session_is_active();
  assert public.learning_action('lesson',course_id,1)->>'error'='unauthorized';
  reset role;
  insert into auth.sessions(id,user_id,created_at,updated_at)
    values(fresh_learner_session,learner,clock_timestamp()+interval '1 second',now());
  perform pg_temp.admin_identity(learner,fresh_learner_session);
  set local role authenticated;
  assert public.session_is_active();
  assert public.learning_action('lesson',course_id,1)->>'title'='Test lesson';
  reset role;
end;
$test$;
rollback;
