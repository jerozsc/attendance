/* 云端共享数据客户端：浏览器不直接读写数据表，所有读写都经数据库受控函数（RPC）执行。
   这里只保存公开的 Supabase URL 与 publishable key；登录会话令牌由数据库签发并校验。 */
(function (root) {
  'use strict';
  const config = root.BF_SUPABASE_CONFIG || {};
  const STORE_KEY = 'bf_session_v1';
  const GUEST_KEY = 'bf_guest_v1';
  let session = null;   // { token, employeeId, role, expiresAt }
  let guest = false;
  let writeDepth = 0;   // 正在进行的本地写入请求数
  let lastWriteAt = 0;  // 最近一次本地写入开始/结束时刻，用于忽略自己触发的变更信号
  function trackWrite(task) {
    writeDepth += 1;
    lastWriteAt = Date.now();
    return Promise.resolve().then(task).finally(() => {
      writeDepth -= 1;
      if (writeDepth === 0) lastWriteAt = Date.now();
    });
  }

  function store(kind, key, val) {
    try {
      const s = kind === 'local' ? root.localStorage : root.sessionStorage;
      if (val == null) s.removeItem(key); else s.setItem(key, val);
    } catch (e) { /* 隐私模式等场景忽略存储失败 */ }
  }
  function read(kind, key) {
    try { return (kind === 'local' ? root.localStorage : root.sessionStorage).getItem(key); } catch (e) { return null; }
  }
  function readSession() {
    const raw = read('local', STORE_KEY);
    if (!raw) return null;
    try {
      const s = JSON.parse(raw);
      if (!s || typeof s.token !== 'string' || !s.token) return null;
      if (s.expiresAt && Date.parse(s.expiresAt) <= Date.now()) { store('local', STORE_KEY, null); return null; }
      return s;
    } catch (e) { store('local', STORE_KEY, null); return null; }
  }
  function saveSession(s) {
    session = s || null;
    store('local', STORE_KEY, session ? JSON.stringify(session) : null);
  }
  function signOutLocal() {
    session = null; guest = false;
    store('local', STORE_KEY, null);
    store('session', GUEST_KEY, null);
  }
  function token() {
    if (session && session.token) return session.token;
    const s = readSession();
    if (s) { session = s; return s.token; }
    return '';
  }
  function sessionInfo() {
    const s = session && session.token ? session : readSession();
    if (!s) return null;
    return { employeeId: s.employeeId || '', role: s.role || '', expiresAt: s.expiresAt || null };
  }

  function friendly(code, serverMsg, ctx) {
    const c = String(code || ''), msg = String(serverMsg || '');
    if (/too many attempts/i.test(msg)) return '登录尝试次数过多，请稍后重试';
    if (c === '28000' || /invalid credentials/i.test(msg)) return ctx === 'login' ? '工号或密码错误' : '登录已过期，请重新登录';
    if (/login required/i.test(msg)) return '登录已过期，请重新登录';
    if (c === '42501' || /admin required/i.test(msg)) return ctx === 'admin' ? '仅管理员可执行此操作' : '当前账号无权执行此操作';
    if (c === '23505' || /member exists/i.test(msg)) return '该工号已存在';
    if (/import log not found/i.test(msg)) return '导入记录不存在，可能已被清理';
    if (c === 'P0002' || /member not found/i.test(msg)) return '成员不存在，可能已被移除';
    if (c === '22023') {
      if (/invalid role/i.test(msg)) return '角色无效';
      if (/cannot demote last admin/i.test(msg)) return '至少保留一名启用的管理员';
      if (/invalid employee id/i.test(msg)) return '工号格式不正确（2–32 位字母、数字、. _ -）';
      if (/invalid password/i.test(msg)) return '密码需为 8–72 位，且包含字母和数字';
      if (/cannot disable admin/i.test(msg)) return '管理员账号不可停用';
      if (/invalid operation batch/i.test(msg)) return '提交的数据批次无效';
      if (/operation batch too large/i.test(msg)) return '单次提交的数据过多，请减少后重试';
      if (/invalid settings payload/i.test(msg)) return '规则数据无效，请刷新后重试';
      if (/invalid import log payload/i.test(msg)) return '导入记录数据格式有误';
      if (/invalid record payload|invalid operation|unknown operation/i.test(msg)) return '记录数据格式有误，本次操作未保存';
      if (/invalid request/i.test(msg)) return '请求参数无效';
      return '提交的数据格式有误';
    }
    if (c === '40001' || /record changed|settings changed/i.test(msg)) return '数据刚被其他成员修改，已刷新，请重试';
    if (c === '42P01' || c === 'PGRST205') return '数据表尚未初始化，请先执行项目提供的 Supabase SQL';
    if (c === 'PGRST202' || c === '42883') return '数据库函数尚未创建或版本过旧，请先执行项目提供的 Supabase SQL';
    if (c === 'PGRST301' || /JWT|permission denied|row-level security/i.test(msg)) return '当前账号无权访问共享数据，请联系管理员';
    if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(msg)) return '网络连接失败，请检查网络后重试';
    return '云端操作失败，请稍后重试';
  }

  async function rpc(name, args, ctx) {
    const url = String(config.url || '').replace(/\/+$/, '');
    if (!url || !config.publishableKey) throw new Error('云端配置缺失');
    let res;
    try {
      res = await root.fetch(url + '/rest/v1/rpc/' + encodeURIComponent(name), {
        method: 'POST',
        headers: {
          'apikey': config.publishableKey,
          'Authorization': 'Bearer ' + config.publishableKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(args || {})
      });
    } catch (e) {
      const err = new Error(friendly('', (e && e.message) || 'Failed to fetch', ctx));
      err.sqlState = '';
      throw err;
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { /* 非 JSON 响应按错误处理 */ }
    if (!res.ok) {
      const code = (data && (data.code || '')) || '';
      const msg = (data && (data.message || data.error_description || data.hint)) || text || ('HTTP ' + res.status);
      const err = new Error(friendly(code, msg, ctx));
      err.sqlState = code;
      throw err;
    }
    return data;
  }

  async function signIn(employeeId, password) {
    const id = String(employeeId == null ? '' : employeeId).trim();
    if (!/^[A-Za-z0-9._-]{2,32}$/.test(id)) throw new Error('工号格式不正确（2–32 位字母、数字、. _ -）');
    if (!password) throw new Error('请输入密码');
    const data = await rpc('app_login', { p_employee_id: id, p_password: password }, 'login');
    if (!data || !data.token) throw new Error('登录失败，请稍后重试');
    guest = false;
    store('session', GUEST_KEY, null);
    saveSession({
      token: data.token,
      employeeId: data.employeeId || id,
      role: data.role || 'member',
      expiresAt: data.expiresAt || null
    });
    return { employeeId: session.employeeId, role: session.role };
  }

  function enterGuest() {
    signOutLocal();
    guest = true;
    store('session', GUEST_KEY, '1');
    return { employeeId: '访客', role: 'guest' };
  }

  async function restore() {
    const s = readSession();
    if (s) {
      session = s;
      try {
        const me = await rpc('app_me', { p_token: s.token }, 'member');
        if (!me || !me.employeeId) { signOutLocal(); return null; }
        saveSession({
          token: s.token,
          employeeId: me.employeeId,
          role: me.role || s.role || 'member',
          expiresAt: me.expiresAt || s.expiresAt || null
        });
        guest = false;
        return { employeeId: session.employeeId, role: session.role };
      } catch (err) {
        if (err.sqlState === '28000' || /登录已过期|工号或密码错误/.test(String(err.message || ''))) {
          signOutLocal();
          return null;
        }
        throw err;
      }
    }
    if (read('session', GUEST_KEY) === '1') {
      guest = true;
      return { employeeId: '访客', role: 'guest' };
    }
    return null;
  }

  async function signOut() {
    const t = token();
    try { if (t) await rpc('app_logout', { p_token: t }, 'logout'); } catch (e) { /* 本地会话仍清除 */ }
    signOutLocal();
  }

  async function snapshot() {
    if (guest) return rpc('app_guest_snapshot', {}, 'guest');
    const t = token();
    if (!t) throw new Error('请先登录');
    return rpc('app_snapshot', { p_token: t }, 'member');
  }

  async function apply(ops) {
    if (guest) throw new Error('访客仅可查看数据，无法执行此操作');
    const t = token();
    if (!t) throw new Error('请先登录');
    return trackWrite(() => rpc('apply_backfocus_ops', { p_token: t, p_ops: ops }, 'member'));
  }

  async function addImportLog(payload) {
    return trackWrite(() => rpc('app_import_log_add', { p_token: token(), p_payload: payload || {} }, 'member'));
  }
  async function adminDeleteImportLog(id) {
    return trackWrite(() => rpc('app_admin_import_log_delete', { p_token: token(), p_id: id }, 'admin'));
  }
  async function adminClearImportLogs() {
    return trackWrite(() => rpc('app_admin_import_logs_clear', { p_token: token() }, 'admin'));
  }
  async function adminWipeRecords() {
    return trackWrite(() => rpc('app_admin_wipe_records', { p_token: token() }, 'admin'));
  }

  async function adminListMembers() {
    const data = await rpc('app_admin_list_members', { p_token: token() }, 'admin');
    return Array.isArray(data) ? data : [];
  }
  async function adminCreateMember(employeeId, password, role) {
    return trackWrite(() => rpc('app_admin_create_member', { p_token: token(), p_employee_id: employeeId, p_password: password, p_role: role || 'member' }, 'admin'));
  }
  async function adminSetMemberActive(employeeId, active) {
    return trackWrite(() => rpc('app_admin_set_member_active', { p_token: token(), p_employee_id: employeeId, p_active: !!active }, 'admin'));
  }
  async function adminResetPassword(employeeId, password) {
    return trackWrite(() => rpc('app_admin_reset_password', { p_token: token(), p_employee_id: employeeId, p_password: password }, 'admin'));
  }
  async function adminUpdateMember(employeeId, patch) {
    return trackWrite(() => rpc('app_admin_update_member', {
      p_token: token(), p_employee_id: employeeId,
      p_new_employee_id: patch.employeeId,
      p_password: patch.password || null,
      p_role: patch.role || 'member'
    }, 'admin'));
  }

  root.BFCloud = {
    init() {
      if (!config || !config.url || !config.publishableKey) throw new Error('云端配置缺失');
      return true;
    },
    signIn, enterGuest, restore, signOut, snapshot, apply, sessionInfo,
    addImportLog, adminDeleteImportLog, adminClearImportLogs, adminWipeRecords,
    adminListMembers, adminCreateMember, adminSetMemberActive, adminResetPassword, adminUpdateMember,
    isGuest: () => guest,
    isWriting: () => writeDepth > 0,
    lastWriteAt: () => lastWriteAt,
    token
  };
})(window);
