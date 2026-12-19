begin;

alter table public.mosaic_attempts
  add column seed integer check (seed between 1 and 999999999);

create function public.mosaic_start_attempt(p_user uuid, p_mode text, p_answers jsonb, p_seed integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  attempt public.mosaic_attempts;
begin
  if p_seed is null then raise exception using errcode = 'P0001', message = '题目编号无效。'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mosaic:' || p_user::text, 0));
  if (select count(*) from public.mosaic_attempts
      where user_id = p_user and started_at > clock_timestamp() - interval '10 minutes') >= 30 then
    raise exception using errcode = 'P0001', message = '开始挑战过于频繁，请稍后重试。';
  end if;
  delete from public.mosaic_attempts where user_id = p_user and started_at < clock_timestamp() - interval '7 days';
  update public.mosaic_attempts set state = 'abandoned' where user_id = p_user and state = 'active';
  insert into public.mosaic_attempts (user_id, mode, answers, seed)
  values (p_user, p_mode, p_answers, p_seed) returning * into attempt;
  return jsonb_build_object('id', attempt.id);
end;
$$;

create or replace function public.mosaic_finish_attempt(p_user uuid, p_id uuid, p_action text, p_answers jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  attempt public.mosaic_attempts;
  stamp timestamptz;
  duration integer;
begin
  select * into attempt from public.mosaic_attempts where id = p_id and user_id = p_user for update;
  if not found or attempt.state = 'abandoned' then
    raise exception using errcode = 'P0001', message = '本次挑战已失效，请重新开始。';
  end if;
  stamp := clock_timestamp();
  if p_action = 'reveal' then
    if attempt.state = 'active' then
      update public.mosaic_attempts set state = 'revealed' where id = attempt.id;
    end if;
    return jsonb_build_object('answers', attempt.answers, 'completed', attempt.state = 'completed');
  end if;
  if p_action <> 'submit' or p_action is null then
    raise exception using errcode = 'P0001', message = '未知的挑战操作。';
  end if;
  if attempt.state = 'completed' then
    return jsonb_build_object('accepted', true, 'durationMs', attempt.duration_ms, 'seed', attempt.seed);
  end if;
  if attempt.state <> 'active' or attempt.started_at < stamp - interval '2 hours' then
    raise exception using errcode = 'P0001', message = '本次挑战不能提交，请重新开始。';
  end if;
  if p_answers is distinct from attempt.answers then
    return jsonb_build_object('accepted', false);
  end if;
  duration := greatest(1, floor(extract(epoch from (stamp - attempt.started_at)) * 1000)::integer);
  update public.mosaic_attempts set state = 'completed', duration_ms = duration where id = attempt.id;
  insert into public.mosaic_scores as scores (user_id, mode, duration_ms, completed_at)
  values (p_user, attempt.mode, duration, stamp)
  on conflict (user_id, mode) do update set duration_ms = excluded.duration_ms, completed_at = excluded.completed_at
    where excluded.duration_ms < scores.duration_ms;
  return jsonb_build_object('accepted', true, 'durationMs', duration, 'seed', attempt.seed);
end;
$$;

revoke all on function public.mosaic_start_attempt(uuid, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.mosaic_start_attempt(uuid, text, jsonb, integer) to service_role;
revoke execute on function public.mosaic_start_attempt(uuid, text, jsonb) from service_role;

commit;
