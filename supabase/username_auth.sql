-- Username registration and a private lookup for password login.
create schema if not exists qkm_private;
revoke all on schema qkm_private from public,anon,authenticated;
create table public.qkm_login_names (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null check(username ~ '^[A-Za-z0-9_一-鿿]{3,20}$'),
  username_key text generated always as (lower(username)) stored unique,
  created_at timestamptz not null default now()
);
alter table public.qkm_login_names enable row level security;
revoke all on public.qkm_login_names from public,anon,authenticated;
grant select on public.qkm_login_names to service_role;
create table public.qkm_login_limits (
  bucket text primary key,
  window_started timestamptz not null default clock_timestamp(),
  hits int not null default 1
);
alter table public.qkm_login_limits enable row level security;
create index qkm_login_limits_window on public.qkm_login_limits(window_started);
revoke all on public.qkm_login_limits from public,anon,authenticated;
grant all on public.qkm_login_limits to service_role;
create function qkm_private.reserve_signup_username() returns trigger language plpgsql
security definer set search_path='' as $$
declare name text;
begin
  if TG_TABLE_SCHEMA<>'auth' or TG_TABLE_NAME<>'users' or TG_OP<>'INSERT' then raise exception 'invalid trigger';end if;
  name:=btrim(new.raw_user_meta_data->>'username');
  if name is null then return new;end if;
  if name !~ '^[A-Za-z0-9_一-鿿]{3,20}$' then raise exception 'invalid username';end if;
  insert into public.qkm_login_names(user_id,username) values(new.id,name);
  insert into public.qkm_profiles(user_id,display_name) values(new.id,name);
  return new;
end $$;
revoke all on function qkm_private.reserve_signup_username() from public,anon,authenticated;
create trigger qkm_reserve_signup_username after insert on auth.users
for each row execute function qkm_private.reserve_signup_username();
create function public.qkm_login_gate(p_bucket text,p_max int) returns boolean language plpgsql
security invoker set search_path=pg_catalog,public as $$
declare count_hits int;
begin
  if p_bucket is null or length(p_bucket)>100 or p_max not in(10,60) then return false;end if;
  insert into public.qkm_login_limits(bucket) values(p_bucket)
  on conflict(bucket) do update set
    hits=case when qkm_login_limits.window_started<clock_timestamp()-interval '15 minutes' then 1 else qkm_login_limits.hits+1 end,
    window_started=case when qkm_login_limits.window_started<clock_timestamp()-interval '15 minutes' then clock_timestamp() else qkm_login_limits.window_started end
  returning hits into count_hits;
  delete from public.qkm_login_limits where window_started<clock_timestamp()-interval '1 day';
  return count_hits<=p_max;
end $$;
revoke all on function public.qkm_login_gate(text,int) from public,anon,authenticated;
grant execute on function public.qkm_login_gate(text,int) to service_role;
