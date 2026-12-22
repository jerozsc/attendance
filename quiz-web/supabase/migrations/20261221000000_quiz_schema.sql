-- 答题现场 · Supabase schema, RLS and atomic quiz rules
-- Apply once in the Supabase SQL editor (or `supabase db push`).
-- The host bridge hash is SHA-256(HOST_DB_SECRET). The raw secret lives only in server env.

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  content text not null check (char_length(btrim(content)) between 1 and 2000),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 1 and 4),
  created_at timestamptz not null default now()
);

-- Kept apart from questions so participants can never read the answer early.
create table if not exists public.question_keys (
  question_id uuid primary key references public.questions(id) on delete cascade,
  correct_option text not null check (correct_option in ('A', 'B', 'C', 'D'))
);

create table if not exists public.activities (
  id smallint primary key default 1 check (id = 1),
  status text not null default 'waiting' check (status in ('waiting', 'counting', 'reviewing')),
  current_question_id uuid references public.questions(id) on delete set null,
  countdown_end timestamptz,
  duration_seconds integer not null default 10 check (duration_seconds between 5 and 120),
  revealed_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.activities (id) values (1) on conflict (id) do nothing;

create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  employee_no text not null unique check (char_length(employee_no) between 1 and 50),
  department text check (department is null or char_length(department) between 1 and 80),
  name text check (name is null or char_length(name) between 1 and 80),
  revive_cards integer not null default 0 check (revive_cards between 0 and 100),
  eliminated boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint participants_registered_details check (
    auth_user_id is null or (department is not null and name is not null)
  )
);

-- Hosts may pre-create a row with only employee_no + revive_cards. It becomes claimable on registration.
create table if not exists public.answers (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null references public.participants(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  selected_option text not null check (selected_option in ('A', 'B', 'C', 'D')),
  is_correct boolean not null,
  submitted_at timestamptz not null default now(),
  revealed_at timestamptz,
  unique (question_id, participant_id)
);

create index if not exists answers_question_idx on public.answers (question_id);

-- ---------------------------------------------------------------------------
-- Host bridge check. Raw secret never lives in the database or repository.
-- ---------------------------------------------------------------------------
create or replace function public._is_host(p_secret text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    encode(sha256(convert_to(p_secret, 'UTF8')), 'hex') = '111b3620c6b787c64a62e9891b9fa2855214239667944f0bd874e3272c2d9245',
    false
  );
$$;

create or replace function public.host_dashboard(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_activity public.activities%rowtype;
  v_result jsonb;
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  select * into v_activity from public.activities where id = 1;

  select jsonb_build_object(
    'server_now', now(),
    'activity', jsonb_build_object(
      'status', v_activity.status,
      'current_question_id', v_activity.current_question_id,
      'countdown_end', v_activity.countdown_end,
      'duration_seconds', v_activity.duration_seconds,
      'revealed_at', v_activity.revealed_at,
      'updated_at', v_activity.updated_at
    ),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'content', q.content,
        'options', q.options,
        'correct_option', k.correct_option,
        'created_at', q.created_at,
        'answer_count', (select count(*)::int from public.answers a where a.question_id = q.id),
        'correct_count', (select count(*)::int from public.answers a where a.question_id = q.id and a.is_correct)
      ) order by q.created_at, q.id)
      from public.questions q
      join public.question_keys k on k.question_id = q.id
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.host_create_question(
  p_secret text,
  p_content text,
  p_options jsonb,
  p_correct text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_content text := btrim(coalesce(p_content, ''));
  v_correct text := upper(btrim(coalesce(p_correct, '')));
  v_options jsonb;
  v_id uuid := gen_random_uuid();
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  if char_length(v_content) not between 1 and 2000 then
    raise exception '请输入题目内容（最多 2000 字）' using errcode = '22023';
  end if;

  if p_options is null or jsonb_typeof(p_options) <> 'array'
     or jsonb_array_length(p_options) not between 1 and 4 then
    raise exception '请填写 1–4 个有效选项' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_options) e
    where jsonb_typeof(e) <> 'object'
       or coalesce(e->>'key', '') not in ('A', 'B', 'C', 'D')
       or char_length(btrim(coalesce(e->>'text', ''))) not between 1 and 500
  ) then
    raise exception '每个选项需要 A–D 的编号和非空内容（最多 500 字）' using errcode = '22023';
  end if;

  if (select count(distinct e->>'key') from jsonb_array_elements(p_options) e)
     <> jsonb_array_length(p_options) then
    raise exception '选项编号不能重复' using errcode = '22023';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(p_options) e where e->>'key' = v_correct
  ) then
    raise exception '正确答案必须是已填写的选项之一' using errcode = '22023';
  end if;

  select jsonb_agg(jsonb_build_object('key', e->>'key', 'text', btrim(e->>'text')) order by e->>'key')
    into v_options
  from jsonb_array_elements(p_options) e;

  insert into public.questions (id, content, options)
  values (v_id, v_content, v_options);

  insert into public.question_keys (question_id, correct_option)
  values (v_id, v_correct);

  return public.host_dashboard(p_secret);
end;
$$;

create or replace function public.host_delete_question(p_secret text, p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_activity public.activities%rowtype;
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  if not exists (select 1 from public.questions where id = p_question_id) then
    raise exception '题目不存在或已删除' using errcode = 'P0001';
  end if;

  select * into v_activity from public.activities where id = 1;
  if v_activity.current_question_id = p_question_id then
    raise exception '当前题目正在使用，请先公布答案或初始化活动' using errcode = 'P0001';
  end if;

  delete from public.questions where id = p_question_id;
  return public.host_dashboard(p_secret);
end;
$$;

create or replace function public.host_publish_question(p_secret text, p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_activity public.activities%rowtype;
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  select * into v_activity from public.activities where id = 1 for update;

  if v_activity.status = 'counting' then
    raise exception '当前题目尚未公布答案，请先公布答案或初始化活动' using errcode = 'P0001';
  end if;

  if v_activity.current_question_id is not null and v_activity.current_question_id = p_question_id then
    raise exception '这道题已发布过，请选择其他题目或先初始化活动' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.questions q
    join public.question_keys k on k.question_id = q.id
    where q.id = p_question_id
  ) then
    raise exception '题目不存在或缺少正确答案' using errcode = 'P0001';
  end if;

  update public.activities
  set status = 'counting',
      current_question_id = p_question_id,
      countdown_end = now() + make_interval(secs => v_activity.duration_seconds),
      revealed_at = null,
      updated_at = now()
  where id = 1;

  return public.host_dashboard(p_secret);
end;
$$;

create or replace function public.host_reveal_answer(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_activity public.activities%rowtype;
  v_correct text;
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  select * into v_activity from public.activities where id = 1 for update;

  if v_activity.status <> 'counting' or v_activity.current_question_id is null then
    raise exception '当前没有正在作答的题目' using errcode = 'P0001';
  end if;

  select k.correct_option into v_correct
  from public.question_keys k
  where k.question_id = v_activity.current_question_id;

  if v_correct is null then
    raise exception '当前题目缺少正确答案' using errcode = 'P0001';
  end if;

  update public.activities
  set status = 'reviewing', revealed_at = now(), updated_at = now()
  where id = 1;

  update public.answers
  set revealed_at = now()
  where question_id = v_activity.current_question_id and revealed_at is null;

  -- Anything short of a correct submitted answer counts as not answering correctly:
  -- wrong or unanswered alike spend one revive card; without one, eligibility ends here.
  -- Rows pre-created by the host but not yet registered have no auth user and are untouched.
  -- The activity row lock means no answer can slip in while this runs.
  update public.participants p
  set revive_cards = case when p.revive_cards > 0 then p.revive_cards - 1 else p.revive_cards end,
      eliminated = p.revive_cards <= 0,
      updated_at = now()
  where p.eliminated = false
    and p.auth_user_id is not null
    and not exists (
      select 1 from public.answers a
      where a.question_id = v_activity.current_question_id
        and a.participant_id = p.id
        and a.is_correct = true
    );

  return public.host_dashboard(p_secret);
end;
$$;

create or replace function public.host_reset_activity(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  perform 1 from public.activities where id = 1 for update;

  -- Supabase's safeupdate extension rejects a bare DELETE; an explicit always-true predicate is required.
  delete from public.answers where true;
  update public.participants set eliminated = false, updated_at = now() where eliminated = true;
  update public.activities
  set status = 'waiting',
      current_question_id = null,
      countdown_end = null,
      revealed_at = null,
      updated_at = now()
  where id = 1;

  return public.host_dashboard(p_secret);
end;
$$;

create or replace function public.host_set_duration(p_secret text, p_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  if p_seconds is null or p_seconds not between 5 and 120 then
    raise exception '时间范围应为 5–120 秒' using errcode = '22023';
  end if;

  update public.activities
  set duration_seconds = p_seconds, updated_at = now()
  where id = 1;

  return public.host_dashboard(p_secret);
end;
$$;

create or replace function public.host_set_revive_cards(p_secret text, p_employee_no text, p_count integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_no text := btrim(coalesce(p_employee_no, ''));
begin
  if not public._is_host(p_secret) then
    raise exception '主持人身份校验失败' using errcode = '42501';
  end if;

  if char_length(v_no) not between 1 and 50 then
    raise exception '请输入有效的用户工号' using errcode = '22023';
  end if;

  if p_count is null or p_count not between 1 and 100 then
    raise exception '复活卡数量应为 1–100 张' using errcode = '22023';
  end if;

  insert into public.participants (employee_no, revive_cards, eliminated, updated_at)
  values (v_no, p_count, false, now())
  on conflict (employee_no) do update
  set revive_cards = excluded.revive_cards,
      eliminated = false,
      updated_at = now();

  return public.host_dashboard(p_secret);
end;
$$;

-- ---------------------------------------------------------------------------
-- Participant APIs. Identity is the built-in Supabase anonymous Auth user.
-- ---------------------------------------------------------------------------
create or replace function public.get_play_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_activity public.activities%rowtype;
  v_participant public.participants%rowtype;
  v_question public.questions%rowtype;
  v_answer public.answers%rowtype;
  v_me jsonb;
  v_question_json jsonb;
  v_answer_json jsonb;
  v_review jsonb;
  v_correct text;
  v_counts jsonb;
  v_position bigint;
  v_total_questions bigint;
  v_total_answers integer;
begin
  if v_uid is null then
    raise exception '请先建立答题会话' using errcode = '42501';
  end if;

  select * into v_activity from public.activities where id = 1;
  select * into v_participant from public.participants where auth_user_id = v_uid;

  if found then
    v_me := jsonb_build_object(
      'id', v_participant.id,
      'department', v_participant.department,
      'name', v_participant.name,
      'employee_no', v_participant.employee_no,
      'revive_cards', v_participant.revive_cards,
      'eliminated', v_participant.eliminated
    );
  end if;

  if v_activity.current_question_id is not null then
    select * into v_question from public.questions where id = v_activity.current_question_id;

    if found then
      select p.position, p.total into v_position, v_total_questions
      from (
        select q.id,
               row_number() over (order by q.created_at, q.id) as position,
               count(*) over () as total
        from public.questions q
      ) p
      where p.id = v_question.id;

      v_question_json := jsonb_build_object(
        'id', v_question.id,
        'content', v_question.content,
        'options', v_question.options,
        'position', v_position,
        'total_questions', v_total_questions
      );

      if v_activity.status = 'reviewing' then
        select correct_option into v_correct from public.question_keys where question_id = v_question.id;

        select coalesce(jsonb_object_agg(o->>'key', (
          select count(*)::int from public.answers a
          where a.question_id = v_question.id and a.selected_option = o->>'key'
        )), '{}'::jsonb)
        into v_counts
        from jsonb_array_elements(v_question.options) o;

        select count(*)::int into v_total_answers
        from public.answers where question_id = v_question.id;

        if v_correct is not null then
          v_review := jsonb_build_object(
            'correct_option', v_correct,
            'total_count', v_total_answers,
            'option_counts', v_counts
          );
        end if;
      end if;

      select * into v_answer from public.answers
      where question_id = v_question.id and participant_id = v_participant.id;

      if found then
        v_answer_json := jsonb_build_object(
          'selected_option', v_answer.selected_option,
          'submitted_at', v_answer.submitted_at,
          'is_correct', case when v_answer.revealed_at is not null then v_answer.is_correct else null end
        );
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'server_now', now(),
    'activity', jsonb_build_object(
      'status', v_activity.status,
      'current_question_id', v_activity.current_question_id,
      'countdown_end', v_activity.countdown_end,
      'duration_seconds', v_activity.duration_seconds,
      'revealed_at', v_activity.revealed_at
    ),
    'me', v_me,
    'question', v_question_json,
    'my_answer', v_answer_json,
    'review', v_review
  );
end;
$$;

create or replace function public.register_participant(
  p_department text,
  p_name text,
  p_employee_no text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_dept text := btrim(coalesce(p_department, ''));
  v_name text := btrim(coalesce(p_name, ''));
  v_no text := btrim(coalesce(p_employee_no, ''));
  v_existing public.participants%rowtype;
  v_bound public.participants%rowtype;
  v_row public.participants%rowtype;
begin
  if v_uid is null then
    raise exception '请先建立答题会话' using errcode = '42501';
  end if;

  if char_length(v_dept) not between 1 and 80 then
    raise exception '请填写部门（最多 80 个字符）' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception '请填写姓名（最多 80 个字符）' using errcode = '22023';
  end if;
  if char_length(v_no) not between 1 and 50 then
    raise exception '请填写工号（最多 50 个字符）' using errcode = '22023';
  end if;

  select * into v_bound from public.participants where auth_user_id = v_uid;
  if found and v_bound.employee_no <> v_no then
    raise exception '当前会话已登记工号 %，如需更换请先退出后重新登记', v_bound.employee_no using errcode = 'P0001';
  end if;

  select * into v_existing from public.participants where employee_no = v_no for update;

  if not found then
    begin
      insert into public.participants (employee_no, department, name, auth_user_id)
      values (v_no, v_dept, v_name, v_uid)
      returning * into v_row;
    exception when unique_violation then
      raise exception '该工号刚刚被其他会话登记，请重试' using errcode = 'P0001';
    end;
  else
    -- Parity with the old form-only identity: matching department + name on a new browser may resume.
    if v_existing.auth_user_id is not null and v_existing.auth_user_id <> v_uid then
      if v_existing.name is distinct from v_name or v_existing.department is distinct from v_dept then
        raise exception '该工号已被登记，请核对部门与姓名' using errcode = 'P0001';
      end if;
    end if;

    update public.participants
    set auth_user_id = v_uid, department = v_dept, name = v_name, updated_at = now()
    where id = v_existing.id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'department', v_row.department,
    'name', v_row.name,
    'employee_no', v_row.employee_no,
    'revive_cards', v_row.revive_cards,
    'eliminated', v_row.eliminated
  );
end;
$$;

create or replace function public.submit_answer(p_question_id uuid, p_option text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_option text := upper(btrim(coalesce(p_option, '')));
  v_activity public.activities%rowtype;
  v_participant public.participants%rowtype;
  v_question public.questions%rowtype;
  v_correct text;
begin
  if v_uid is null then
    raise exception '请先建立答题会话' using errcode = '42501';
  end if;

  if v_option not in ('A', 'B', 'C', 'D') then
    raise exception '选项无效' using errcode = '22023';
  end if;

  -- Traffic-light lock: many submissions can share the row; reveal/reset/publish wait for them.
  select * into v_activity from public.activities where id = 1 for share;
  if not found then
    raise exception '活动尚未初始化' using errcode = 'P0001';
  end if;

  if v_activity.status <> 'counting' or v_activity.current_question_id is distinct from p_question_id then
    raise exception '当前题目不可作答，请刷新页面' using errcode = 'P0001';
  end if;

  if v_activity.countdown_end is null or now() >= v_activity.countdown_end then
    raise exception '答题时间已结束，无法提交' using errcode = 'P0001';
  end if;

  select * into v_participant from public.participants where auth_user_id = v_uid for share;
  if not found then
    raise exception '请先填写个人信息' using errcode = 'P0001';
  end if;

  if v_participant.eliminated then
    raise exception '您已失去本轮答题资格' using errcode = 'P0001';
  end if;

  select * into v_question from public.questions where id = p_question_id;
  if not found then
    raise exception '题目不存在' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(v_question.options) o where o->>'key' = v_option
  ) then
    raise exception '选项无效' using errcode = '22023';
  end if;

  select correct_option into v_correct from public.question_keys where question_id = p_question_id;
  if v_correct is null then
    raise exception '题目答案未配置' using errcode = 'P0001';
  end if;

  insert into public.answers (participant_id, question_id, selected_option, is_correct)
  values (v_participant.id, p_question_id, v_option, v_correct = v_option)
  on conflict (question_id, participant_id) do nothing;

  if not found then
    raise exception '你已提交过本题答案，不能重复作答' using errcode = 'P0001';
  end if;

  return public.get_play_state();
end;
$$;

create or replace function public.get_my_history()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_pid uuid;
begin
  if v_uid is null then
    raise exception '请先建立答题会话' using errcode = '42501';
  end if;

  select id into v_pid from public.participants where auth_user_id = v_uid;
  if v_pid is null then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'answer_id', x.id,
      'question_id', x.question_id,
      'question_no', x.question_no,
      'selected_option', x.selected_option,
      'selected_content', coalesce(x.selected_text, ''),
      'is_correct', case when x.revealed_at is not null then x.is_correct else null end,
      'submitted_at', x.submitted_at
    ) order by x.submitted_at, x.id)
    from (
      select a.id, a.question_id, a.selected_option, a.is_correct, a.revealed_at, a.submitted_at,
             (select count(*)::int from public.questions q2
              where (q2.created_at, q2.id) <= (q.created_at, q.id)) as question_no,
             (select o->>'text' from jsonb_array_elements(q.options) o
              where o->>'key' = a.selected_option limit 1) as selected_text
      from public.answers a
      join public.questions q on q.id = a.question_id
      where a.participant_id = v_pid
    ) x
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges + RLS. Participants only get Realtime on the public activity row.
-- ---------------------------------------------------------------------------
revoke all on table public.questions, public.question_keys, public.activities,
  public.participants, public.answers from public, anon, authenticated;
grant select on table public.activities to authenticated;

alter table public.questions enable row level security;
alter table public.question_keys enable row level security;
alter table public.activities enable row level security;
alter table public.participants enable row level security;
alter table public.answers enable row level security;

drop policy if exists "authenticated can watch public activity state" on public.activities;
create policy "authenticated can watch public activity state"
  on public.activities for select to authenticated using (true);

-- Functions are executable by PUBLIC by default. Strip that before granting the two narrow surfaces.
revoke all on function public._is_host(text) from public, anon, authenticated;
revoke all on function public.host_dashboard(text) from public, anon, authenticated;
revoke all on function public.host_create_question(text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.host_delete_question(text, uuid) from public, anon, authenticated;
revoke all on function public.host_publish_question(text, uuid) from public, anon, authenticated;
revoke all on function public.host_reveal_answer(text) from public, anon, authenticated;
revoke all on function public.host_reset_activity(text) from public, anon, authenticated;
revoke all on function public.host_set_duration(text, integer) from public, anon, authenticated;
revoke all on function public.host_set_revive_cards(text, text, integer) from public, anon, authenticated;
revoke all on function public.get_play_state() from public, anon, authenticated;
revoke all on function public.register_participant(text, text, text) from public, anon, authenticated;
revoke all on function public.submit_answer(uuid, text) from public, anon, authenticated;
revoke all on function public.get_my_history() from public, anon, authenticated;

grant execute on function public.get_play_state() to authenticated;
grant execute on function public.register_participant(text, text, text) to authenticated;
grant execute on function public.submit_answer(uuid, text) to authenticated;
grant execute on function public.get_my_history() to authenticated;

-- The Next.js host server authenticates every call with HOST_DB_SECRET.
grant execute on function public.host_dashboard(text) to anon;
grant execute on function public.host_create_question(text, text, jsonb, text) to anon;
grant execute on function public.host_delete_question(text, uuid) to anon;
grant execute on function public.host_publish_question(text, uuid) to anon;
grant execute on function public.host_reveal_answer(text) to anon;
grant execute on function public.host_reset_activity(text) to anon;
grant execute on function public.host_set_duration(text, integer) to anon;
grant execute on function public.host_set_revive_cards(text, text, integer) to anon;

-- Realtime broadcasts only the public activity row; none of the quiz secrets or answers.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'activities'
     ) then
    alter publication supabase_realtime add table public.activities;
  end if;
end;
$$;

-- Ask PostgREST to pick up the new tables and RPCs immediately.
notify pgrst, 'reload schema';
