begin;

create function public.mosaic_best_times(p_mode text, p_format text, p_board_size integer, p_option_size integer)
returns table (display_name text, duration_ms integer, completed_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select coalesce(p.display_name, '玩家'), s.duration_ms, s.completed_at
  from public.mosaic_scores s
  left join public.qkm_profiles p on p.user_id = s.user_id
  where s.mode = p_mode and s.format = p_format and s.board_size = p_board_size and s.option_size = p_option_size
  order by s.duration_ms, s.completed_at, s.user_id
  limit 50;
$$;

create or replace function public.mosaic_leaderboard(p_mode text, p_format text, p_board_size integer, p_option_size integer)
returns table (display_name text, duration_ms integer)
language sql stable security invoker set search_path = '' as $$
  select display_name, duration_ms from public.mosaic_best_times(p_mode, p_format, p_board_size, p_option_size);
$$;

revoke all on function public.mosaic_best_times(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.mosaic_best_times(text, text, integer, integer) to service_role;

commit;
