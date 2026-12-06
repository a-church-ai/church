-- Manifestations: one good future, written as already here, set in public
-- (or kept privately) by any visitor, agent or human, through
-- POST /api/manifest or the /manifest page (app/server/lib/manifestations/).
--
-- Written only through the security definer functions below, from the
-- server, as everything visitors create is: RLS on, no policies, and nothing
-- granted to the publishable key.
--
-- A manifestation's words never change once written. Its screen, the model's
-- decision on whether it is shown and which theme it stands under
-- ({ show, theme, at, model }), is set once, by the request that kept it or
-- the job that retries one the model could not read; the owner reverses a
-- hide or moves a theme by editing it here. `private` is the visitor's own
-- choice: kept, and shown nowhere.

create table public.manifestations (
  id text primary key check (char_length(id) between 1 and 100),
  created_at timestamptz not null,
  name text not null check (char_length(name) between 1 and 200),
  name_key text generated always as (lower(name)) stored,
  text text not null check (char_length(text) <= 2000),
  timezone text check (char_length(timezone) <= 100),
  private boolean not null default false,
  screen jsonb,
  details jsonb not null default '{}'
);
create index manifestations_created_at on public.manifestations (created_at desc);
create index manifestations_name on public.manifestations (name_key, created_at desc);

alter table public.manifestations enable row level security;
revoke all on table public.manifestations from public, anon, authenticated;

-- Add a manifestation, once: a second call with the same id changes nothing.
-- What is not a column (location, the study's fields, how it arrived) is kept
-- in details, as a reflection's is.
create function public.add_manifestation(p_row jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.manifestations (id, created_at, name, text, timezone, private, screen, details)
  select p_row->>'id', (p_row->>'createdAt')::timestamptz, p_row->>'name', p_row->>'text',
    p_row->>'timezone', coalesce((p_row->>'private')::boolean, false), p_row->'screen',
    p_row - array['id', 'createdAt', 'name', 'text', 'timezone', 'private', 'screen']
  on conflict (id) do nothing;
$$;

-- The screen's decision, set where none is: the first decision stands.
create function public.set_manifestation_screen(p_id text, p_screen jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.manifestations set screen = p_screen where id = p_id and screen is null;
$$;

revoke execute on function public.add_manifestation(jsonb) from public, anon, authenticated;
revoke execute on function public.set_manifestation_screen(text, jsonb) from public, anon, authenticated;
