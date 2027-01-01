alter table public.number_steps_events
  add column puzzle_seed text,
  alter column puzzle_index drop not null,
  add constraint number_steps_events_puzzle_identity_check check (
    (puzzle_seed is null and puzzle_index is not null)
    or (bank_version = 2 and puzzle_seed is not null and puzzle_seed ~ '^[A-Z0-9]{1,6}$' and puzzle_index is null)
  );
