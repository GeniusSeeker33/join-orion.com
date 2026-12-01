begin;

create table public.newsletter_reviews (
  id uuid primary key default gen_random_uuid(),
  source text,
  rating integer,
  reviewer_name text,
  review_text text not null,
  review_date date,
  approved boolean default true,
  created_at timestamptz default now(),
  response text
);

create table public.newsletter_shoutouts (
  id uuid primary key default gen_random_uuid(),
  employee_name text not null,
  department text,
  submitted_by text,
  shoutout_text text not null,
  approved boolean default true,
  created_at timestamptz default now(),
  image_url text
);

create table public.newsletter_updates (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null,
  category text default 'Company',
  update_date date default current_date,
  approved boolean default true,
  created_at timestamptz default now(),
  image_url text
);

create table public.newsletter_issues (
  id uuid primary key default gen_random_uuid(),
  issue_name text,
  issue_date date,
  joke text,
  generated_content text,
  created_at timestamptz default now()
);

create table public.newsletter_jokes (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  joke_text text not null,
  tone text default 'dry workplace humor',
  active boolean default true,
  used_count integer default 0,
  last_used_at timestamptz,
  created_at timestamptz default now()
);

create table public.newsletter_draft (
  id text primary key check (id = 'current'),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default clock_timestamp()
);

create function ats_dev.newsletter_is_recruiter_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and (auth.jwt() ->> 'is_anonymous') is distinct from 'true'
    and exists (
      select 1 from ats_dev.memberships
      where user_id = auth.uid() and is_active and role = 'recruiter_admin'
    );
$$;

revoke all on function ats_dev.newsletter_is_recruiter_admin() from public, anon, authenticated;
grant execute on function ats_dev.newsletter_is_recruiter_admin() to authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'newsletter_reviews', 'newsletter_shoutouts', 'newsletter_updates',
    'newsletter_issues', 'newsletter_jokes', 'newsletter_draft'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
    execute format(
      'create policy newsletter_recruiter_admin on public.%I for all to authenticated
       using ((select ats_dev.newsletter_is_recruiter_admin()))
       with check ((select ats_dev.newsletter_is_recruiter_admin()))', table_name
    );
  end loop;
end;
$$;

create function public.ats_admin_newsletter_workforce()
returns table (
  employee_id text, employee_name text, department text, job_title text, actual_start_date date
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not ats_dev.newsletter_is_recruiter_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select s.employee_id, s.employee_name, nullif(trim(s.department), ''),
    coalesce(nullif(trim(s.operational_role), ''), nullif(trim(s.payroll_title), '')),
    case when e.employment_status = 'active' and e.start_date <= current_date
      then e.start_date end
  from ats_dev.workforce_snapshot s
  left join ats_dev.employee_roster_evidence r on r.employee_id = s.employee_id
  left join lateral (
    select h.employment_status, h.start_date, h.termination_date
    from ats_dev.employment h
    where h.candidate_id = coalesce(
      case when s.match_status = 'verified' then s.candidate_id end,
      case when r.match_status = 'verified' then r.candidate_id end
    )
    order by h.created_at desc, h.id
    limit 1
  ) e on true
  where s.snapshot_date = (select max(snapshot_date) from ats_dev.workforce_snapshot)
    and r.roster_status is distinct from 'Terminated'
    and (e.employment_status is null or e.employment_status in ('active', 'unknown'))
    and (e.start_date is null or e.start_date <= current_date)
    and (e.termination_date is null or e.termination_date > current_date)
  order by s.employee_name, s.employee_id;
end;
$$;

revoke all on function public.ats_admin_newsletter_workforce() from public, anon, authenticated;
grant execute on function public.ats_admin_newsletter_workforce() to authenticated;

create function public.ats_admin_publish_newsletter(
  p_issue jsonb,
  p_joke_id uuid,
  p_draft_updated_at timestamptz
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Lock the singleton and compare the editor's revision before publishing.
  delete from public.newsletter_draft
  where id = 'current' and updated_at = p_draft_updated_at;

  if not found then
    raise exception 'The newsletter draft changed. Reload before publishing.' using errcode = '40001';
  end if;

  insert into public.newsletter_issues (issue_name, issue_date, joke, generated_content)
    values (p_issue ->> 'issue_name', (p_issue ->> 'issue_date')::date,
      p_issue ->> 'joke', p_issue ->> 'generated_content');

  if p_joke_id is not null then
    update public.newsletter_jokes
    set used_count = coalesce(used_count, 0) + 1, last_used_at = statement_timestamp()
    where id = p_joke_id;
  end if;
end;
$$;

revoke all on function public.ats_admin_publish_newsletter(jsonb, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ats_admin_publish_newsletter(jsonb, uuid, timestamptz) to authenticated;

commit;
