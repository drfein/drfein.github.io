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
