begin;

-- Existing challenges and scores belong to the original 3-board leaderboard.
alter table public.mosaic_attempts
  add column format text not null default '3x15' check (format in ('1x5', '2x10', '3x15')),
  drop constraint mosaic_attempts_answers_check,
  add constraint mosaic_attempts_answers_check check (
    jsonb_typeof(answers) = 'array'
      and jsonb_array_length(answers) = case format when '1x5' then 2 when '2x10' then 4 else 6 end
  );

alter table public.mosaic_scores
  add column format text not null default '3x15' check (format in ('1x5', '2x10', '3x15')),
  drop constraint mosaic_scores_pkey,
  add constraint mosaic_scores_pkey primary key (user_id, mode, format);
drop index public.mosaic_scores_rank;
create index mosaic_scores_rank on public.mosaic_scores (mode, format, duration_ms, completed_at, user_id);

create function public.mosaic_start_attempt(p_user uuid, p_mode text, p_answers jsonb, p_seed integer, p_format text)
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
  insert into public.mosaic_attempts (user_id, mode, answers, seed, format)
  values (p_user, p_mode, p_answers, p_seed, p_format) returning * into attempt;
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
  if not found then
    raise exception using errcode = 'P0001', message = '本次挑战已失效，请重新开始。';
  end if;
  if p_action = 'abandon' then
    if attempt.state = 'active' then
      update public.mosaic_attempts set state = 'abandoned' where id = attempt.id;
    end if;
    return jsonb_build_object('abandoned', attempt.state <> 'completed');
  end if;
  if attempt.state = 'abandoned' then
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
  insert into public.mosaic_scores as scores (user_id, mode, format, duration_ms, completed_at)
  values (p_user, attempt.mode, attempt.format, duration, stamp)
  on conflict (user_id, mode, format) do update set duration_ms = excluded.duration_ms, completed_at = excluded.completed_at
    where excluded.duration_ms < scores.duration_ms;
  return jsonb_build_object('accepted', true, 'durationMs', duration, 'seed', attempt.seed);
end;
$$;

-- Keep the original API signatures working while the website and Edge Function roll out.
create or replace function public.mosaic_start_attempt(p_user uuid, p_mode text, p_answers jsonb, p_seed integer)
returns jsonb language sql security invoker set search_path = '' as $$
  select public.mosaic_start_attempt(p_user, p_mode, p_answers, p_seed, '3x15');
$$;

create function public.mosaic_leaderboard(p_mode text, p_format text)
returns table (display_name text, duration_ms integer) language sql stable security invoker set search_path = '' as $$
  select coalesce(p.display_name, '玩家'), s.duration_ms
  from public.mosaic_scores s
  left join public.qkm_profiles p on p.user_id = s.user_id
  where s.mode = p_mode and s.format = p_format
  order by s.duration_ms, s.completed_at, s.user_id
  limit 50;
$$;

create or replace function public.mosaic_leaderboard(p_mode text)
returns table (display_name text, duration_ms integer) language sql stable security invoker set search_path = '' as $$
  select * from public.mosaic_leaderboard(p_mode, '3x15');
$$;

revoke all on function public.mosaic_start_attempt(uuid, text, jsonb, integer, text) from public, anon, authenticated;
revoke all on function public.mosaic_leaderboard(text, text) from public, anon, authenticated;
grant execute on function public.mosaic_start_attempt(uuid, text, jsonb, integer, text) to service_role;
grant execute on function public.mosaic_leaderboard(text, text) to service_role;

commit;
