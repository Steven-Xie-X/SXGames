create table public.number_steps_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (display_name ~ '^[A-Za-z0-9_一-鿿]{3,20}$'),
  name_key text generated always as (lower(display_name)) stored unique,
  banned boolean not null default false
);

create table public.number_steps_events (
  id uuid primary key,
  user_id uuid not null references public.number_steps_profiles(user_id) on delete cascade,
  device_id uuid not null,
  sequence integer not null check (sequence > 0),
  level smallint not null check (level between 4 and 7),
  puzzle_index smallint not null check (puzzle_index between 0 and 11),
  started_at timestamptz not null,
  finished_at timestamptz not null check (finished_at >= started_at),
  elapsed_ms bigint not null check (elapsed_ms >= 0),
  outcome text not null check (outcome in ('solved', 'abandoned')),
  disqualified boolean not null default false,
  unique (user_id, device_id, level, sequence)
);

alter table public.number_steps_profiles enable row level security;
alter table public.number_steps_events enable row level security;
revoke all on public.number_steps_profiles, public.number_steps_events from public, anon, authenticated;
grant select, insert, update on public.number_steps_profiles to service_role;
grant select, insert on public.number_steps_events to service_role;
create index number_steps_events_ranking on public.number_steps_events (level, user_id, started_at, finished_at, id);

create function public.number_steps_ranking(p_level smallint, p_metric text)
returns table (rank bigint, player text, elapsed_ms bigint, finished_at timestamptz)
language sql security invoker stable set search_path = ''
as $$
  with events as (
    select e.*, p.display_name,
      lag(e.sequence, 1, 0) over (partition by e.user_id, e.device_id order by e.sequence) as preceding_sequence
    from public.number_steps_events e
    join public.number_steps_profiles p on p.user_id = e.user_id and not p.banned
    where e.level = p_level
  ), series as (
    select e.*,
      sum(case when e.outcome <> 'solved' or e.disqualified or e.preceding_sequence <> e.sequence - 1 then 1 else 0 end)
        over (partition by e.user_id order by e.started_at, e.finished_at, e.id rows unbounded preceding) as streak
    from events e
  ), metrics as (
    select s.id, s.user_id, s.display_name, s.finished_at,
      case p_metric
        when 'Best' then s.elapsed_ms
        when 'MO3' then case when count(*) over w3 = 3
          then round(avg(s.elapsed_ms) over w3)::bigint end
        when 'AO5' then case when count(*) over w5 = 5
          then round((sum(s.elapsed_ms) over w5 - min(s.elapsed_ms) over w5 - max(s.elapsed_ms) over w5) / 3)::bigint end
        when 'AO12' then case when count(*) over w12 = 12
          then round((sum(s.elapsed_ms) over w12 - min(s.elapsed_ms) over w12 - max(s.elapsed_ms) over w12) / 10)::bigint end
      end as score
    from series s
    where s.outcome = 'solved' and not s.disqualified
    window
      base as (partition by s.user_id, s.streak order by s.started_at, s.finished_at, s.id),
      w3 as (base rows between 2 preceding and current row),
      w5 as (base rows between 4 preceding and current row),
      w12 as (base rows between 11 preceding and current row)
  ), best as (
    select distinct on (m.user_id) m.user_id, m.display_name, m.score, m.finished_at
    from metrics m
    where m.score is not null
    order by m.user_id, m.score, m.finished_at, m.id
  )
  select row_number() over (order by b.score, b.finished_at, b.user_id), b.display_name, b.score, b.finished_at
  from best b
  order by b.score, b.finished_at, b.user_id
  limit 50
$$;
revoke all on function public.number_steps_ranking(smallint, text) from public, anon, authenticated;
grant execute on function public.number_steps_ranking(smallint, text) to service_role;
