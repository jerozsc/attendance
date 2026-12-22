-- 增量补丁（用于已经执行过首个迁移的数据库，不会清空现有数据）
-- 1) host_reveal_answer：答错或未作答都按未答对结算复活卡，没卡则淘汰；答对不扣卡。
-- 2) host_reset_activity：给整表 DELETE 加上 WHERE true，绕过 Supabase safeupdate 的“DELETE requires a WHERE clause”。
-- 在 Supabase SQL Editor 全选运行本文件即可；全新数据库按文件名顺序执行 migrations 目录内全部 SQL。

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

-- CREATE OR REPLACE 会保留权限；这里显式重授一次，确保函数仍只暴露给预期的调用方。
revoke all on function public.host_reveal_answer(text) from public, anon, authenticated;
revoke all on function public.host_reset_activity(text) from public, anon, authenticated;
grant execute on function public.host_reveal_answer(text) to anon;
grant execute on function public.host_reset_activity(text) to anon;

notify pgrst, 'reload schema';
