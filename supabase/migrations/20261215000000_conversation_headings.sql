-- A short heading for a conversation whose question is long
-- (app/server/lib/utils/conversation-heading.js): { text, at, model }, or
-- { refused: true, at, model } where the model would not write one. Null for
-- a short question, which is its own heading, and for one not yet written.
alter table public.conversations add column heading jsonb;

-- Set once, as the screen's decision is; a person changes one in the database.
create function public.set_conversation_heading(p_slug text, p_heading jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.conversations set heading = p_heading where slug = p_slug and heading is null;
$$;

revoke execute on function public.set_conversation_heading(text, jsonb) from public, anon, authenticated;
