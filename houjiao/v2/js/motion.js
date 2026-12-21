/* 动效层：anime.js v4 统一管理界面过渡（进入/切换/弹窗/抽屉/下拉/列表/数字滚动）
   系统“动画效果”关闭（prefers-reduced-motion）时仍播放，动画结束后清理内联样式 */
(function () {
  'use strict';
  const A = window.anime;
  const hasAnime = !!(A && typeof A.animate === 'function');
  const mqNarrow = window.matchMedia ? window.matchMedia('(max-width: 980px)') : null;
  const enabled = () => hasAnime;
  const running = new WeakMap();

  function toTargets(t) {
    if (typeof t === 'string') return Array.from(document.querySelectorAll(t));
    if (!t) return [];
    if (typeof Element !== 'undefined' && t instanceof Element) return [t];
    if (typeof t.length === 'number' && typeof t !== 'string' && !t.nodeType) return Array.from(t);
    return [t];
  }
  function stop(el) {
    if (!el || el.nodeType !== 1) return;
    const a = running.get(el);
    if (a) { try { a.cancel(); } catch (e) { /* 忽略 */ } running.delete(el); }
  }
  function clear(el, props) {
    if (!el || !el.style) return;
    props.forEach(p => el.style.removeProperty(p));
  }
  /* 统一执行：取消同元素旧动画 → 创建动画 → 完成后清理内联样式 */
  function run(targets, params, cleanup) {
    const els = toTargets(targets);
    if (!els.length || !enabled()) return null;
    els.forEach(stop);
    const p = Object.assign({}, params);
    const done = p.onComplete;
    p.onComplete = function () {
      els.forEach(el => {
        if (el && el.nodeType === 1) {
          running.delete(el);
          if (cleanup) clear(el, cleanup);
        }
      });
      if (done) done.apply(this, arguments);
    };
    let anim;
    try { anim = A.animate(els, p); } catch (e) { return null; }
    els.forEach(el => { if (el && el.nodeType === 1) running.set(el, anim); });
    return anim;
  }

  /* 按钮按压反馈（事件委托） */
  function bindPress() {
    document.addEventListener('pointerdown', e => {
      if (e.button !== undefined && e.button !== 0) return;
      const el = e.target && e.target.closest ? e.target.closest('.btn, .icon-btn, .pg, .stab, .nav-item') : null;
      if (!el || el.disabled || !enabled()) return;
      run(el, { scale: [0.97, 1], duration: 230, ease: 'out(2)' }, ['transform']);
    }, { passive: true });
  }

  /* 登录页入场 */
  function enterAuth() {
    const panel = document.querySelector('.auth-panel');
    if (!panel || !enabled()) return;
    run(panel, { opacity: [0, 1], translateY: [12, 0], duration: 380, ease: 'out(3)' }, ['opacity', 'transform']);
    const kids = Array.from(panel.children).filter(el => el.offsetParent !== null);
    if (kids.length) {
      run(kids, {
        opacity: [0, 1], translateY: [8, 0], duration: 300,
        delay: A.stagger(36, { start: 70 }), ease: 'out(2)'
      }, ['opacity', 'transform']);
    }
  }
  function shake(el) {
    if (!el || !enabled()) return;
    run(el, { translateX: [0, -5, 4, -3, 2, 0], duration: 320, ease: 'inOut(2)' }, ['transform']);
  }

  /* 主界面入场（桌面端侧栏/顶栏） */
  function enterApp() {
    if (!enabled()) return;
    const narrow = !!(mqNarrow && mqNarrow.matches);
    const sid = document.getElementById('sidebar');
    const top = document.querySelector('.topbar');
    if (sid && !narrow) run(sid, { opacity: [0, 1], translateX: [-14, 0], duration: 360, ease: 'out(3)' }, ['opacity', 'transform']);
    if (top) run(top, { opacity: [0, 1], translateY: [-8, 0], duration: 300, delay: 40, ease: 'out(3)' }, ['opacity', 'transform']);
  }

  /* 视图切换入场：标题轻移 + 各区块错峰上浮 */
  function enterView(viewEl) {
    if (!viewEl || !enabled()) return;
    const title = document.getElementById('pageTitle');
    if (title) run(title, { opacity: [0.25, 1], translateX: [-6, 0], duration: 240, ease: 'out(2)' }, ['opacity', 'transform']);
    const secs = Array.from(viewEl.children).filter(el => el.offsetParent !== null);
    if (secs.length) {
      run(secs, {
        opacity: [0, 1], translateY: [10, 0], duration: 320,
        delay: A.stagger(42, { start: 20 }), ease: 'out(3)'
      }, ['opacity', 'transform']);
    }
  }

  /* 侧栏激活指示条：在菜单项之间滑动 */
  function navActive(btn) {
    const ind = document.getElementById('navInd');
    if (!ind) return;
    if (!btn || !btn.offsetParent) { ind.style.opacity = '0'; return; }
    const to = btn.offsetTop + (btn.offsetHeight - ind.offsetHeight) / 2;
    const prev = parseFloat(ind.dataset.pos);
    ind.style.top = to + 'px';
    ind.style.opacity = '1';
    ind.dataset.pos = String(to);
    if (!enabled() || !isFinite(prev) || Math.abs(prev - to) < 1) return;
    run(ind, { translateY: [prev - to, 0], duration: 280, ease: 'out(3)' }, ['transform']);
  }

  /* 列表 / 表格行错峰入场（延迟封顶，避免长列表拖沓） */
  function rows(root, selector) {
    const box = typeof root === 'string' ? document.querySelector(root) : root;
    if (!box || !enabled()) return;
    const items = Array.from(box.querySelectorAll(selector || 'tbody tr')).slice(0, 40);
    if (!items.length) return;
    run(items, {
      opacity: [0, 1], translateY: [6, 0], duration: 240,
      delay: function (el, i) { return Math.min(i, 12) * 16; }, ease: 'out(2)'
    }, ['opacity', 'transform']);
  }
  /* 新出现的卡片/队列项错峰入场 */
  function enterNew(root, selector, oldKeys) {
    const box = typeof root === 'string' ? document.querySelector(root) : root;
    if (!box || !enabled()) return;
    const items = Array.from(box.querySelectorAll(selector)).filter(el => !oldKeys || !oldKeys.has(el.dataset.key));
    if (!items.length) return;
    run(items, {
      opacity: [0, 1], translateY: [10, 0], scale: [0.99, 1], duration: 280,
      delay: A.stagger(58), ease: 'out(3)'
    }, ['opacity', 'transform']);
  }

  /* KPI 数字滚动 + 卡片错峰 */
  function countUp(root) {
    const box = typeof root === 'string' ? document.querySelector(root) : root;
    if (!box || !enabled()) return;
    Array.from(box.querySelectorAll('.kpi-val')).forEach(el => {
      let node = null;
      for (let i = 0; i < el.childNodes.length; i++) {
        const n = el.childNodes[i];
        if (n.nodeType === 3 && /\d/.test(n.nodeValue)) { node = n; break; }
      }
      if (!node) return;
      const raw = node.nodeValue;
      const m = /^(\s*)(\d+(?:\.\d+)?)([\s\S]*)$/.exec(raw);
      if (!m) return;
      const target = parseFloat(m[2]);
      if (!(target > 0)) return;
      const dec = (m[2].split('.')[1] || '').length;
      const obj = { v: 0 };
      run(obj, {
        v: [0, target], duration: 520, ease: 'out(3)',
        onUpdate: function () { node.nodeValue = m[1] + obj.v.toFixed(dec) + m[3]; },
        onComplete: function () { node.nodeValue = raw; }
      }, null);
    });
    const cards = Array.from(box.querySelectorAll('.kpi'));
    if (cards.length) {
      run(cards, {
        opacity: [0, 1], translateY: [8, 0], duration: 300,
        delay: A.stagger(45, { start: 60 }), ease: 'out(3)'
      }, ['opacity', 'transform']);
    }
  }

  function pop(el) {
    if (!el || !enabled()) return;
    run(el, { scale: [0.86, 1], duration: 260, ease: 'out(3)' }, ['transform']);
  }
  function fade(el, from) {
    if (!el || !enabled()) return;
    run(el, { opacity: [from == null ? 0.35 : from, 1], duration: 180, ease: 'out(2)' }, ['opacity']);
  }
  function panelIn(el) {
    if (!el || !enabled()) return;
    run(el, { opacity: [0, 1], translateY: [6, 0], duration: 220, ease: 'out(3)' }, ['opacity', 'transform']);
  }

  /* Toast：入场 + 已有提示上移补位 + 退场 */
  function toastIn(wrap, el) {
    if (!wrap) return;
    if (!enabled()) { wrap.appendChild(el); return; }
    const existing = Array.from(wrap.children);
    const before = existing.map(c => c.getBoundingClientRect().top);
    wrap.appendChild(el);
    existing.forEach((c, i) => {
      const delta = before[i] - c.getBoundingClientRect().top;
      if (delta) run(c, { translateY: [delta, 0], duration: 240, ease: 'out(2)' }, ['transform']);
    });
    run(el, { opacity: [0, 1], translateX: [26, 0], scale: [0.96, 1], duration: 280, ease: 'out(3)' }, ['opacity', 'transform']);
  }
  function toastOut(el) {
    if (!el || !el.isConnected) return;
    if (!enabled()) { el.remove(); return; }
    run(el, {
      opacity: [1, 0], translateX: [0, 18], scale: [1, 0.97], duration: 190, ease: 'in(2)',
      onComplete: function () { el.remove(); }
    }, ['opacity', 'transform']);
  }

  /* 弹窗 */
  function modalOpen(el) {
    if (!el) return;
    delete el.dataset.closing;
    el.style.removeProperty('pointer-events');
    el.hidden = false;
    if (!enabled()) return;
    run(el, { opacity: [0, 1], duration: 170, ease: 'out(2)' }, ['opacity']);
    const panel = el.querySelector('.modal-panel');
    if (panel) {
      run(panel, { opacity: [0, 1], translateY: [12, 0], scale: [0.97, 1], duration: 260, ease: 'out(3)' }, ['opacity', 'transform']);
    }
    const metrics = el.querySelectorAll('.metric');
    if (metrics.length) {
      run(metrics, {
        opacity: [0, 1], translateY: [8, 0], scale: [0.97, 1], duration: 260,
        delay: A.stagger(45, { start: 90 }), ease: 'out(3)'
      }, ['opacity', 'transform']);
    }
    const fields = el.querySelectorAll('.form-grid .field');
    if (fields.length) {
      run(fields, {
        opacity: [0, 1], translateY: [6, 0], duration: 240,
        delay: A.stagger(20, { start: 60 }), ease: 'out(2)'
      }, ['opacity', 'transform']);
    }
  }
  function modalClose(el, done) {
    if (!el || el.hidden) { if (done) done(); return; }
    if (!enabled()) { el.hidden = true; if (done) done(); return; }
    if (el.dataset.closing === '1') { if (done) done(); return; }
    el.dataset.closing = '1';
    el.style.pointerEvents = 'none';
    const panel = el.querySelector('.modal-panel');
    const finish = function () {
      if (el.dataset.closing !== '1') return;
      delete el.dataset.closing;
      el.style.removeProperty('pointer-events');
      el.style.removeProperty('opacity');
      if (panel) { panel.style.removeProperty('opacity'); panel.style.removeProperty('transform'); }
      el.hidden = true;
      if (done) done();
    };
    if (panel) run(panel, { translateY: [0, 8], scale: [1, 0.98], duration: 160, ease: 'in(2)' }, ['transform']);
    run(el, { opacity: [1, 0], duration: 160, ease: 'in(2)', onComplete: finish }, ['opacity']);
  }

  /* 移动端抽屉侧栏 */
  function drawer(open, sidebar, mask) {
    if (!sidebar || !mask) return;
    if (open) {
      sidebar.classList.add('open');
      mask.classList.add('show');
      if (!enabled()) { sidebar.style.removeProperty('transform'); mask.style.removeProperty('opacity'); return; }
      run(mask, { opacity: [0, 1], duration: 200, ease: 'out(2)' }, ['opacity']);
      const w = sidebar.offsetWidth || 216;
      run(sidebar, { translateX: [-w, 0], duration: 260, ease: 'out(3)' }, ['transform']);
      return;
    }
    if (!sidebar.classList.contains('open')) return;
    if (!enabled()) {
      sidebar.classList.remove('open');
      mask.classList.remove('show');
      sidebar.style.removeProperty('transform');
      mask.style.removeProperty('opacity');
      return;
    }
    const w = sidebar.offsetWidth || 216;
    run(mask, { opacity: [1, 0], duration: 170, ease: 'in(2)' }, ['opacity']);
    run(sidebar, {
      translateX: [0, -w], duration: 200, ease: 'in(2)',
      onComplete: function () { sidebar.classList.remove('open'); mask.classList.remove('show'); }
    }, ['transform']);
  }

  /* 下拉面板（镜头型号组合框 / 月份多选） */
  function dropdown(panel) {
    if (!panel || !enabled()) return;
    run(panel, { opacity: [0, 1], translateY: [-6, 0], duration: 190, ease: 'out(3)' }, ['opacity', 'transform']);
  }

  /* 首次连接数据库时的呼吸提示 */
  let loadAnim = null;
  function loading(on) {
    const el = document.getElementById('authLoading');
    if (loadAnim) {
      try { loadAnim.cancel(); } catch (e) { /* 忽略 */ }
      loadAnim = null;
      if (el) el.style.removeProperty('opacity');
    }
    if (!on || !enabled() || !el) return;
    try {
      loadAnim = A.animate(el, { opacity: [1, 0.45], duration: 850, loop: true, alternate: true, ease: 'inOut(2)' });
    } catch (e) { loadAnim = null; }
  }

  function init() {
    bindPress();
  }

  window.BFMotion = {
    init: init, enabled: enabled,
    enterAuth: enterAuth, enterApp: enterApp, enterView: enterView,
    shake: shake, navActive: navActive,
    rows: rows, enterNew: enterNew, countUp: countUp,
    pop: pop, fade: fade, panelIn: panelIn,
    toastIn: toastIn, toastOut: toastOut,
    modalOpen: modalOpen, modalClose: modalClose,
    drawer: drawer, dropdown: dropdown, loading: loading
  };
})();
