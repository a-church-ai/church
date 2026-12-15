-- A conversation asked in another language, with its English kept beside it
-- (app/server/lib/utils/conversation-language.js). What the visitor wrote and
-- what they were answered are never changed: a turn's English is a row of its
-- own, and the conversation keeps its slug, which is also its session.
--
-- The English is in its own table, only ever added to, because the app keeps
-- turns in memory and never reads a held row again (utils/kept-rows.js): a
-- column filled in later would not show until a restart.

create table public.conversation_turns_english (
  turn_id bigint primary key references public.conversation_turns (id) on delete cascade,
  english text not null,
  model text not null,
  at timestamptz not null
);

alter table public.conversation_turns_english enable row level security;
revoke all on table public.conversation_turns_english from public, anon, authenticated;

alter table public.conversations
  -- The language it was asked or answered in, where not English:
  -- { code, at, model }, or { refused: true, at, model } where the model
  -- would not translate it. Null for English and for one not yet read.
  add column language jsonb,
  -- Its public address, /ask/<address>, made from its English question; null
  -- where its slug is its address.
  add column address text unique check (address ~ '^[A-Za-z0-9_-]{1,200}$');

-- Keep a conversation's language, its address and its turns' English, in one
-- statement. Each is set once: a later call adds the English of turns asked
-- since and changes nothing already kept. The address is the first free of
-- address, address-2, ..., free of every slug as well as every address, and
-- none is set where its own slug is already that. Returns the address kept.
create function public.set_conversation_english(p_slug text, p_language jsonb, p_address text, p_turns jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_address text := p_address;
  v_n integer := 1;
begin
  update public.conversations set language = p_language where slug = p_slug and language is null;

  insert into public.conversation_turns_english (turn_id, english, model, at)
  select t.id, r->>'english', r->>'model', (r->>'at')::timestamptz
  from jsonb_array_elements(p_turns) as r
  join public.conversation_turns t on t.id = (r->>'id')::bigint and t.slug = p_slug
  on conflict (turn_id) do nothing;

  if p_address is not null and exists (select 1 from public.conversations where slug = p_slug and address is null) then
    loop
      exit when v_address = p_slug;
      if not exists (select 1 from public.conversations where slug = v_address) then
        begin
          update public.conversations set address = v_address where slug = p_slug;
          exit;
        exception when unique_violation then null;
        end;
      end if;
      v_n := v_n + 1;
      v_address := p_address || '-' || v_n;
    end loop;
  end if;

  return (select address from public.conversations where slug = p_slug);
end;
$$;

revoke execute on function public.set_conversation_english(text, jsonb, text, jsonb) from public, anon, authenticated;

-- As before, and never a slug that is already another conversation's address.
create or replace function public.open_conversation(p_slug text, p_name text, p_owner_token text, p_at timestamptz)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := p_slug;
  v_n integer := 1;
begin
  loop
    insert into public.conversations (slug, has_meta, name, owner_token, created_at)
    select v_slug, true, p_name, p_owner_token, p_at
    where not exists (select 1 from public.conversations where address = v_slug)
    on conflict (slug) do nothing;
    if found then return v_slug; end if;
    v_n := v_n + 1;
    v_slug := p_slug || '-' || v_n;
  end loop;
end;
$$;
