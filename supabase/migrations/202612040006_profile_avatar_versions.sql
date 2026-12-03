begin;

-- NULL keeps the first release's fixed key usable. An empty path records an explicit removal.
alter table public.profiles add column avatar_path text;

create function private.own_avatar_object(object_name text) returns boolean
language sql stable set search_path='' as $$
  select object_name=(select auth.uid())::text||'/avatar.webp'
    or object_name ~ ('^'||(select auth.uid())::text||'/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$');
$$;
revoke all on function private.own_avatar_object(text) from public,anon;
grant execute on function private.own_avatar_object(text) to authenticated;

alter policy own_avatar_read on storage.objects
using (bucket_id='profile-avatars' and (select private.active_student()) and private.own_avatar_object(name));

alter policy own_avatar_upload on storage.objects
with check (bucket_id='profile-avatars' and (select private.active_student()) and private.own_avatar_object(name));

alter policy own_avatar_remove on storage.objects
using (bucket_id='profile-avatars' and (select private.active_student()) and private.own_avatar_object(name)
  and not exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.avatar_path=objects.name));

create function public.set_profile_avatar(p_path text default null) returns text
language plpgsql security definer set search_path='' as $$
declare
  person uuid := auth.uid();
  previous text;
begin
  if not private.active_student() then raise insufficient_privilege using message='Avatar session unavailable'; end if;
  select avatar_path into previous from public.profiles where id=person for update;
  if not found or not private.active_student() then raise insufficient_privilege using message='Avatar session unavailable'; end if;
  if p_path is not null then
    if not coalesce(private.own_avatar_object(p_path),false) then raise insufficient_privilege using message='Avatar path unavailable'; end if;
    perform 1 from storage.objects where bucket_id='profile-avatars' and name=p_path for key share;
    if not found then raise no_data_found using message='Avatar object unavailable'; end if;
  end if;
  update public.profiles set avatar_path=coalesce(p_path,'') where id=person;
  return coalesce(previous,person::text||'/avatar.webp');
end;
$$;
revoke all on function public.set_profile_avatar(text) from public,anon;
grant execute on function public.set_profile_avatar(text) to authenticated;

commit;
