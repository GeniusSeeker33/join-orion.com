create table referrals.share_proof (
  employee_id uuid primary key references referrals.employees(id),
  submission_id uuid not null unique default gen_random_uuid(),
  channel text not null check (channel in ('social', 'email')),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'application/pdf')),
  evidence bytea not null check (octet_length(evidence) between 1 and 2097152),
  submitted_at timestamptz not null default now(),
  state text not null default 'pending' check (state in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text,
  check ((state = 'pending') = (reviewed_by is null and reviewed_at is null))
);
alter table referrals.share_proof enable row level security;
revoke all on referrals.share_proof from public, anon, authenticated;

create function referrals.current_sharing_employee() returns uuid
language sql stable security definer set search_path='' as $$
  select e.id from referrals.employees e join auth.users u on lower(u.email)=e.email
  where u.id=auth.uid() and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
    and e.sales_eligible and e.sharing_enabled and coalesce(e.started_on,e.employment_verified_on)<=referrals.today()
    and (e.last_employed_on is null or e.last_employed_on>=referrals.today())
$$;

create function public.read_my_sales_share_proof() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare employee uuid := referrals.current_sharing_employee();
begin
  if employee is null then raise exception 'Referral access unavailable' using errcode='42501'; end if;
  return (select jsonb_build_object('state', state, 'channel', channel, 'review_note', review_note)
    from referrals.share_proof where employee_id=employee);
end $$;

create function public.submit_sales_share_proof(p_channel text,p_mime text,p_base64 text) returns void
language plpgsql security definer set search_path='' as $$
declare employee uuid := referrals.current_sharing_employee(); file_bytes bytea; submitted uuid;
begin
  if employee is null then raise exception 'Referral access unavailable' using errcode='42501'; end if;
  if p_channel is null or p_channel not in ('social','email') or p_base64 is null or length(p_base64)>2796204
    then raise exception 'Choose a sharing method and a file up to 2 MiB'; end if;
  file_bytes := decode(p_base64,'base64');
  if octet_length(file_bytes) not between 1 and 2097152 or not coalesce(case p_mime
    when 'image/png' then substring(file_bytes from 1 for 8)=decode('89504e470d0a1a0a','hex')
    when 'image/jpeg' then substring(file_bytes from 1 for 3)=decode('ffd8ff','hex')
    when 'application/pdf' then substring(file_bytes from 1 for 5)=decode('255044462d','hex')
    else false end,false) then raise exception 'Upload a PNG, JPEG, or PDF up to 2 MiB'; end if;
  insert into referrals.share_proof as proof(employee_id,channel,mime_type,evidence)
    values(employee,p_channel,p_mime,file_bytes)
    on conflict(employee_id) do update set submission_id=excluded.submission_id, channel=excluded.channel,
      mime_type=excluded.mime_type, evidence=excluded.evidence, submitted_at=excluded.submitted_at,
      state='pending', reviewed_by=null, reviewed_at=null, review_note=null
    where proof.state='rejected'
    returning submission_id into submitted;
  if submitted is null then raise exception 'You already have proof awaiting review or approved'; end if;
  insert into referrals.audit(actor,action,entity_id,details)
    values(auth.uid(),'share_proof_submitted',employee,jsonb_build_object('submission_id',submitted,'channel',p_channel));
end $$;

create function public.list_sales_share_proof() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform referrals.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('submission_id',p.submission_id,'name',e.name,
    'channel',p.channel,'state',p.state,'submitted_at',p.submitted_at) order by p.submitted_at desc)
    from referrals.share_proof p join referrals.employees e on e.id=p.employee_id),'[]'::jsonb);
end $$;

create function public.download_sales_share_proof(p_submission uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform referrals.require_admin();
  return (select jsonb_build_object('mime_type',mime_type,'base64',encode(evidence,'base64'))
    from referrals.share_proof where submission_id=p_submission);
end $$;

create function public.review_sales_share_proof(p_submission uuid,p_approve boolean,p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare employee uuid;
begin
  perform referrals.require_admin();
  if p_approve is null or (not p_approve and nullif(trim(p_note),'') is null) or length(p_note)>1000
    then raise exception 'Provide a reason when requesting new proof'; end if;
  update referrals.share_proof set state=case when p_approve then 'approved' else 'rejected' end,
    reviewed_by=auth.uid(), reviewed_at=now(), review_note=nullif(trim(p_note),'')
    where submission_id=p_submission and state='pending' returning employee_id into employee;
  if employee is null then raise exception 'Proof changed or has already been reviewed'; end if;
  insert into referrals.audit(actor,action,entity_id,details)
    values(auth.uid(),'share_proof_reviewed',employee,jsonb_build_object('submission_id',p_submission,'approved',p_approve));
end $$;

revoke all on function referrals.current_sharing_employee(),public.read_my_sales_share_proof(),
  public.submit_sales_share_proof(text,text,text),public.list_sales_share_proof(),
  public.download_sales_share_proof(uuid),public.review_sales_share_proof(uuid,boolean,text)
  from public,anon,authenticated;
grant execute on function public.read_my_sales_share_proof(),public.submit_sales_share_proof(text,text,text),
  public.list_sales_share_proof(),public.download_sales_share_proof(uuid),public.review_sales_share_proof(uuid,boolean,text)
  to authenticated;

create or replace function referrals.eligibility(c referrals.claims,e referrals.employees,m referrals.milestones) returns text
language sql stable set search_path='' as $$
 select case
   when c.void_reason is not null then 'Disqualified'
   when c.hired_on is null then 'Hire not recorded'
   when m.due_on>referrals.today() then 'Not due'
   when not e.sales_eligible then 'Referrer is not eligible for the Sales program'
   when coalesce(e.started_on,e.employment_verified_on)>m.due_on or (e.last_employed_on is not null and e.last_employed_on<referrals.today()) then 'Referrer is no longer employed'
   when c.last_employed_on is not null and c.last_employed_on<referrals.today() then 'New consultant is no longer employed'
   when m.state<>'paid' and not exists (
     select 1 from referrals.share_proof p where p.employee_id=e.id and p.state='approved'
   ) then 'Approved sharing proof required'
   when m.state='approved' and (m.employee_revision<>e.revision or m.claim_revision<>c.revision) then 'Employment changed; verify again'
   else 'Ready for verification' end
$$;

