begin;

create table public.mosaic_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('full', 'random')),
  answers jsonb not null check (jsonb_typeof(answers) = 'array' and jsonb_array_length(answers) = 6),
  started_at timestamptz not null default clock_timestamp(),
  state text not null default 'active' check (state in ('active', 'abandoned', 'revealed', 'completed')),
  duration_ms integer check (duration_ms > 0),
  check (state <> 'completed' or duration_ms is not null)
);

create table public.mosaic_scores (
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('full', 'random')),
  duration_ms integer not null check (duration_ms > 0),
  completed_at timestamptz not null,
  primary key (user_id, mode)
);

create index mosaic_attempts_user_started on public.mosaic_attempts (user_id, started_at desc);
create unique index mosaic_attempts_one_active on public.mosaic_attempts (user_id) where state = 'active';
create index mosaic_scores_rank on public.mosaic_scores (mode, duration_ms, completed_at, user_id);

alter table public.mosaic_attempts enable row level security;
alter table public.mosaic_scores enable row level security;
revoke all on public.mosaic_attempts, public.mosaic_scores from public, anon, authenticated;
grant select, insert, update, delete on public.mosaic_attempts to service_role;
grant select, insert, update on public.mosaic_scores to service_role;

create function public.mosaic_start_attempt(p_user uuid, p_mode text, p_answers jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  attempt public.mosaic_attempts;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mosaic:' || p_user::text, 0));
  if (select count(*) from public.mosaic_attempts
      where user_id = p_user and started_at > clock_timestamp() - interval '10 minutes') >= 30 then
    raise exception using errcode = 'P0001', message = '开始挑战过于频繁，请稍后重试。';
  end if;
  delete from public.mosaic_attempts where user_id = p_user and started_at < clock_timestamp() - interval '7 days';
  update public.mosaic_attempts set state = 'abandoned' where user_id = p_user and state = 'active';
  insert into public.mosaic_attempts (user_id, mode, answers)
  values (p_user, p_mode, p_answers) returning * into attempt;
  return jsonb_build_object('id', attempt.id);
end;
$$;

create function public.mosaic_finish_attempt(p_user uuid, p_id uuid, p_action text, p_answers jsonb)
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
    return jsonb_build_object('accepted', true, 'durationMs', attempt.duration_ms);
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
  return jsonb_build_object('accepted', true, 'durationMs', duration);
end;
$$;

create function public.mosaic_leaderboard(p_mode text)
returns table (display_name text, duration_ms integer) language sql stable security invoker set search_path = '' as $$
  select coalesce(p.display_name, '玩家'), s.duration_ms
  from public.mosaic_scores s
  left join public.qkm_profiles p on p.user_id = s.user_id
  where s.mode = p_mode
  order by s.duration_ms, s.completed_at, s.user_id
  limit 50;
$$;

revoke all on function public.mosaic_start_attempt(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.mosaic_finish_attempt(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.mosaic_leaderboard(text) from public, anon, authenticated;
grant execute on function public.mosaic_start_attempt(uuid, text, jsonb) to service_role;
grant execute on function public.mosaic_finish_attempt(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.mosaic_leaderboard(text) to service_role;

commit;
