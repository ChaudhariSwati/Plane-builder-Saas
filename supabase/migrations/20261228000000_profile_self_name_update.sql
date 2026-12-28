-- Allow authenticated users to update only their own display name (full_name)
-- without granting direct UPDATE access to role, active, or company_id on public.profiles.

create or replace function public.update_own_profile_name(p_full_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_full_name, ''));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 120 then
    raise exception 'Full name must be between 1 and 120 characters';
  end if;

  update public.profiles
  set full_name = v_name,
      updated_at = now()
  where id = auth.uid()
    and active = true;
end;
$$;

revoke all on function public.update_own_profile_name(text) from public, anon;
grant execute on function public.update_own_profile_name(text) to authenticated;
