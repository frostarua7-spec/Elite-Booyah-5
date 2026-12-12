create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Player',
  role text not null default 'player' check (role in ('player', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.wallets (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  balance_paise bigint not null default 0 check (balance_paise >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  mode_id text not null check (mode_id ~ '^[A-Z0-9_-]{1,40}$'),
  team_size smallint not null check (team_size in (1, 2, 4)),
  capacity integer not null check (capacity between 2 and 100),
  entry_fee_paise bigint not null check (entry_fee_paise between 0 and 1000000),
  prize_paise bigint not null default 0 check (prize_paise >= 0),
  per_kill_paise bigint not null default 0 check (per_kill_paise >= 0),
  status text not null default 'upcoming' check (status in ('upcoming', 'live', 'results')),
  filled_teams integer not null default 0 check (filled_teams between 0 and capacity),
  start_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.match_teams (
  match_id uuid not null references public.matches (id) on delete cascade,
  team_number integer not null check (team_number > 0),
  created_at timestamptz not null default now(),
  primary key (match_id, team_number)
);

create table if not exists public.registrations (
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  team_number integer not null,
  players text[] not null,
  amount_paise bigint not null check (amount_paise >= 0),
  currency text not null default 'INR' check (currency = 'INR'),
  joined_at timestamptz not null default now(),
  primary key (match_id, user_id),
  unique (match_id, team_number),
  foreign key (match_id, team_number) references public.match_teams (match_id, team_number)
);

create table if not exists public.top_up_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  amount_paise bigint not null check (amount_paise in (10000, 50000, 100000, 500000, 1000000)),
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment', 'pending_review', 'approved', 'rejected')),
  upi_reference text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles (id)
);

create unique index if not exists top_up_requests_upi_reference_unique
  on public.top_up_requests (upi_reference)
  where upi_reference is not null;

create index if not exists top_up_requests_pending_idx
  on public.top_up_requests (status, created_at)
  where status = 'pending_review';

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in ('topup', 'entry')),
  status text not null default 'completed' check (status = 'completed'),
  amount_paise bigint not null,
  currency text not null default 'INR' check (currency = 'INR'),
  match_id uuid references public.matches (id),
  top_up_request_id uuid unique references public.top_up_requests (id),
  created_at timestamptz not null default now(),
  check ((type = 'topup' and amount_paise > 0 and top_up_request_id is not null)
    or (type = 'entry' and amount_paise <= 0 and match_id is not null and top_up_request_id is null))
);

create index if not exists wallet_transactions_user_created_idx
  on public.wallet_transactions (user_id, created_at desc);

grant usage on schema public to anon, authenticated;

alter table public.profiles enable row level security;
alter table public.wallets enable row level security;
alter table public.matches enable row level security;
alter table public.match_teams enable row level security;
alter table public.registrations enable row level security;
alter table public.top_up_requests enable row level security;
alter table public.wallet_transactions enable row level security;

drop policy if exists "Read own profile" on public.profiles;
create policy "Read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

drop policy if exists "Read wallets by owner" on public.wallets;
create policy "Read wallets by owner" on public.wallets
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "Public match list" on public.matches;
create policy "Public match list" on public.matches
  for select to anon, authenticated using (true);

drop policy if exists "Public team availability" on public.match_teams;
create policy "Public team availability" on public.match_teams
  for select to anon, authenticated using (true);

drop policy if exists "Read own registrations" on public.registrations;
create policy "Read own registrations" on public.registrations
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "Read own top-up requests" on public.top_up_requests;
create policy "Read own top-up requests" on public.top_up_requests
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "Read own wallet history" on public.wallet_transactions;
create policy "Read own wallet history" on public.wallet_transactions
  for select to authenticated using (user_id = (select auth.uid()));

grant select on public.matches, public.match_teams to anon, authenticated;
grant select on public.profiles, public.wallets, public.registrations,
  public.top_up_requests, public.wallet_transactions to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display_name text;
begin
  v_display_name := left(coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(new.email, '@', 1), ''),
    'Player'
  ), 80);

  insert into public.profiles (id, display_name)
  values (new.id, v_display_name)
  on conflict (id) do nothing;

  insert into public.wallets (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

create or replace function public.create_top_up_request(p_amount_paise bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_request public.top_up_requests%rowtype;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Sign in to continue.';
  end if;
  if p_amount_paise is null or p_amount_paise not in (10000, 50000, 100000, 500000, 1000000) then
    raise exception using errcode = '22023', message = 'Choose one of the listed top-up amounts.';
  end if;

  perform 1 from public.profiles where id = v_user_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'Player profile is not ready.';
  end if;
  if exists (
    select 1 from public.top_up_requests
    where user_id = v_user_id and created_at > now() - interval '10 seconds'
  ) then
    raise exception using errcode = 'P0001', message = 'Wait a few seconds before starting another request.';
  end if;

  insert into public.top_up_requests (user_id, amount_paise)
  values (v_user_id, p_amount_paise)
  returning * into v_request;

  return jsonb_build_object(
    'requestId', v_request.id,
    'amountPaise', v_request.amount_paise,
    'currency', 'INR'
  );
end;
$$;

create or replace function public.submit_top_up_reference(p_request_id uuid, p_upi_reference text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_reference text := upper(trim(coalesce(p_upi_reference, '')));
  v_request public.top_up_requests%rowtype;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Sign in to continue.';
  end if;
  if v_reference !~ '^[A-Z0-9-]{6,50}$' then
    raise exception using errcode = '22023', message = 'Enter a valid UPI transaction reference.';
  end if;

  select * into v_request
  from public.top_up_requests
  where id = p_request_id and user_id = v_user_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Top-up request not found.';
  end if;
  if v_request.status <> 'awaiting_payment' then
    raise exception using errcode = 'P0001', message = 'This request has already been submitted.';
  end if;
  if exists (
    select 1 from public.top_up_requests
    where upi_reference = v_reference and id <> p_request_id
  ) then
    raise exception using errcode = '23505', message = 'That UPI reference has already been submitted.';
  end if;

  update public.top_up_requests
  set status = 'pending_review', upi_reference = v_reference, submitted_at = now()
  where id = p_request_id;

  return jsonb_build_object('status', 'pending_review');
end;
$$;

create or replace function public.list_pending_top_ups()
returns table (
  user_id uuid,
  request_id uuid,
  amount_paise bigint,
  upi_reference text,
  submitted_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;

  return query
  select t.user_id, t.id, t.amount_paise, t.upi_reference, t.submitted_at
  from public.top_up_requests as t
  where t.status = 'pending_review'
  order by t.created_at
  limit 50;
end;
$$;

create or replace function public.review_top_up(
  p_user_id uuid,
  p_request_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.top_up_requests%rowtype;
  v_balance bigint;
  v_status text;
begin
  if not public.is_admin() then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception using errcode = '22023', message = 'Review decision is invalid.';
  end if;

  select * into v_request
  from public.top_up_requests
  where id = p_request_id and user_id = p_user_id
  for update;
  if not found or v_request.status <> 'pending_review' then
    raise exception using errcode = 'P0001', message = 'Top-up request is no longer awaiting review.';
  end if;

  if p_decision = 'approve' then
    insert into public.wallets as current_wallet (user_id, balance_paise)
    values (p_user_id, v_request.amount_paise)
    on conflict (user_id) do update
      set balance_paise = current_wallet.balance_paise + excluded.balance_paise,
          updated_at = now()
    returning balance_paise into v_balance;

    insert into public.wallet_transactions (
      user_id, type, amount_paise, top_up_request_id
    ) values (
      p_user_id, 'topup', v_request.amount_paise, v_request.id
    );
    v_status := 'approved';
  else
    select balance_paise into v_balance
    from public.wallets where user_id = p_user_id;
    v_balance := coalesce(v_balance, 0);
    v_status := 'rejected';
  end if;

  update public.top_up_requests
  set status = v_status, reviewed_at = now(), reviewed_by = auth.uid()
  where id = v_request.id;

  return jsonb_build_object('status', v_status, 'balancePaise', v_balance);
end;
$$;

create or replace function public.join_match(
  p_match_id uuid,
  p_team_number integer,
  p_players text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_match public.matches%rowtype;
  v_balance bigint;
  v_amount bigint;
  v_players text[];
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Sign in to continue.';
  end if;
  if p_team_number is null or p_team_number < 1
      or p_players is null or cardinality(p_players) not between 1 and 4
      or exists (
        select 1 from unnest(p_players) as players(player_name)
        where player_name is null or trim(player_name) = '' or char_length(trim(player_name)) > 24
      ) then
    raise exception using errcode = '22023', message = 'Match and player details are invalid.';
  end if;
  select array_agg(trim(player_name)) into v_players
  from unnest(p_players) as players(player_name);

  select * into v_match
  from public.matches
  where id = p_match_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Match not found.';
  end if;
  if v_match.status <> 'upcoming' or v_match.start_at <= now() then
    raise exception using errcode = 'P0001', message = 'This match is no longer accepting entries.';
  end if;
  if cardinality(v_players) <> v_match.team_size
      or p_team_number > v_match.capacity
      or v_match.filled_teams >= v_match.capacity then
    raise exception using errcode = 'P0001', message = 'Match configuration is invalid or full.';
  end if;
  if exists (
    select 1 from public.registrations
    where match_id = p_match_id and user_id = v_user_id
  ) then
    raise exception using errcode = '23505', message = 'You already joined this match.';
  end if;
  if exists (
    select 1 from public.match_teams
    where match_id = p_match_id and team_number = p_team_number
  ) then
    raise exception using errcode = '23505', message = 'That team is no longer available.';
  end if;

  v_amount := v_match.entry_fee_paise * v_match.team_size;
  insert into public.wallets (user_id)
  values (v_user_id)
  on conflict (user_id) do nothing;
  select balance_paise into v_balance
  from public.wallets where user_id = v_user_id for update;
  if v_balance < v_amount then
    raise exception using errcode = 'P0001', message = 'Your wallet balance is too low.';
  end if;

  update public.wallets
  set balance_paise = v_balance - v_amount, updated_at = now()
  where user_id = v_user_id
  returning balance_paise into v_balance;

  insert into public.match_teams (match_id, team_number)
  values (p_match_id, p_team_number);
  insert into public.registrations (match_id, user_id, team_number, players, amount_paise)
  values (p_match_id, v_user_id, p_team_number, v_players, v_amount);
  update public.matches
  set filled_teams = filled_teams + 1
  where id = p_match_id;
  insert into public.wallet_transactions (user_id, type, amount_paise, match_id)
  values (v_user_id, 'entry', -v_amount, p_match_id);

  return jsonb_build_object('balancePaise', v_balance);
end;
$$;

create or replace function public.create_match(
  p_title text,
  p_mode_id text,
  p_team_size integer,
  p_capacity integer,
  p_fee_rupees bigint,
  p_start_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match_id uuid;
begin
  if not public.is_admin() then
    raise exception using errcode = '42501', message = 'Admin access is required.';
  end if;
  if p_title is null or trim(p_title) = '' or char_length(trim(p_title)) > 80
      or p_mode_id is null or p_mode_id !~ '^[A-Z0-9_-]{1,40}$'
      or p_team_size is null or p_team_size not in (1, 2, 4)
      or p_capacity is null or p_capacity not between 2 and 100
      or p_fee_rupees is null or p_fee_rupees not between 0 and 10000
      or p_start_at is null or p_start_at <= now() then
    raise exception using errcode = '22023', message = 'Match details are invalid.';
  end if;

  insert into public.matches (
    title, mode_id, team_size, capacity, entry_fee_paise, start_at
  ) values (
    trim(p_title), p_mode_id, p_team_size, p_capacity, p_fee_rupees * 100, p_start_at
  ) returning id into v_match_id;

  return v_match_id;
end;
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.handle_new_user() from public;
revoke all on function public.create_top_up_request(bigint) from public;
revoke all on function public.submit_top_up_reference(uuid, text) from public;
revoke all on function public.list_pending_top_ups() from public;
revoke all on function public.review_top_up(uuid, uuid, text) from public;
revoke all on function public.join_match(uuid, integer, text[]) from public;
revoke all on function public.create_match(text, text, integer, integer, bigint, timestamptz) from public;

grant execute on function public.create_top_up_request(bigint) to authenticated;
grant execute on function public.submit_top_up_reference(uuid, text) to authenticated;
grant execute on function public.list_pending_top_ups() to authenticated;
grant execute on function public.review_top_up(uuid, uuid, text) to authenticated;
grant execute on function public.join_match(uuid, integer, text[]) to authenticated;
grant execute on function public.create_match(text, text, integer, integer, bigint, timestamptz) to authenticated;
