begin;

create index quiz_attempts_active_deadline on private.quiz_attempts(deadline)
where status='active';

create function private.expire_quiz_attempts() returns integer
language plpgsql set search_path='' as $$
declare
  cutoff timestamptz := clock_timestamp();
  expired integer;
begin
  -- Follow learning_action's enrollment lock before grading. Skip a student's in-flight request.
  with due as materialized (
    select user_id,course_id from private.quiz_attempts
      where status='active' and deadline<=cutoff order by deadline limit 500
  ), enrollments as materialized (
    select e.user_id,e.course_id,e.revision_id from private.course_enrollments e
    where exists(select 1 from due d where d.user_id=e.user_id and d.course_id=e.course_id)
    order by e.course_id,e.user_id for update of e skip locked
  )
  update private.quiz_attempts a set status='expired',finished_at=a.deadline,
    score=private.quiz_score(r.lessons->(a.lesson-1)->'quiz',a.answers)
  from enrollments e join private.course_revisions r on r.id=e.revision_id
  where a.user_id=e.user_id and a.course_id=e.course_id and a.status='active' and a.deadline<=cutoff;
  get diagnostics expired=row_count;
  return expired;
end;
$$;

create function private.prune_admin_audit() returns integer
language plpgsql set search_path='' as $$
declare
  pruned integer;
begin
  delete from private.admin_audit where id in (
    select id from private.admin_audit
    where occurred_at<now()-interval '180 days' order by occurred_at,id
    limit 10000 for update skip locked
  );
  get diagnostics pruned=row_count;
  return pruned;
end;
$$;
revoke all on function private.expire_quiz_attempts(),private.prune_admin_audit() from public,anon,authenticated;

-- Cron is optional on local development databases. Existing on-request expiry still applies.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('bmbcourses-expire-quizzes','* * * * *','select private.expire_quiz_attempts()');
    perform cron.schedule('bmbcourses-prune-audit','17 * * * *','select private.prune_admin_audit()');
  end if;
end;
$$;

commit;
