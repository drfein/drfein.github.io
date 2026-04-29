create extension if not exists pgcrypto;

create table if not exists public.review_annotations (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null,
  username text not null,
  decision text not null check (decision in ('saved', 'rejected')),
  notes text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (conversation_id, username)
);

alter table public.review_annotations enable row level security;

create or replace function public.review_username()
returns text
language sql
stable
as $$
  select nullif(current_setting('request.headers', true)::jsonb ->> 'x-reviewer-username', '')
$$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists review_annotations_touch_updated_at on public.review_annotations;
create trigger review_annotations_touch_updated_at
before update on public.review_annotations
for each row execute function public.touch_updated_at();

drop policy if exists "reviewers can read their own annotations" on public.review_annotations;
create policy "reviewers can read their own annotations"
on public.review_annotations
for select
using (username = public.review_username());

drop policy if exists "reviewers can insert their own annotations" on public.review_annotations;
create policy "reviewers can insert their own annotations"
on public.review_annotations
for insert
with check (username = public.review_username());

drop policy if exists "reviewers can update their own annotations" on public.review_annotations;
create policy "reviewers can update their own annotations"
on public.review_annotations
for update
using (username = public.review_username())
with check (username = public.review_username());

create index if not exists review_annotations_username_idx
on public.review_annotations (username);

create index if not exists review_annotations_conversation_id_idx
on public.review_annotations (conversation_id);

create or replace function public.review_public_status()
returns table (
  conversation_id text,
  decision text,
  saved_count bigint,
  rejected_count bigint,
  latest_updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    review_annotations.conversation_id,
    case
      when count(*) filter (where review_annotations.decision = 'saved') > 0 then 'saved'
      else 'rejected'
    end as decision,
    count(*) filter (where review_annotations.decision = 'saved') as saved_count,
    count(*) filter (where review_annotations.decision = 'rejected') as rejected_count,
    max(review_annotations.updated_at) as latest_updated_at
  from public.review_annotations
  where review_annotations.decision in ('saved', 'rejected')
  group by review_annotations.conversation_id
$$;

grant execute on function public.review_public_status() to anon, authenticated;
