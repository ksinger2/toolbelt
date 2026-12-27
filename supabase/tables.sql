-- Toolbelt's tables. They live in the shared Supabase project "hobby-map", so everything starts with toolbelt_.
-- Private: only the server function (service role) can touch them. No policies on purpose.
create type public.toolbelt_review_status as enum ('new', 'approved', 'declined');
create type public.toolbelt_feedback_kind as enum ('bug', 'idea', 'location', 'skill');
create type public.toolbelt_feedback_status as enum ('new', 'planned', 'done', 'declined');

create table public.toolbelt_app_settings (key text primary key, value text not null);
create table public.toolbelt_teacher_signups (
  id uuid primary key default gen_random_uuid(),
  token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  emailed_at timestamptz,
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 5 and 200),
  city text not null check (char_length(city) between 1 and 100),
  skills text[] not null,
  level text not null check (char_length(level) <= 20),
  how text[] not null check (cardinality(how) between 1 and 5),
  status public.toolbelt_review_status not null default 'new',
  other_skill text check (char_length(other_skill) between 1 and 100),
  constraint toolbelt_teacher_signups_skills_check check (cardinality(skills) <= 20 and (cardinality(skills) >= 1 or other_skill is not null))
);
create table public.toolbelt_organizations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  emailed_at timestamptz,
  status public.toolbelt_review_status not null default 'new',
  org text not null check (char_length(org) between 1 and 150),
  website text check (char_length(website) <= 300),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 5 and 200),
  city text not null check (char_length(city) between 1 and 100),
  skills text[] not null default '{}' check (cardinality(skills) <= 20),
  about text not null check (char_length(about) between 1 and 1000)
);
create table public.toolbelt_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  emailed_at timestamptz,
  done boolean not null default false,
  email text not null check (char_length(email) between 5 and 200),
  body text not null check (char_length(body) between 1 and 1000)
);
create table public.toolbelt_feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  emailed_at timestamptz,
  status public.toolbelt_feedback_status not null default 'new',
  kind public.toolbelt_feedback_kind not null,
  body text not null check (char_length(body) between 1 and 1000),
  email text check (char_length(email) between 5 and 200),
  device text check (char_length(device) <= 300)
);
-- One short-lived row per form attempt. The visitor's address is stored only as a scrambled code.
create table public.toolbelt_form_attempts (
  nonce text primary key,
  visitor text not null,
  at timestamptz not null default now()
);
create index toolbelt_form_attempts_visitor_at on public.toolbelt_form_attempts (visitor, at);
create index toolbelt_form_attempts_at on public.toolbelt_form_attempts (at);
create index toolbelt_teacher_signups_created_at on public.toolbelt_teacher_signups (created_at);
create index toolbelt_teacher_signups_unsent on public.toolbelt_teacher_signups (created_at) where emailed_at is null;
create index toolbelt_organizations_unsent on public.toolbelt_organizations (created_at) where emailed_at is null;
create index toolbelt_messages_unsent on public.toolbelt_messages (created_at) where emailed_at is null;
create index toolbelt_feedback_unsent on public.toolbelt_feedback (created_at) where emailed_at is null;

alter table public.toolbelt_app_settings enable row level security;
alter table public.toolbelt_teacher_signups enable row level security;
alter table public.toolbelt_organizations enable row level security;
alter table public.toolbelt_messages enable row level security;
alter table public.toolbelt_feedback enable row level security;
alter table public.toolbelt_form_attempts enable row level security;
revoke all on public.toolbelt_app_settings, public.toolbelt_teacher_signups, public.toolbelt_organizations, public.toolbelt_messages, public.toolbelt_feedback, public.toolbelt_form_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.toolbelt_app_settings, public.toolbelt_teacher_signups, public.toolbelt_organizations, public.toolbelt_messages, public.toolbelt_feedback, public.toolbelt_form_attempts to service_role;

-- Also erases attempts older than a day, so no timer is needed.
create function public.toolbelt_claim_attempt(p_visitor text, p_nonce text) returns text
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('toolbelt|' || p_visitor));
  delete from public.toolbelt_form_attempts where at < now() - interval '1 day';
  if (select count(*) from public.toolbelt_form_attempts where visitor = p_visitor and at > now() - interval '1 hour') >= 10 then
    return 'slow';
  end if;
  if (select count(*) from public.toolbelt_form_attempts where at > now() - interval '1 hour') >= 3000 then
    return 'busy';
  end if;
  insert into public.toolbelt_form_attempts (nonce, visitor) values (p_nonce, p_visitor) on conflict do nothing;
  if not found then return 'used'; end if;
  return 'ok';
end $$;

-- True at most once every 20 hours, however many callers ask at the same time.
create function public.toolbelt_claim_summary() returns boolean
language plpgsql set search_path = '' as $$
begin
  insert into public.toolbelt_app_settings (key, value) values ('last_summary', now()::text)
  on conflict (key) do update set value = excluded.value
  where public.toolbelt_app_settings.value::timestamptz < now() - interval '20 hours';
  return found;
end $$;
revoke all on function public.toolbelt_claim_attempt(text, text), public.toolbelt_claim_summary() from public, anon, authenticated;
grant execute on function public.toolbelt_claim_attempt(text, text), public.toolbelt_claim_summary() to service_role;
