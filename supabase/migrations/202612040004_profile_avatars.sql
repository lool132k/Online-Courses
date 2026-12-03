begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('profile-avatars','profile-avatars',false,2097152,array['image/webp']);

create policy own_avatar_read on storage.objects for select to authenticated
using (bucket_id='profile-avatars' and name=(select auth.uid())::text||'/avatar.webp'
  and (select private.active_student()));

create policy own_avatar_upload on storage.objects for insert to authenticated
with check (bucket_id='profile-avatars' and name=(select auth.uid())::text||'/avatar.webp'
  and (select private.active_student()));

create policy own_avatar_replace on storage.objects for update to authenticated
using (bucket_id='profile-avatars' and name=(select auth.uid())::text||'/avatar.webp'
  and (select private.active_student()))
with check (bucket_id='profile-avatars' and name=(select auth.uid())::text||'/avatar.webp'
  and (select private.active_student()));

create policy own_avatar_remove on storage.objects for delete to authenticated
using (bucket_id='profile-avatars' and name=(select auth.uid())::text||'/avatar.webp'
  and (select private.active_student()));

commit;
