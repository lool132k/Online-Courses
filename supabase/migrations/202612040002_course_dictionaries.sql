begin;

-- Keep existing course values; new selections are validated against the managed directories.
alter table public.courses drop constraint courses_level_check,
  add constraint courses_level_check check(char_length(level) between 2 and 80);

create or replace function private.valid_course_draft(d jsonb, owner_id uuid) returns boolean
language plpgsql stable set search_path='' as $$
declare
  l jsonb;
  m jsonb;
  q jsonb;
  o jsonb;
  n bigint;
  bytes bigint;
begin
  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>6500000
    or not coalesce(char_length(trim(d->>'title')) between 5 and 120,false)
    or not coalesce(char_length(trim(d->>'description')) between 50 and 5000,false)
    or not coalesce(char_length(trim(d->>'category')) between 2 and 80,false)
    or not coalesce(char_length(trim(d->>'level')) between 2 and 80,false)
    or jsonb_typeof(d->'lessons') is distinct from 'array' then return false; end if;
  if jsonb_array_length(d->'lessons') not between 1 and 100 then return false; end if;
  for l in select value from jsonb_array_elements(d->'lessons') loop
    if not coalesce(char_length(trim(l->>'title')) between 1 and 160,false)
      or not coalesce(char_length(trim(l->>'section')) between 1 and 120,false)
      or not coalesce(char_length(trim(l->>'body')) between 1 and 50000,false)
      or coalesce(l->>'video','') !~ '^(|youtube:[A-Za-z0-9_-]{11}|vimeo:[0-9]{1,18})$'
      or jsonb_typeof(l->'materials') is distinct from 'array'
      or jsonb_typeof(l->'quiz') is distinct from 'array' then return false; end if;
    if jsonb_array_length(l->'materials')>10 or jsonb_array_length(l->'quiz')>30 then return false; end if;
    bytes := 0;
    for m in select value from jsonb_array_elements(l->'materials') loop
      if not coalesce(char_length(m->>'name') between 1 and 180,false)
        or m->>'name' ~ '[[:cntrl:]/\\]'
        or not coalesce(m->>'path' ~ ('^'||owner_id::text||'/[0-9a-f-]{36}\.(pdf|docx|pptx|xlsx|txt|png|jpeg|jpg|webp|zip)$'),false)
        or coalesce(m->>'size','') !~ '^[0-9]{1,8}$' then return false; end if;
      select (s.metadata->>'size')::bigint into n from storage.objects s where s.bucket_id='course-materials' and s.name=m->>'path';
      if not found or n is null or n<> (m->>'size')::bigint or n not between 1 and 20971520 then return false; end if;
      bytes := bytes+n;
    end loop;
    if bytes>104857600 then return false; end if;
    for q in select value from jsonb_array_elements(l->'quiz') loop
      if not coalesce(char_length(trim(q->>'prompt')) between 1 and 1000,false)
        or coalesce(q->>'weight','') !~ '^([1-9]|10)$'
        or jsonb_typeof(q->'options') is distinct from 'array'
        or jsonb_typeof(q->'correct') is distinct from 'array' then return false; end if;
      if jsonb_array_length(q->'options') not between 2 and 6
        or jsonb_array_length(q->'correct') not between 1 and jsonb_array_length(q->'options') then return false; end if;
      for o in select value from jsonb_array_elements(q->'options') loop
        if jsonb_typeof(o)<>'string' or char_length(trim(o#>>'{}')) not between 1 and 500 then return false; end if;
      end loop;
      for o in select value from jsonb_array_elements(q->'correct') loop
        if o::text !~ '^[0-5]$' or (o::text)::integer>=jsonb_array_length(q->'options') then return false; end if;
      end loop;
    end loop;
  end loop;
  return true;
end;
$$;

-- Whitelist fields to keep the public program and lesson response independent of caller-supplied keys.

create function public.course_levels() returns text[]
language sql stable set search_path='' as $$
  select coalesce(array_agg(level order by case level when 'Начальный' then 0 when 'Средний' then 1
    when 'Продвинутый' then 2 else 3 end,level),'{}'::text[])
  from (select distinct level from public.courses where status='published') levels;
$$;
revoke all on function public.course_levels() from public;
grant execute on function public.course_levels() to anon,authenticated;

commit;
