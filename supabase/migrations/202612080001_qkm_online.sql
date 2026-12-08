-- QKM login and leaderboard. Run once in the intended Supabase project.
-- Only the Edge Function (service_role) may create attempts or write scores.
begin;
create table if not exists public.qkm_profiles(
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check(char_length(display_name) between 1 and 40),
  updated_at timestamptz not null default now()
);
create table if not exists public.qkm_attempts(
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  seed text not null unique, board_size int not null check(board_size between 3 and 8),
  difficulty int not null check(difficulty between 0 and 3),net_styles int[] not null,
  generator_version text not null default 'surface-bands-3', source text not null default 'random' check(source='random'),
  state text not null default 'created' check(state in('created','active','paused','completed','abandoned')),
  created_at timestamptz not null default clock_timestamp(),expires_at timestamptz not null default clock_timestamp()+interval '7 days',
  started_at timestamptz,segment_started_at timestamptz,active_ms bigint not null default 0,
  used_answer boolean not null default false,check_errors int not null default 0,
  expected_cells int[],blueprint_hash text,layout int,completed_at timestamptz
);
create index if not exists qkm_attempts_owner_created on public.qkm_attempts(user_id,created_at desc);
create table if not exists public.qkm_scores(
  attempt_id uuid primary key references public.qkm_attempts(id),user_id uuid not null references auth.users(id) on delete cascade,
  board_size int not null,difficulty int not null,generator_version text not null,
  duration_ms bigint not null check(duration_ms>=0),completed_at timestamptz not null default clock_timestamp()
);
create index if not exists qkm_scores_category_time on public.qkm_scores(board_size,difficulty,duration_ms,completed_at);
alter table public.qkm_profiles enable row level security;
alter table public.qkm_attempts enable row level security;
alter table public.qkm_scores enable row level security;
revoke all on public.qkm_profiles,public.qkm_attempts,public.qkm_scores from anon,authenticated;
grant select on public.qkm_profiles,public.qkm_scores to anon,authenticated;
grant all on public.qkm_profiles,public.qkm_attempts,public.qkm_scores to service_role;
do $$ begin
if not exists(select 1 from pg_policies where schemaname='public' and tablename='qkm_profiles' and policyname='qkm_public_names') then
 create policy qkm_public_names on public.qkm_profiles for select to anon,authenticated using(true);
end if;
if not exists(select 1 from pg_policies where schemaname='public' and tablename='qkm_scores' and policyname='qkm_public_scores') then
 create policy qkm_public_scores on public.qkm_scores for select to anon,authenticated using(true);
end if;
end $$;
create or replace view public.qkm_leaderboard with(security_invoker=true) as
select row_number() over(partition by board_size,difficulty order by duration_ms,completed_at,user_id) as rank,
 b.user_id,p.display_name,b.board_size,b.difficulty,b.duration_ms,b.completed_at
from (select distinct on(user_id,board_size,difficulty) user_id,board_size,difficulty,duration_ms,completed_at
 from public.qkm_scores order by user_id,board_size,difficulty,duration_ms,completed_at) b
join public.qkm_profiles p using(user_id);
grant select on public.qkm_leaderboard to anon,authenticated;

create or replace function public.qkm_start_attempt(p_user uuid,p_seed text,p_n int,p_d int,p_nets int[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.qkm_attempts;
begin
 if p_n not between 3 and 8 or p_d not between 0 and 3 or cardinality(p_nets) not between 1 and 11
 or exists(select 1 from unnest(p_nets) n where n not between 1 and 11)
 or cardinality(p_nets)<>(select count(distinct n) from unnest(p_nets)n) then raise exception '题目设置无效';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
 if (select count(*) from public.qkm_attempts where user_id=p_user and created_at>clock_timestamp()-interval '10 minutes')>=30 then raise exception '开始挑战过于频繁，请稍后再试';end if;
 update public.qkm_attempts set state='abandoned',segment_started_at=null where user_id=p_user and state in('created','active','paused');
 insert into public.qkm_attempts(user_id,seed,board_size,difficulty,net_styles) values(p_user,p_seed,p_n,p_d,p_nets) returning * into a;
 return jsonb_build_object('id',a.id,'seed',a.seed,'n',a.board_size,'d',a.difficulty,'nets',a.net_styles,'g',a.generator_version);
end $$;

create or replace function public.qkm_control_attempt(p_user uuid,p_id uuid,p_action text,p_hash text default null,p_expected int[] default null,p_layout int default null,p_cells int[] default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.qkm_attempts;stamp timestamptz:=clock_timestamp();duration bigint;wrong_count int;missing_count int;
begin
 select * into a from public.qkm_attempts where id=p_id and user_id=p_user for update;
 if not found then raise exception '挑战不存在或不属于当前用户';end if;
 if a.expires_at<stamp then raise exception '挑战已过期';end if;
 if p_action='state' then return jsonb_build_object('state',a.state,'eligible',not a.used_answer and a.check_errors=0,'elapsed_ms',a.active_ms+case when a.segment_started_at is not null then greatest(0,floor(extract(epoch from(stamp-a.segment_started_at))*1000))::bigint else 0 end);end if;
 if p_action='abandon' then
  if a.state<>'completed' then update public.qkm_attempts set state='abandoned',segment_started_at=null where id=a.id;end if;
  return jsonb_build_object('state','abandoned','eligible',false);
 end if;
 if p_action='ready' then
  if a.state in('active','paused') and a.blueprint_hash=p_hash then return jsonb_build_object('state',a.state,'eligible',not a.used_answer and a.check_errors=0);end if;
  if a.state<>'created' or p_hash is null or p_expected is null or cardinality(p_expected)<1 or p_layout is null or not(p_layout=any(a.net_styles)) then raise exception '挑战不能重复提交题面';end if;
  update public.qkm_attempts set expected_cells=p_expected,blueprint_hash=p_hash,layout=p_layout,state='active',started_at=stamp,segment_started_at=stamp where id=a.id;
  return jsonb_build_object('state','active','eligible',true);
 end if;
 if p_action='submit' and a.state='completed' then
  select duration_ms into duration from public.qkm_scores where attempt_id=a.id;
  return jsonb_build_object('state','completed','accepted',true,'duration_ms',duration);
 end if;
 if a.state not in('active','paused') then raise exception '挑战尚未开始或已结束';end if;
 if p_action='pause' then
  if a.state='active' then
   duration:=a.active_ms+greatest(0,floor(extract(epoch from(stamp-a.segment_started_at))*1000))::bigint;
   update public.qkm_attempts set active_ms=duration,segment_started_at=null,state='paused' where id=a.id;
  end if;
  return jsonb_build_object('state','paused','eligible',not a.used_answer and a.check_errors=0);
 elsif p_action='resume' then
  if a.state='paused' then update public.qkm_attempts set segment_started_at=stamp,state='active' where id=a.id;end if;
  return jsonb_build_object('state','active','eligible',not a.used_answer and a.check_errors=0);
 elsif p_action='answer' then
  update public.qkm_attempts set used_answer=true where id=a.id;
  return jsonb_build_object('eligible',false);
 elsif p_action in('check','submit') then
  if a.state<>'active' then raise exception '请先继续挑战';end if;
  if p_cells is null then raise exception '缺少绘制数据';end if;
  select count(*) into wrong_count from unnest(p_cells)c where not(c=any(a.expected_cells));
  select count(*) into missing_count from unnest(a.expected_cells)c where not(c=any(p_cells));
  if p_action='check' then
   if wrong_count>0 then update public.qkm_attempts set check_errors=check_errors+1 where id=a.id;end if;
   return jsonb_build_object('wrong',wrong_count,'missing',case when wrong_count=0 then missing_count else null end,'eligible',not a.used_answer and a.check_errors=0 and wrong_count=0);
  end if;
  if a.source<>'random' or a.used_answer or a.check_errors>0 or wrong_count>0 or missing_count>0 then raise exception '仅随机题的完美解答可上传';end if;
  duration:=a.active_ms+greatest(0,floor(extract(epoch from(stamp-a.segment_started_at))*1000))::bigint;
  if duration<=0 or duration>604800000 then raise exception '挑战用时无效';end if;
  insert into public.qkm_scores(attempt_id,user_id,board_size,difficulty,generator_version,duration_ms,completed_at)
   values(a.id,a.user_id,a.board_size,a.difficulty,a.generator_version,duration,stamp);
  update public.qkm_attempts set state='completed',active_ms=duration,segment_started_at=null,completed_at=stamp where id=a.id;
  return jsonb_build_object('state','completed','accepted',true,'duration_ms',duration);
 end if;
 raise exception '未知挑战操作';
end $$;
revoke all on function public.qkm_start_attempt(uuid,text,int,int,int[]) from public,anon,authenticated;
revoke all on function public.qkm_control_attempt(uuid,uuid,text,text,int[],int,int[]) from public,anon,authenticated;
grant execute on function public.qkm_start_attempt(uuid,text,int,int,int[]) to service_role;
grant execute on function public.qkm_control_attempt(uuid,uuid,text,text,int[],int,int[]) to service_role;
commit;
