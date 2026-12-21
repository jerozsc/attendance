-- 后焦数据管理系统 · Supabase 初始化 / 升级脚本（可重复执行）
-- 在 Supabase 控制台 → SQL Editor 中整段执行一次。
--
-- 权限模型：
--   1. 浏览器（anon / authenticated）对任何数据表都没有直接读写权限，RLS 默认拒绝。
--   2. 所有能力通过本脚本创建的受控函数（security definer）提供：
--        - 访客：app_guest_snapshot() 只读全部记录与规则
--        - 成员：登录后凭会话令牌 snapshot / 写入
--        - 管理员：额外可新增成员、启停成员、重置密码
--   3. 密码使用 bcrypt（pgcrypto）存储；会话令牌只存 SHA-256 摘要，有效期 12 小时。
--   4. 首个管理员：首次初始化前必须先把脚本中的占位符替换为强密码（至少 10 位含字母和数字），不再内置默认口令。
--   5. 实时同步：写入成功后向 Realtime 公共频道 bf_sync 广播一个不含业务数据的信号；浏览器收到后自行拉取最新快照。
--   6. 导入记录：每次确认入库后记录一条批次日志（操作人、入库/跳过/失败数量、文件明细），仅成员可读，仅管理员可删除。
--   7. 登录限速：同一工号 15 分钟内连续失败 5 次锁定 10 分钟；新密码策略为 10–72 位且同时含字母和数字。
--   8. 审计日志：记录增删改、规则修改、清空全部记录写入 backfocus_audit_logs（浏览器不可直接读取，管理员用 SQL 查看）。
--   9. 访客快照只返回白名单脱敏字段（不含测试人员、承认人、报告编号、原始文件名、备注、测试要求）。

create extension if not exists pgcrypto with schema extensions;

-- 0) 清理旧版（Supabase Auth 邮箱登录）对象，避免旧入口残留
drop policy if exists "active members can read records" on public.backfocus_records;
drop policy if exists "active members can read settings" on public.backfocus_settings;
drop function if exists public.apply_backfocus_ops(jsonb);
drop function if exists public.my_employee_id();
drop function if exists public.is_lab_member();
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'lab_members' and column_name = 'user_id'
  ) then
    drop table public.lab_members cascade;
  end if;
end $$;

-- 1) 表结构
create table if not exists public.lab_members (
  employee_id text primary key check (char_length(employee_id) between 2 and 32),
  password_hash text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lab_members_employee_lower_key on public.lab_members (lower(employee_id));

create table if not exists public.lab_sessions (
  token_hash text primary key,
  employee_id text not null references public.lab_members(employee_id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists lab_sessions_employee_idx on public.lab_sessions (employee_id);

create table if not exists public.backfocus_records (
  id uuid primary key,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.backfocus_settings (
  id text primary key check (id = 'shared'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.backfocus_import_logs (
  id uuid primary key default gen_random_uuid(),
  operator_id text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists backfocus_import_logs_created_idx on public.backfocus_import_logs (created_at desc);

-- 登录失败限速（仅受控函数内部访问）
create table if not exists public.login_attempts (
  employee_id_lower text primary key,
  fail_count integer not null default 0,
  first_failed_at timestamptz not null default now(),
  locked_until timestamptz
);

-- 记录/规则/清空操作的审计日志（仅受控函数写入）
create table if not exists public.backfocus_audit_logs (
  id uuid primary key default gen_random_uuid(),
  operator_id text not null,
  action text not null,
  target_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists backfocus_audit_logs_created_idx on public.backfocus_audit_logs (created_at desc);

-- 初始限值规则（与前端默认规则一致：Y11 单级；Y15 目标 / 预警两级；其余客户默认 15 / 8）
insert into public.backfocus_settings (id, payload)
values ('shared', '{
  "rules": {
    "defaultMax": 15,
    "defaultAve": 8,
    "customers": {
      "Y11": {"f10Max": 6, "f10Ave": 4, "gtMax": 8, "gtAve": 5, "costMax": 15, "costAve": 8},
      "Y15": {"f10Max": 6, "f10Ave": 4, "gtMax": 7, "gtAve": 5, "costMax": 11, "costAve": 8,
              "f10WarnMax": 8, "f10WarnAve": 6, "gtWarnMax": 10, "gtWarnAve": 7, "costWarnMax": 13, "costWarnAve": 9}
    }
  }
}'::jsonb)
on conflict (id) do nothing;

-- 首个管理员：首次初始化前请先把占位符替换为强密码（已存在管理员则跳过，可安全重复执行）
do $$
declare
  v_bootstrap_pwd text := 'REPLACE_WITH_ADMIN_STRONG_PASSWORD';
begin
  if not exists (select 1 from public.lab_members where role = 'admin' and active) then
    if not (
      char_length(v_bootstrap_pwd) between 10 and 72
      and octet_length(v_bootstrap_pwd) <= 72
      and v_bootstrap_pwd ~ '[A-Za-z]'
      and v_bootstrap_pwd ~ '[0-9]'
    ) then
      raise exception '请先将脚本中的初始管理员密码占位符替换为至少 10 位且包含字母和数字的强密码';
    end if;
    insert into public.lab_members (employee_id, password_hash, role, active)
    values ('admin', extensions.crypt(v_bootstrap_pwd, extensions.gen_salt('bf', 10)), 'admin', true)
    on conflict (employee_id) do nothing;
  end if;
end $$;

-- 2) 内部工具（不对浏览器开放）
create or replace function public._token_hash(p_token text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;

-- 校验会话令牌，返回登录工号；失败分别抛出 28000（未登录/过期）与 42501（非管理员）
create or replace function public._require_member(p_token text, p_admin boolean default false)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id text;
  v_role text;
  v_active boolean;
begin
  select m.employee_id, m.role, m.active
    into v_id, v_role, v_active
    from public.lab_sessions s
    join public.lab_members m on m.employee_id = s.employee_id
   where s.token_hash = public._token_hash(p_token)
     and s.expires_at > now()
   limit 1;
  if v_id is null or v_active is not true then
    raise exception using errcode = '28000', message = 'login required';
  end if;
  if p_admin and v_role <> 'admin' then
    raise exception using errcode = '42501', message = 'admin required';
  end if;
  return v_id;
end;
$$;

-- 同步信号：向 Realtime 公共频道 bf_sync 发送“数据有变更”信号（不含任何业务数据）。
-- 通知失败不影响业务写入；私有函数，仅由下列受控函数内部调用。
create or replace function public._notify_sync(p_scope text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('scope', case when p_scope in ('records', 'settings', 'members', 'imports') then p_scope else 'records' end),
    'changed',
    'bf_sync',
    false
  );
exception when others then
  null;
end;
$$;

-- 新密码强度：10–72 位、不超过 72 字节，且同时包含字母和数字
create or replace function public._valid_new_password(p_password text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_password is not null
     and char_length(p_password) >= 10
     and char_length(p_password) <= 72
     and octet_length(p_password) <= 72
     and p_password ~ '[A-Za-z]'
     and p_password ~ '[0-9]';
$$;

-- 3) 登录 / 会话（同一工号 15 分钟内失败 5 次锁定 10 分钟）
create or replace function public.app_login(p_employee_id text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.lab_members%rowtype;
  v_id text;
  v_key text;
  v_token text;
  v_expires timestamptz := now() + interval '12 hours';
  v_fail int;
  v_first timestamptz;
  v_locked timestamptz;
begin
  v_id := btrim(coalesce(p_employee_id, ''));
  v_key := lower(v_id);
  if v_id = '' or char_length(v_id) > 32 or p_password is null
     or octet_length(p_password) = 0 or octet_length(p_password) > 72 then
    raise exception using errcode = '28000', message = 'invalid credentials';
  end if;

  select fail_count, first_failed_at, locked_until
    into v_fail, v_first, v_locked
    from public.login_attempts
   where employee_id_lower = v_key;
  if found and v_locked is not null and v_locked > now() then
    perform pg_sleep(0.35);
    raise exception using errcode = '28000', message = 'too many attempts';
  end if;

  select * into m from public.lab_members lm where lower(lm.employee_id) = v_key limit 1;
  if not found or m.active is not true or m.password_hash is null
     or extensions.crypt(p_password, m.password_hash) <> m.password_hash then
    if not found or v_first is null or v_locked is not null
       or v_first < now() - interval '15 minutes' then
      v_fail := 1;
      v_first := now();
      v_locked := null;
    else
      v_fail := v_fail + 1;
      if v_fail >= 5 then
        v_locked := now() + interval '10 minutes';
      end if;
    end if;
    insert into public.login_attempts (employee_id_lower, fail_count, first_failed_at, locked_until)
    values (v_key, v_fail, v_first, v_locked)
    on conflict (employee_id_lower) do update
      set fail_count = excluded.fail_count,
          first_failed_at = excluded.first_failed_at,
          locked_until = excluded.locked_until;
    perform pg_sleep(0.35);
    raise exception using errcode = '28000', message = 'invalid credentials';
  end if;

  delete from public.login_attempts where employee_id_lower = v_key;
  delete from public.login_attempts where first_failed_at < now() - interval '1 day';
  delete from public.lab_sessions where expires_at <= now();
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.lab_sessions (token_hash, employee_id, expires_at)
  values (public._token_hash(v_token), m.employee_id, v_expires);
  return jsonb_build_object('token', v_token, 'employeeId', m.employee_id, 'role', m.role, 'expiresAt', v_expires);
end;
$$;

-- 恢复会话并顺延有效期（滑动 12 小时）
create or replace function public.app_me(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text;
  v_role text;
  v_expires timestamptz := now() + interval '12 hours';
begin
  v_id := public._require_member(p_token, false);
  update public.lab_sessions set expires_at = v_expires where token_hash = public._token_hash(p_token);
  select lm.role into v_role from public.lab_members lm where lm.employee_id = v_id;
  return jsonb_build_object('employeeId', v_id, 'role', v_role, 'expiresAt', v_expires);
end;
$$;

create or replace function public.app_logout(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.lab_sessions where token_hash = public._token_hash(p_token);
  return true;
end;
$$;

-- 4) 数据读取（访客只读：仅返回白名单脱敏字段；成员需有效令牌）
create or replace function public.app_guest_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'records', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',        r.id,
        'payload', jsonb_build_object(
          'customer',  r.payload->>'customer',
          'model',     r.payload->>'model',
          'baseModel', r.payload->>'baseModel',
          'testDate',  r.payload->>'testDate',
          'purpose',   r.payload->>'purpose',
          'aperture',  r.payload->>'aperture',
          'maxOfMax',  r.payload->'maxOfMax',
          'maxOfMin',  r.payload->'maxOfMin',
          'maxOfAve',  r.payload->'maxOfAve',
          'gradient',  r.payload->'gradient',
          'evalType',  r.payload->>'evalType',
          'stage',     r.payload->'stage',
          'source',    r.payload->>'source',
          'example',   r.payload @> '{"example": true}'::jsonb,
          'testData',  r.payload @> '{"testData": true}'::jsonb
        ),
        'version',   r.version,
        'created_at', r.created_at,
        'updated_at', r.updated_at
      ) order by r.payload->>'testDate')
      from public.backfocus_records r
      where not (r.payload @> '{"testData": true}'::jsonb)
    ), '[]'::jsonb),
    'settings', (
      select jsonb_build_object('payload', s.payload, 'version', s.version)
      from public.backfocus_settings s where s.id = 'shared'
    )
  );
$$;

create or replace function public.app_snapshot(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_base jsonb;
begin
  perform public._require_member(p_token, false);
  v_base := public.app_guest_snapshot();
  return v_base || jsonb_build_object(
    'importLogs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'operatorId', l.operator_id, 'payload', l.payload, 'createdAt', l.created_at
      ) order by l.created_at desc)
      from (
        select id, operator_id, payload, created_at
          from public.backfocus_import_logs
         order by created_at desc
         limit 300
      ) l
    ), '[]'::jsonb)
  );
end;
$$;

-- 5) 受控写入（成员可编辑记录；规则修改/批量删除仅管理员；写入审计日志）
create or replace function public.apply_backfocus_ops(p_token text, p_ops jsonb)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  op jsonb;
  row_id uuid;
  current_version bigint;
  next_version bigint;
  response jsonb;
  v_scope text := 'records';
  v_member text;
  v_is_admin boolean := false;
  v_delete_count int;
  v_old_payload jsonb;
begin
  v_member := public._require_member(p_token, false);
  select (lm.role = 'admin') into v_is_admin
    from public.lab_members lm where lm.employee_id = v_member;
  v_is_admin := coalesce(v_is_admin, false);

  if p_ops is null or jsonb_typeof(p_ops) <> 'array'
     or jsonb_array_length(p_ops) = 0 or jsonb_array_length(p_ops) > 500 then
    raise exception using errcode = '22023', message = 'invalid operation batch';
  end if;
  if octet_length(p_ops::text) > 1048576 then
    raise exception using errcode = '22023', message = 'operation batch too large';
  end if;

  -- 非管理员每次最多删除 1 条记录；批量删除/清空仅管理员可执行
  select count(*) into v_delete_count
    from jsonb_array_elements(p_ops) e
   where e->>'action' = 'delete';
  if v_delete_count > 1 and not v_is_admin then
    raise exception using errcode = '42501', message = 'admin required';
  end if;

  for op in select value from jsonb_array_elements(p_ops)
  loop
    if jsonb_typeof(op) <> 'object' then
      raise exception using errcode = '22023', message = 'invalid operation';
    end if;

    if op->>'action' = 'settings' then
      if not v_is_admin then
        raise exception using errcode = '42501', message = 'admin required';
      end if;
      if jsonb_typeof(op->'payload') <> 'object'
         or jsonb_typeof(op->'payload'->'rules') <> 'object'
         or (op->>'version') is null
         or octet_length((op->'payload')::text) > 65536 then
        raise exception using errcode = '22023', message = 'invalid settings payload';
      end if;
      select version into current_version
        from public.backfocus_settings where id = 'shared' for update;
      if current_version is null
         or current_version is distinct from (op->>'version')::bigint then
        raise exception using errcode = '40001', message = 'settings changed';
      end if;
      next_version := current_version + 1;
      update public.backfocus_settings
         set payload = op->'payload', version = next_version, updated_at = now()
       where id = 'shared';
      insert into public.backfocus_audit_logs (operator_id, action, target_id, detail)
      values (v_member, 'settings_update', 'shared', jsonb_build_object('version', next_version));
      v_scope := 'settings';
      return next jsonb_build_object('version', next_version);

    elsif op->>'action' = 'insert' then
      if jsonb_typeof(op->'payload') <> 'object' or octet_length((op->'payload')::text) > 65536 then
        raise exception using errcode = '22023', message = 'invalid record payload';
      end if;
      row_id := (op->>'id')::uuid;
      insert into public.backfocus_records (id, payload)
      values (row_id, op->'payload')
      returning jsonb_build_object('id', id, 'payload', payload, 'version', version, 'created_at', created_at, 'updated_at', updated_at)
        into response;
      insert into public.backfocus_audit_logs (operator_id, action, target_id, detail)
      values (v_member, 'record_insert', row_id::text,
              jsonb_build_object('version', 1,
                                 'customer', op->'payload'->>'customer',
                                 'model', op->'payload'->>'model',
                                 'testDate', op->'payload'->>'testDate'));
      return next response;

    elsif op->>'action' = 'update' then
      if jsonb_typeof(op->'payload') <> 'object' or octet_length((op->'payload')::text) > 65536 then
        raise exception using errcode = '22023', message = 'invalid record payload';
      end if;
      if (op->>'version') is null then
        raise exception using errcode = '40001', message = 'record changed';
      end if;
      row_id := (op->>'id')::uuid;
      update public.backfocus_records
         set payload = op->'payload', version = version + 1, updated_at = now()
       where id = row_id and version = (op->>'version')::bigint
      returning jsonb_build_object('id', id, 'payload', payload, 'version', version, 'created_at', created_at, 'updated_at', updated_at)
        into response;
      if not found then
        raise exception using errcode = '40001', message = 'record changed';
      end if;
      insert into public.backfocus_audit_logs (operator_id, action, target_id, detail)
      values (v_member, 'record_update', row_id::text,
              jsonb_build_object('version', (op->>'version')::bigint + 1,
                                 'customer', op->'payload'->>'customer',
                                 'model', op->'payload'->>'model',
                                 'testDate', op->'payload'->>'testDate'));
      return next response;

    elsif op->>'action' = 'delete' then
      if (op->>'id') is null or (op->>'version') is null then
        raise exception using errcode = '40001', message = 'record changed';
      end if;
      row_id := (op->>'id')::uuid;
      select payload into v_old_payload
        from public.backfocus_records
       where id = row_id and version = (op->>'version')::bigint;
      delete from public.backfocus_records
       where id = row_id and version = (op->>'version')::bigint;
      if not found then
        raise exception using errcode = '40001', message = 'record changed';
      end if;
      insert into public.backfocus_audit_logs (operator_id, action, target_id, detail)
      values (v_member, 'record_delete', row_id::text,
              jsonb_build_object('version', (op->>'version')::bigint,
                                 'customer', coalesce(v_old_payload->>'customer', ''),
                                 'model', coalesce(v_old_payload->>'model', ''),
                                 'testDate', coalesce(v_old_payload->>'testDate', '')));
      return next jsonb_build_object('id', row_id);

    else
      raise exception using errcode = '22023', message = 'unknown operation';
    end if;
  end loop;
  perform public._notify_sync(v_scope);
end;
$$;

-- 5.0) 清空全部记录（仅管理员；替代用该函数批量 delete）
create or replace function public.app_admin_wipe_records(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member text;
  v_count int;
begin
  v_member := public._require_member(p_token, true);
  delete from public.backfocus_records;
  get diagnostics v_count = row_count;
  insert into public.backfocus_audit_logs (operator_id, action, target_id, detail)
  values (v_member, 'wipe_records', null, jsonb_build_object('deleted', v_count));
  perform public._notify_sync('records');
  return jsonb_build_object('deleted', v_count);
end;
$$;

-- 5.1) 导入记录：成员写入本人工号（服务端取自令牌），快照随 app_snapshot 返回最近 300 条
create or replace function public.app_import_log_add(p_token text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text;
  v_row public.backfocus_import_logs%rowtype;
begin
  v_id := public._require_member(p_token, false);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or octet_length(p_payload::text) > 524288
     or (p_payload ? 'items' and jsonb_typeof(p_payload->'items') <> 'array') then
    raise exception using errcode = '22023', message = 'invalid import log payload';
  end if;
  insert into public.backfocus_import_logs (operator_id, payload)
  values (v_id, p_payload || jsonb_build_object('operator', v_id))
  returning * into v_row;
  -- 仅保留最近 300 条，避免日志无限增长
  delete from public.backfocus_import_logs
   where id in (
     select id from public.backfocus_import_logs order by created_at desc offset 300
   );
  perform public._notify_sync('imports');
  return jsonb_build_object('id', v_row.id, 'operatorId', v_row.operator_id, 'payload', v_row.payload, 'createdAt', v_row.created_at);
end;
$$;

-- 5.2) 导入记录删除 / 清空（仅管理员）
create or replace function public.app_admin_import_log_delete(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gone uuid;
begin
  perform public._require_member(p_token, true);
  if p_id is null then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  delete from public.backfocus_import_logs where id = p_id returning id into v_gone;
  if v_gone is null then
    raise exception using errcode = 'P0002', message = 'import log not found';
  end if;
  perform public._notify_sync('imports');
  return jsonb_build_object('id', v_gone);
end;
$$;

create or replace function public.app_admin_import_logs_clear(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  perform public._require_member(p_token, true);
  delete from public.backfocus_import_logs;
  get diagnostics v_count = row_count;
  perform public._notify_sync('imports');
  return jsonb_build_object('deleted', v_count);
end;
$$;

-- 6) 管理员：成员管理
create or replace function public.app_admin_list_members(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin text;
begin
  v_admin := public._require_member(p_token, true);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'employeeId', m.employee_id, 'role', m.role, 'active', m.active, 'createdAt', m.created_at
    ) order by (m.role = 'admin') desc, m.created_at)
    from public.lab_members m
  ), '[]'::jsonb);
end;
$$;

drop function if exists public.app_admin_create_member(text, text, text);

create or replace function public.app_admin_create_member(p_token text, p_employee_id text, p_password text, p_role text default 'member')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text;
  v_id text := btrim(coalesce(p_employee_id, ''));
  v_pwd text := coalesce(p_password, '');
  v_role text := lower(btrim(coalesce(p_role, 'member')));
begin
  v_admin := public._require_member(p_token, true);
  if v_role not in ('member', 'admin') then
    raise exception using errcode = '22023', message = 'invalid role';
  end if;
  if v_id !~ '^[A-Za-z0-9._-]{2,32}$' then
    raise exception using errcode = '22023', message = 'invalid employee id';
  end if;
  if not public._valid_new_password(v_pwd) then
    raise exception using errcode = '22023', message = 'invalid password';
  end if;
  begin
    insert into public.lab_members (employee_id, password_hash, role, active)
    values (v_id, extensions.crypt(v_pwd, extensions.gen_salt('bf', 10)), v_role, true);
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'member exists';
  end;
  perform public._notify_sync('members');
  return jsonb_build_object('employeeId', v_id, 'role', v_role, 'active', true);
end;
$$;

create or replace function public.app_admin_set_member_active(p_token text, p_employee_id text, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text;
  v_id text := btrim(coalesce(p_employee_id, ''));
  m public.lab_members%rowtype;
begin
  v_admin := public._require_member(p_token, true);
  if p_active is null or v_id = '' then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  select * into m from public.lab_members lm where lower(lm.employee_id) = lower(v_id) limit 1;
  if not found then
    raise exception using errcode = 'P0002', message = 'member not found';
  end if;
  if m.role = 'admin' and p_active = false then
    raise exception using errcode = '22023', message = 'cannot disable admin';
  end if;
  update public.lab_members set active = p_active, updated_at = now() where employee_id = m.employee_id;
  if p_active = false then
    delete from public.lab_sessions where employee_id = m.employee_id;
  end if;
  perform public._notify_sync('members');
  return jsonb_build_object('employeeId', m.employee_id, 'active', p_active);
end;
$$;

create or replace function public.app_admin_reset_password(p_token text, p_employee_id text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text;
  v_pwd text := coalesce(p_password, '');
  m public.lab_members%rowtype;
begin
  v_admin := public._require_member(p_token, true);
  if not public._valid_new_password(v_pwd) then
    raise exception using errcode = '22023', message = 'invalid password';
  end if;
  select * into m from public.lab_members lm
   where lower(lm.employee_id) = lower(btrim(coalesce(p_employee_id, ''))) limit 1;
  if not found then
    raise exception using errcode = 'P0002', message = 'member not found';
  end if;
  update public.lab_members
     set password_hash = extensions.crypt(v_pwd, extensions.gen_salt('bf', 10)), updated_at = now()
   where employee_id = m.employee_id;
  delete from public.lab_sessions where employee_id = m.employee_id;
  perform public._notify_sync('members');
  return jsonb_build_object('employeeId', m.employee_id);
end;
$$;

drop function if exists public.app_admin_update_member(text, text, text, text, text);

create or replace function public.app_admin_update_member(
  p_token text, p_employee_id text, p_new_employee_id text, p_password text, p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text := btrim(coalesce(p_new_employee_id, ''));
  v_role text := lower(btrim(coalesce(p_role, 'member')));
  v_pwd text := coalesce(p_password, '');
  m public.lab_members%rowtype;
  v_others int;
begin
  perform public._require_member(p_token, true);
  if v_role not in ('member', 'admin') then
    raise exception using errcode = '22023', message = 'invalid role';
  end if;
  if v_id !~ '^[A-Za-z0-9._-]{2,32}$' then
    raise exception using errcode = '22023', message = 'invalid employee id';
  end if;
  if v_pwd <> '' and not public._valid_new_password(v_pwd) then
    raise exception using errcode = '22023', message = 'invalid password';
  end if;
  select * into m from public.lab_members lm
   where lower(lm.employee_id) = lower(btrim(coalesce(p_employee_id, ''))) limit 1;
  if not found then
    raise exception using errcode = 'P0002', message = 'member not found';
  end if;
  if m.role = 'admin' and v_role <> 'admin' then
    select count(*) into v_others from public.lab_members lm2
     where lm2.role = 'admin' and lm2.active and lower(lm2.employee_id) <> lower(m.employee_id);
    if v_others = 0 then
      raise exception using errcode = '22023', message = 'cannot demote last admin';
    end if;
  end if;
  if lower(v_id) <> lower(m.employee_id) then
    delete from public.lab_sessions where employee_id = m.employee_id;
  end if;
  begin
    update public.lab_members
       set employee_id = v_id,
           role = v_role,
           password_hash = case when v_pwd <> '' then extensions.crypt(v_pwd, extensions.gen_salt('bf', 10)) else password_hash end,
           updated_at = now()
     where employee_id = m.employee_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'member exists';
  end;
  if v_pwd <> '' then
    delete from public.lab_sessions where employee_id = v_id;
  end if;
  perform public._notify_sync('members');
  return jsonb_build_object('employeeId', v_id, 'role', v_role, 'active', m.active, 'createdAt', m.created_at);
end;
$$;

-- 7) 权限：收回全部表权限（浏览器只能走上面的函数），并显式授权函数给 anon / authenticated
alter table public.lab_members enable row level security;
alter table public.lab_sessions enable row level security;
alter table public.backfocus_records enable row level security;
alter table public.backfocus_settings enable row level security;
alter table public.backfocus_import_logs enable row level security;
alter table public.login_attempts enable row level security;
alter table public.backfocus_audit_logs enable row level security;

revoke all on table public.lab_members, public.lab_sessions, public.backfocus_records, public.backfocus_settings, public.backfocus_import_logs, public.login_attempts, public.backfocus_audit_logs
  from public, anon, authenticated;
grant usage on schema public to anon, authenticated;

revoke all on function public._token_hash(text) from public, anon, authenticated;
revoke all on function public._require_member(text, boolean) from public, anon, authenticated;
revoke all on function public._notify_sync(text) from public, anon, authenticated;
revoke all on function public._valid_new_password(text) from public, anon, authenticated;

revoke all on function public.app_login(text, text) from public;
revoke all on function public.app_me(text) from public;
revoke all on function public.app_logout(text) from public;
revoke all on function public.app_guest_snapshot() from public;
revoke all on function public.app_snapshot(text) from public;
revoke all on function public.apply_backfocus_ops(text, jsonb) from public;
revoke all on function public.app_admin_wipe_records(text) from public;
revoke all on function public.app_import_log_add(text, jsonb) from public;
revoke all on function public.app_admin_import_log_delete(text, uuid) from public;
revoke all on function public.app_admin_import_logs_clear(text) from public;
revoke all on function public.app_admin_list_members(text) from public;
revoke all on function public.app_admin_create_member(text, text, text, text) from public;
revoke all on function public.app_admin_set_member_active(text, text, boolean) from public;
revoke all on function public.app_admin_reset_password(text, text, text) from public;
revoke all on function public.app_admin_update_member(text, text, text, text, text) from public;

grant execute on function public.app_login(text, text) to anon, authenticated;
grant execute on function public.app_guest_snapshot() to anon, authenticated;
grant execute on function public.app_me(text) to anon, authenticated;
grant execute on function public.app_logout(text) to anon, authenticated;
grant execute on function public.app_snapshot(text) to anon, authenticated;
grant execute on function public.apply_backfocus_ops(text, jsonb) to anon, authenticated;
grant execute on function public.app_admin_wipe_records(text) to anon, authenticated;
grant execute on function public.app_import_log_add(text, jsonb) to anon, authenticated;
grant execute on function public.app_admin_import_log_delete(text, uuid) to anon, authenticated;
grant execute on function public.app_admin_import_logs_clear(text) to anon, authenticated;
grant execute on function public.app_admin_list_members(text) to anon, authenticated;
grant execute on function public.app_admin_create_member(text, text, text, text) to anon, authenticated;
grant execute on function public.app_admin_set_member_active(text, text, boolean) to anon, authenticated;
grant execute on function public.app_admin_reset_password(text, text, text) to anon, authenticated;
grant execute on function public.app_admin_update_member(text, text, text, text, text) to anon, authenticated;

-- 确认本项目 Realtime 数据库广播函数可用（缺失时直接报错，避免部署后静默不同步）
do $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then
    raise exception 'realtime.send(jsonb,text,text,boolean) not found in this project';
  end if;
end $$;

-- 8) 运维备注（均可在 SQL Editor 执行）
--   实时同步自检：select realtime.send('{"scope":"records"}'::jsonb, 'changed', 'bf_sync', false);
--   实时同步验证：两个浏览器窗口分别用工号登录，一边新增或修改记录，另一边约 1 秒内自动刷新。
--   查看成员：select employee_id, role, active, created_at from public.lab_members order by created_at;
--   查看会话：select employee_id, created_at, expires_at from public.lab_sessions order by created_at desc;
--   查看导入记录：select id, operator_id, payload->>'imported' as imported, payload->>'skipped' as skipped,
--                       payload->>'failed' as failed, created_at from public.backfocus_import_logs order by created_at desc limit 20;
--   停用成员：update public.lab_members set active = false where lower(employee_id) = lower('A12345');
--              delete from public.lab_sessions where employee_id = 'A12345';
--   恢复成员：update public.lab_members set active = true where lower(employee_id) = lower('A12345');
--   重置密码（SQL 方式）：update public.lab_members
--              set password_hash = extensions.crypt('新密码', extensions.gen_salt('bf', 10))
--              where lower(employee_id) = lower('admin');
--   注意：首次初始化前请把脚本中的 REPLACE_WITH_ADMIN_STRONG_PASSWORD 替换为强密码（至少 10 位且含字母和数字）。
--         登录失败 5 次锁定 10 分钟；解锁：delete from public.login_attempts where employee_id_lower = lower('工号');
--         审计日志查询：select created_at, operator_id, action, target_id, detail from public.backfocus_audit_logs order by created_at desc limit 100;
