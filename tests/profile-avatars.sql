-- Run against an isolated Supabase database with all migrations applied.
begin;
create function pg_temp.avatar_identity(user_id uuid, session_id uuid) returns void
language sql as $$
  select set_config('request.jwt.claim.sub',user_id::text,true),
    set_config('request.jwt.claims',jsonb_build_object('sub',user_id,'session_id',session_id,'role','authenticated')::text,true);
$$;

do $test$
declare
  person uuid := gen_random_uuid();
  another_person uuid := gen_random_uuid();
  person_session uuid := gen_random_uuid();
  another_session uuid := gen_random_uuid();
  path text := person::text||'/avatar.webp';
  new_path text := person::text||'/'||gen_random_uuid()::text||'.webp';
begin
  insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at)
  select id,id::text||'@example.invalid',jsonb_build_object('name',name),now()
  from (values (person,'Фото тест 1'),(another_person,'Фото тест 2')) fixture(id,name);
  insert into auth.sessions(id,user_id,created_at,updated_at)
  values (person_session,person,now(),now()),(another_session,another_person,now(),now());

  perform pg_temp.avatar_identity(person,person_session);
  set local role authenticated;
  insert into storage.objects(bucket_id,name,metadata) values('profile-avatars',path,'{"size":200}');
  update storage.objects set metadata='{"size":201}' where name=path and bucket_id='profile-avatars';
  assert found;
  assert exists(select 1 from storage.objects where name=path and metadata->>'size'='201');
  insert into storage.objects(bucket_id,name,metadata) values('profile-avatars',new_path,'{"size":202}');
  assert public.set_profile_avatar(new_path)=path;
  assert exists(select 1 from public.profiles where id=person and avatar_path=new_path);
  delete from storage.objects where name=new_path and bucket_id='profile-avatars';
  assert not found;
  reset role;

  perform pg_temp.avatar_identity(another_person,another_session);
  set local role authenticated;
  assert not exists(select 1 from storage.objects where name=path);
  assert not exists(select 1 from storage.objects where name=new_path);
  delete from storage.objects where name=path and bucket_id='profile-avatars';
  assert not found;
  begin
    insert into storage.objects(bucket_id,name) values('profile-avatars',person::text||'/other.webp');
    raise exception 'Another user could upload an avatar';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_profile_avatar(new_path);
    raise exception 'Another user could activate this avatar';
  exception when insufficient_privilege then null;
  end;
  reset role;

  set local role anon;
  assert not exists(select 1 from storage.objects where name=path);
  reset role;

  update public.profiles set blocked=true where id=person;
  perform pg_temp.avatar_identity(person,person_session);
  set local role authenticated;
  assert not exists(select 1 from storage.objects where name=path);
  reset role;

  update public.profiles set blocked=false where id=person;
  set local role authenticated;
  assert public.set_profile_avatar(null)=new_path;
  delete from storage.objects where name=new_path and bucket_id='profile-avatars';
  assert found;
  delete from storage.objects where name=path and bucket_id='profile-avatars';
  assert found;
  reset role;
end;
$test$;
rollback;
