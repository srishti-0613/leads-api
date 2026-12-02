-- Leads API schema
-- Run this once in the Supabase SQL editor (or with `supabase db push`).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- leads: one row per enquiry
-- ---------------------------------------------------------------------------
create table if not exists public.leads (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 120),
  -- Always stored normalised as E.164 (+1XXXXXXXXXX) so duplicates can be detected.
  phone        text not null check (phone ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  email        text check (email is null or (char_length(email) <= 254 and email = lower(email))),
  source       text not null check (source in ('website', 'instagram', 'facebook', 'phone', 'referral')),
  budget       numeric(12, 2) check (budget is null or budget > 0),
  looking_for  text check (looking_for is null or char_length(looking_for) <= 1000),
  status       text not null default 'new'
               check (status in ('new', 'contacted', 'qualified', 'closed_won', 'closed_lost')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- A person can only have ONE open lead at a time (matched on normalised phone).
-- This is the database-level guarantee behind the API's duplicate handling, and it
-- also protects against two identical form submissions arriving at the same moment.
-- Closed leads are excluded so a past client who comes back can start a fresh lead.
create unique index if not exists leads_one_open_lead_per_phone
  on public.leads (phone)
  where status not in ('closed_won', 'closed_lost');

-- Indexes that back keyset pagination (newest first) with and without filters.
create index if not exists leads_created_idx        on public.leads (created_at desc, id desc);
create index if not exists leads_status_created_idx on public.leads (status, created_at desc, id desc);
create index if not exists leads_source_created_idx on public.leads (source, created_at desc, id desc);

-- ---------------------------------------------------------------------------
-- lead_notes: append-only activity log per lead
-- ---------------------------------------------------------------------------
create table if not exists public.lead_notes (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads (id) on delete cascade,
  kind        text not null default 'note' check (kind in ('note', 'status_change', 'resubmission')),
  body        text not null check (char_length(body) between 1 and 2000),
  author      text check (author is null or char_length(author) <= 120),
  created_at  timestamptz not null default now()
);

create index if not exists lead_notes_lead_idx on public.lead_notes (lead_id, created_at);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Keep updated_at current on every update.
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists leads_set_updated_at on public.leads;
create trigger leads_set_updated_at
  before update on public.leads
  for each row execute function public.set_updated_at();

-- Adding a note counts as activity on the lead, so bump the lead's updated_at.
create or replace function public.touch_lead_on_note() returns trigger
language plpgsql as $$
begin
  update public.leads set updated_at = now() where id = new.lead_id;
  return new;
end;
$$;

drop trigger if exists lead_notes_touch_lead on public.lead_notes;
create trigger lead_notes_touch_lead
  after insert on public.lead_notes
  for each row execute function public.touch_lead_on_note();

-- Defence in depth: the API validates status transitions, but the database refuses
-- illegal ones too, so a bug or a manual edit cannot move a lead backwards.
--   new        -> contacted | qualified | closed_won | closed_lost
--   contacted  -> qualified | closed_won | closed_lost
--   qualified  -> closed_won | closed_lost
--   closed_*   -> (terminal)
create or replace function public.enforce_lead_status_transition() returns trigger
language plpgsql as $$
begin
  if new.status = old.status then
    return new;
  end if;

  if (old.status = 'new'       and new.status in ('contacted', 'qualified', 'closed_won', 'closed_lost'))
  or (old.status = 'contacted' and new.status in ('qualified', 'closed_won', 'closed_lost'))
  or (old.status = 'qualified' and new.status in ('closed_won', 'closed_lost')) then
    return new;
  end if;

  raise exception 'Illegal lead status transition: % -> %', old.status, new.status
    using errcode = 'check_violation';
end;
$$;

drop trigger if exists leads_enforce_status_transition on public.leads;
create trigger leads_enforce_status_transition
  before update of status on public.leads
  for each row execute function public.enforce_lead_status_transition();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
-- The API talks to Supabase with the server-only service-role key, which bypasses
-- RLS. RLS is enabled with NO policies, so the public anon key (and any logged-in
-- Supabase user) can read or write nothing, even if that key leaks.
alter table public.leads      enable row level security;
alter table public.lead_notes enable row level security;

revoke all on public.leads      from anon, authenticated;
revoke all on public.lead_notes from anon, authenticated;

-- The API's server-only key (service_role) needs full access. Granted explicitly so this
-- works even on projects created with "automatically expose new tables" turned off.
grant usage on schema public to service_role;
grant all on public.leads      to service_role;
grant all on public.lead_notes to service_role;
