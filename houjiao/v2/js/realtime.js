/* Supabase Realtime 订阅：只接收“数据有变更”的公共广播信号（不含任何业务数据），
   收到后由 app.js 重新拉取受控快照。原生 WebSocket，不引入额外依赖。 */
(function (root) {
  'use strict';
  const config = root.BF_SUPABASE_CONFIG || {};
  const TOPIC = 'realtime:' + (config.realtimeTopic || 'bf_sync');
  const HEARTBEAT_MS = 25000;
  const MAX_RETRY_MS = 15000;
  let ws = null;
  let active = false;
  let joined = false;
  let joinRef = null;
  let refSeq = 0;
  let retryTimer = 0;
  let retryDelay = 1000;
  let hbTimer = 0;
  let bound = false;
  let handlers = { onSignal: null, onStatus: null };

  function endpoint() {
    const base = String(config.url || '').replace(/\/+$/, '').replace(/^http/i, 'ws');
    if (!base || !config.publishableKey) return '';
    return base + '/realtime/v1/websocket?apikey=' + encodeURIComponent(config.publishableKey) + '&vsn=1.0.0';
  }
  function nextRef() { refSeq += 1; return String(refSeq); }
  function send(msg) {
    try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); } catch (e) { /* 发送失败由重连兜底 */ }
  }
  function emitStatus(s) { try { if (handlers.onStatus) handlers.onStatus(s); } catch (e) { /* 忽略回调错误 */ } }
  function clearHeartbeat() { if (hbTimer) { clearInterval(hbTimer); hbTimer = 0; } }
  function startHeartbeat() {
    clearHeartbeat();
    hbTimer = setInterval(() => {
      send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: nextRef() });
    }, HEARTBEAT_MS);
  }

  function handleMessage(raw) {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.event === 'phx_reply') {
      if (String(m.ref) !== String(joinRef)) return;
      if (m.payload && m.payload.status === 'ok') {
        joined = true;
        retryDelay = 1000;
        emitStatus('connected');
      } else {
        joined = false;
        emitStatus('error');
        dropSocket(true);
      }
      return;
    }
    if (m.event === 'heartbeat') {
      send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: m.ref || nextRef() });
      return;
    }
    if (m.topic !== TOPIC) return;
    if (m.event === 'broadcast') {
      const p = m.payload || {};
      if (p.event && p.event !== 'changed') return;
      const data = p.payload && typeof p.payload === 'object' ? p.payload : {};
      const scope = ['records', 'settings', 'members', 'imports'].includes(data.scope) ? data.scope : 'records';
      try { if (handlers.onSignal) handlers.onSignal(scope); } catch (e) { /* 忽略回调错误 */ }
      return;
    }
    if (m.event === 'phx_error' || m.event === 'phx_close') {
      joined = false;
      emitStatus('closed');
      dropSocket(true);
    }
  }

  function dropSocket(shouldRetry) {
    clearHeartbeat();
    joined = false;
    joinRef = null;
    const old = ws;
    ws = null;
    if (old) {
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch (e) { /* 忽略 */ }
    }
    if (shouldRetry) scheduleReconnect();
  }

  function scheduleReconnect() {
    if (!active || retryTimer) return;
    const delay = retryDelay;
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      if (active && !ws) openSocket();
    }, delay);
  }

  function openSocket() {
    if (!active || ws) return;
    const url = endpoint();
    if (!url || typeof root.WebSocket !== 'function') { emitStatus('unsupported'); return; }
    let sock;
    try { sock = new root.WebSocket(url); } catch (e) { emitStatus('error'); scheduleReconnect(); return; }
    ws = sock;
    joined = false;
    sock.onopen = () => {
      if (ws !== sock) return;
      retryDelay = 1000;
      joinRef = nextRef();
      send({
        topic: TOPIC,
        event: 'phx_join',
        payload: {
          config: {
            broadcast: { ack: false, self: false },
            presence: { key: '' },
            postgres_changes: []
          }
        },
        ref: joinRef,
        join_ref: joinRef
      });
      startHeartbeat();
    };
    sock.onmessage = ev => { if (ws === sock) handleMessage(ev.data); };
    sock.onerror = () => { /* onclose 会接手重连 */ };
    sock.onclose = () => { if (ws === sock) { joined = false; emitStatus('closed'); dropSocket(true); } };
  }

  /* 切回页面 / 恢复网络时立即重连或补心跳，避免睡眠期间断链后干等退避 */
  function nudge() {
    if (!active) return;
    if (ws && joined) {
      send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: nextRef() });
      return;
    }
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
    retryDelay = 1000;
    if (ws) dropSocket(false);
    openSocket();
  }

  function connect(opts) {
    const o = opts || {};
    if (o.onSignal) handlers.onSignal = o.onSignal;
    if (o.onStatus) handlers.onStatus = o.onStatus;
    active = true;
    retryDelay = 1000;
    if (!bound) {
      bound = true;
      root.addEventListener('online', () => { if (active) nudge(); });
    }
    if (!ws) openSocket(); else nudge();
  }

  function disconnect() {
    active = false;
    retryDelay = 1000;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
    dropSocket(false);
    emitStatus('closed');
  }

  root.BFRealtime = {
    connect,
    disconnect,
    nudge,
    isConnected: () => !!(ws && joined && ws.readyState === 1)
  };
})(window);
