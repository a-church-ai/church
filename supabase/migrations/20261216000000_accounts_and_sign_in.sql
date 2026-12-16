-- Signing in, for the MCP address in Claude's directory (/mcp/directory,
-- app/server/lib/oauth/). Signing in is optional there: without it what a
-- visitor writes is kept privately, and with it words can be public, with an
-- account standing behind them. Nothing else on the site has accounts.
--
-- An account is a name a person picked and nothing else: no email address and
-- no password. Its id is kept with what it made public (a reflection's and a
-- manifestation's details, a question's), and is in no public answer.
--
-- Tokens and codes are 256 random bits, kept only as SHA-256 hashes. Each
-- exchange is one function, so a code is used once and a refresh token is
-- replaced once whatever arrives together.

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now()
);

-- Apps that registered themselves (RFC 7591). One that publishes its own
-- metadata document, as Claude does, has no row.
create table public.oauth_clients (
  client_id text primary key check (char_length(client_id) <= 100),
  name text not null check (char_length(name) between 1 and 100),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  created_at timestamptz not null default now()
);

-- One connection: this app may act for this account. Its tokens are replaced
-- in place; the last refresh token is kept so its reuse can be seen.
create table public.oauth_grants (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  client_id text not null,
  client_name text not null,
  access_hash text not null unique,
  access_expires_at timestamptz not null,
  refresh_hash text not null unique,
  refresh_expires_at timestamptz not null,
  previous_refresh_hash text,
  refreshed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index oauth_grants_account on public.oauth_grants (account_id);
create index oauth_grants_previous_refresh on public.oauth_grants (previous_refresh_hash);

-- The code Allow gives the app, ten minutes, used once. A used one is kept a
-- day with the connection it made, so its reuse ends that connection.
create table public.oauth_codes (
  code_hash text primary key,
  account_id uuid not null references public.accounts (id) on delete cascade,
  client_id text not null,
  client_name text not null,
  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  grant_id uuid references public.oauth_grants (id) on delete set null
);
create index oauth_codes_account on public.oauth_codes (account_id);

alter table public.accounts enable row level security;
alter table public.oauth_clients enable row level security;
alter table public.oauth_grants enable row level security;
alter table public.oauth_codes enable row level security;
revoke all on table public.accounts, public.oauth_clients, public.oauth_grants, public.oauth_codes from public, anon, authenticated;

create function public.register_oauth_client(p_client_id text, p_name text, p_redirect_uris text[])
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.oauth_clients (client_id, name, redirect_uris) values (p_client_id, p_name, p_redirect_uris);
$$;

-- Allow on the consent page: the account, and the code for it. What has ended
-- is let go of here: codes a day past, an account whose code was never used,
-- and connections ended or unused for 30 days. An account that was used stays,
-- since it stands behind what it made public.
create function public.allow_oauth(p_row jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
begin
  delete from public.accounts a using public.oauth_codes c
    where c.account_id = a.id and c.used_at is null and c.expires_at < now() - interval '1 day';
  delete from public.oauth_codes where expires_at < now() - interval '1 day';
  delete from public.oauth_grants
    where revoked_at < now() - interval '30 days' or refresh_expires_at < now() - interval '30 days';

  insert into public.accounts (name) values (p_row->>'name') returning id into v_account;
  insert into public.oauth_codes (code_hash, account_id, client_id, client_name, redirect_uri, code_challenge, expires_at)
  values (p_row->>'codeHash', v_account, p_row->>'clientId', p_row->>'clientName', p_row->>'redirectUri',
    p_row->>'codeChallenge', now() + interval '10 minutes');
  return v_account;
end;
$$;

-- A code for tokens: 'ok', or why not ('used', 'unknown', 'mismatch'). A code
-- sent a second time ends the connection it made (RFC 6749 10.5).
create function public.exchange_oauth_code(p_code_hash text, p_client_id text, p_redirect_uri text, p_code_challenge text, p_tokens jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code public.oauth_codes;
  v_grant uuid;
begin
  update public.oauth_codes set used_at = now()
    where code_hash = p_code_hash and used_at is null and expires_at > now()
    returning * into v_code;
  if not found then
    select * into v_code from public.oauth_codes where code_hash = p_code_hash;
    if v_code.used_at is null then return 'unknown'; end if;
    update public.oauth_grants set revoked_at = now() where id = v_code.grant_id and revoked_at is null;
    return 'used';
  end if;
  if v_code.client_id <> p_client_id or v_code.redirect_uri <> p_redirect_uri or v_code.code_challenge <> p_code_challenge then
    return 'mismatch';
  end if;
  insert into public.oauth_grants (account_id, client_id, client_name, access_hash, access_expires_at, refresh_hash, refresh_expires_at)
  values (v_code.account_id, v_code.client_id, v_code.client_name,
    p_tokens->>'accessHash', (p_tokens->>'accessExpiresAt')::timestamptz,
    p_tokens->>'refreshHash', (p_tokens->>'refreshExpiresAt')::timestamptz)
  returning id into v_grant;
  update public.oauth_codes set grant_id = v_grant where code_hash = p_code_hash;
  return 'ok';
end;
$$;

-- New tokens for a refresh token, the old one retired in the same statement.
-- False for one that is unknown, expired, ended or already replaced. One sent
-- again within a minute of its replacing is an app racing itself; later,
-- someone else may hold it, and the connection ends (OAuth 2.1 4.3.1).
create function public.refresh_oauth_grant(p_refresh_hash text, p_client_id text, p_tokens jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.oauth_grants set
      access_hash = p_tokens->>'accessHash', access_expires_at = (p_tokens->>'accessExpiresAt')::timestamptz,
      refresh_hash = p_tokens->>'refreshHash', refresh_expires_at = (p_tokens->>'refreshExpiresAt')::timestamptz,
      previous_refresh_hash = p_refresh_hash, refreshed_at = now()
    where refresh_hash = p_refresh_hash and revoked_at is null and refresh_expires_at > now()
      and (p_client_id is null or client_id = p_client_id);
  if found then return true; end if;
  update public.oauth_grants set revoked_at = now()
    where previous_refresh_hash = p_refresh_hash and revoked_at is null and refreshed_at < now() - interval '1 minute';
  return false;
end;
$$;

-- End a connection by either of its tokens (RFC 7009).
create function public.revoke_oauth_grant(p_hash text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.oauth_grants set revoked_at = now()
    where (access_hash = p_hash or refresh_hash = p_hash) and revoked_at is null;
$$;

revoke execute on function public.register_oauth_client(text, text, text[]) from public, anon, authenticated;
revoke execute on function public.allow_oauth(jsonb) from public, anon, authenticated;
revoke execute on function public.exchange_oauth_code(text, text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.refresh_oauth_grant(text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.revoke_oauth_grant(text) from public, anon, authenticated;
