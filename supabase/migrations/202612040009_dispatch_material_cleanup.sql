begin;

create or replace function private.request_course_material_cleanup(p_project_url text) returns bigint
language plpgsql set search_path='' as $$
declare
  cleanup_token text;
  response_status integer;
begin
  if p_project_url is null or p_project_url !~ '^https://[a-z0-9]{20}\.supabase\.co$' then
    raise exception 'Expected the hosted Supabase project URL';
  end if;
  select decrypted_secret into strict cleanup_token
  from vault.decrypted_secrets where name='bmbcourses_material_cleanup_token';
  perform set_config('http.curlopt_timeout_msec','15000',true);
  select r.status into response_status from extensions.http((
    'POST',p_project_url||'/functions/v1/course-material-cleanup',
    array[extensions.http_header('X-Cleanup-Token',cleanup_token)],'application/json','{}'
  )::extensions.http_request) r;
  if response_status<>200 then
    raise exception 'Material cleanup returned HTTP %',response_status;
  end if;
  return response_status;
end;
$$;

commit;
