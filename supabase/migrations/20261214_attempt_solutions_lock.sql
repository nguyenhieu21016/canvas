-- Allow teachers/admins to temporarily lock detailed solutions for a specific student attempt
alter table public.attempts
add column if not exists solutions_locked boolean not null default false;

create or replace function public.set_attempt_solutions_locked(
  p_attempt_id uuid,
  p_locked boolean
)
returns public.attempts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempt public.attempts%rowtype;
begin
  select * into v_attempt
  from public.attempts
  where id = p_attempt_id;

  if not found then
    raise exception 'Attempt not found' using errcode = 'P0002';
  end if;

  if not public.can_manage_assignment(v_attempt.assignment_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  update public.attempts
  set solutions_locked = coalesce(p_locked, false)
  where id = p_attempt_id
  returning * into v_attempt;

  return v_attempt;
end;
$$;

grant execute on function public.set_attempt_solutions_locked(uuid, boolean) to authenticated;
