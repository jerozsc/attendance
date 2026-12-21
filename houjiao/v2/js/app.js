/* 应用主逻辑：路由、总览、推移分析、数据台账、报告导入、设置 */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const D = window.BFData;
  const P = window.BFParser;
  const C = window.BFCharts;
  const svg = window.iconSvg;
  const M = window.BFMotion || null;
  const ic = name => '<span class="ic">' + svg(name) + '</span>';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pwdOk = p => p.length >= 8 && p.length <= 72 && /[A-Za-z]/.test(p) && /[0-9]/.test(p);
  const fmt = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? '—' : Number(v).toFixed(2);
  const pad2 = n => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  const stamp = () => { const d = new Date(); return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes()); };
  const uniq = arr => Array.from(new Set(arr.filter(Boolean)));
  const byDateDesc = (a, b) => String(b.testDate || '').localeCompare(String(a.testDate || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  const byDateAsc = (a, b) => String(a.testDate || '').localeCompare(String(b.testDate || '')) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  const VIEWS = ['dashboard', 'trend', 'reports', 'records', 'import', 'imports', 'settings'];
  const GUEST_VIEWS = ['dashboard', 'trend'];
  const PAGE_TITLES = {};
  let currentUser = null; // { employeeId, role: 'admin' | 'member' | 'guest' }
  const isGuest = () => !!currentUser && currentUser.role === 'guest';
  const isAdmin = () => !!currentUser && currentUser.role === 'admin';
  const canEdit = () => !!currentUser && !isGuest();
  const allowedViews = () => (isGuest() ? GUEST_VIEWS : VIEWS);

  const emptyTrend = () => ({ customer: '', model: '', purpose: '', reportType: '', purposeSet: false, period: '', monthSel: [], periodQuarter: '', periodYear: '', monthOpen: false });
  const emptyReportFilters = () => ({ customer: '', type: '', sub: '', verdict: '', from: '', to: '', q: '' });
  const state = {
    view: 'dashboard',
    dashGroup: 'customer',
    trend: emptyTrend(),
    filters: { q: '', customer: '', model: '', purpose: '', verdict: '', from: '', to: '' },
    reportFilters: emptyReportFilters(),
    page: 1,
    pageSize: 10,
    queue: [],
    batchCustomer: '',
    importLogFilters: { q: '', operator: '', customer: '', status: '', from: '', to: '' },
    importLogPage: 1,
    importLogPageSize: 10,
    importLogDetailId: null,
    editingId: null,
    detailId: null,
    settingsTab: 'rules',
    members: null,
    memberSeq: 0,
    pwdTarget: ''
  };

  /* ============ 基础 UI ============ */
  function toast(msg, tone, icon) {
    const el = document.createElement('div');
    el.className = 'toast ' + (tone || 'ok');
    el.innerHTML = svg(icon || (tone === 'bad' ? 'circle-x' : tone === 'warn' ? 'alert-triangle' : 'circle-check')) + '<span>' + esc(msg) + '</span>';
    if (M) M.toastIn($('#toastWrap'), el); else $('#toastWrap').appendChild(el);
    setTimeout(() => { if (M) M.toastOut(el); else el.remove(); }, 3200);
  }
  function badge(v) {
    if (v === '合格') return '<span class="badge badge-ok">合格</span>';
    if (v === '预警') return '<span class="badge badge-warn">预警</span>';
    if (v === '不合格') return '<span class="badge badge-bad">不合格</span>';
    return '<span class="badge badge-muted">待判定</span>';
  }
  const valCls = (r, k) => { const s = D.metricState(r, k); return s === 'bad' ? ' val-bad' : s === 'warn' ? ' val-warn' : ''; };
  const numOrNull = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);
  function limitLine(lim, withRule) {
    if (!lim || lim.limitMax == null || lim.limitAve == null) return esc((lim && lim.ruleName) || '待判定') + (lim && lim.warn ? ' · ' + esc(lim.warn) : '');
    const hasWarn = lim.warnMax != null || lim.warnAve != null;
    const p = (hasWarn ? '目标' : '上限') + ' 最大&lt;' + fmt(lim.limitMax) + ' / 最小&gt;' + fmt(lim.limitMin) + ' / 均值&lt;' + fmt(lim.limitAve);
    const w = hasWarn ? ' · 预警 ' + fmt(lim.warnMax) + ' / ' + fmt(lim.warnMin) + ' / ' + fmt(lim.warnAve) : '';
    return p + w + ' μm' + (withRule && lim.ruleName ? '（' + esc(lim.ruleName) + '）' : '');
  }
  function withBusy(btn, task) {
    if (btn && btn.disabled) return Promise.resolve();
    if (btn) btn.disabled = true;
    return Promise.resolve().then(task).catch(err => {
      toast((err && err.message) || '操作失败，请稍后重试', 'bad', 'circle-x');
    }).finally(() => { if (btn && btn.isConnected) btn.disabled = false; });
  }
  function fillSelect(el, pairs, value) {
    el.innerHTML = pairs.map(p => '<option value="' + esc(p[0]) + '">' + esc(p[1]) + '</option>').join('');
    el.value = pairs.some(p => String(p[0]) === String(value)) ? String(value) : String(pairs[0][0]);
    return el.value;
  }
  /* ============ 可输入下拉（模糊搜索） ============ */
  const combos = new WeakMap();
  function mountCombo(input, cfg) {
    const wrap = input.closest('.combo');
    const list = wrap.querySelector('.combo-list');
    const btn = wrap.querySelector('.combo-btn');
    let items = [], active = -1, opened = false, showAll = false;
    const norm = s => String(s || '').trim().toLowerCase();
    const visible = () => {
      if (showAll) return items.slice();
      const q = norm(input.value);
      if (!q) return items.slice();
      const exact = items.find(it => norm(it) === q);
      return exact ? [exact] : items.filter(it => norm(it).includes(q));
    };
    function paint() {
      const src = visible();
      active = -1;
      list.innerHTML = src.length
        ? src.map(it => '<div class="combo-item' + (it === input.dataset.value ? ' selected' : '') + '" role="option" data-val="' + esc(it) + '">' + esc(it) + '</div>').join('')
        : '<div class="combo-empty">无匹配型号</div>';
    }
    function open() {
      paint();
      opened = true;
      wrap.classList.add('open');
      const wasHidden = list.hidden;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      if (btn) btn.setAttribute('aria-expanded', 'true');
      if (wasHidden && M) M.dropdown(list);
    }
    function close() {
      opened = false;
      showAll = false;
      wrap.classList.remove('open');
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    function pick(val) {
      input.value = val || '';
      input.dataset.value = val || '';
      close();
      cfg.onPick(val || '');
    }
    function commit() {
      const q = norm(input.value);
      const exact = items.find(it => norm(it) === q);
      if (exact) { if (input.dataset.value !== exact) pick(exact); else close(); return; }
      if (cfg.autoPick) {
        const hit = q ? items.find(it => norm(it).includes(q)) : '';
        if (hit) pick(hit);
        else { input.value = input.dataset.value || ''; close(); }
        return;
      }
      const text = input.value.trim();
      input.dataset.value = '';
      close();
      if (cfg.onText) cfg.onText(text);
    }
    const openFromInput = () => {
      if (opened) return;
      showAll = false;
      open();
    };
    input.addEventListener('focus', openFromInput);
    input.addEventListener('click', openFromInput);
    input.addEventListener('input', () => {
      showAll = false;
      if (!opened) open(); else paint();
      if (cfg.onType) cfg.onType(input.value);
    });
    if (btn) {
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', e => {
        e.preventDefault();
        if (opened && showAll) { close(); return; }
        showAll = true;
        open();
        input.focus();
      });
    }
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!opened) open();
        const nodes = list.querySelectorAll('.combo-item');
        if (!nodes.length) return;
        active = e.key === 'ArrowDown' ? Math.min(nodes.length - 1, active + 1) : Math.max(0, active - 1);
        nodes.forEach((n, i) => n.classList.toggle('active', i === active));
        nodes[active].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const nodes = list.querySelectorAll('.combo-item');
        if (opened && active >= 0 && nodes[active]) pick(nodes[active].dataset.val);
        else commit();
      } else if (e.key === 'Escape' && opened) {
        e.stopPropagation(); e.preventDefault();
        input.value = input.dataset.value || '';
        close();
      }
    });
    input.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== input) commit(); }, 120); });
    list.addEventListener('mousedown', e => {
      const it = e.target.closest('.combo-item');
      if (!it) return;
      e.preventDefault();
      pick(it.dataset.val);
    });
    combos.set(input, {
      set: (arr, value, placeholder) => {
        items = arr.slice();
        if (placeholder !== undefined) input.placeholder = placeholder;
        input.dataset.value = items.includes(value) ? value : '';
        if (document.activeElement !== input) input.value = value || '';
        if (opened) paint();
      }
    });
  }
  function setCombo(input, list, value, placeholder) {
    const c = combos.get(input);
    if (c) c.set(list, value, placeholder);
  }
  let confirmResolve = null;
  function askConfirm(opts) {
    const o = opts && typeof opts === 'object' ? opts : { message: String(opts == null ? '' : opts) };
    const modal = $('#confirmModal');
    if (!modal) return Promise.resolve(window.confirm(o.message || ''));
    if (confirmResolve) { const prev = confirmResolve; confirmResolve = null; prev(false); }
    const danger = o.danger !== false;
    $('#confirmTitle').textContent = o.title || '确认操作';
    $('#confirmMsg').textContent = o.message || '';
    const icon = $('#confirmIcon');
    icon.className = 'confirm-icon' + (danger ? ' is-danger' : '');
    icon.innerHTML = svg(danger ? 'alert-triangle' : 'info');
    const ok = $('#confirmOk'), cancel = $('#confirmCancel');
    ok.textContent = o.okText || '确定';
    cancel.textContent = o.cancelText || '取消';
    ok.className = 'btn ' + (danger ? 'btn-danger-solid' : 'btn-primary');
    return new Promise(resolve => {
      confirmResolve = resolve;
      openModal(modal);
      setTimeout(() => { if (confirmResolve === resolve && !modal.hidden) ok.focus(); }, 40);
    });
  }
  function resolveConfirm(v) {
    const modal = $('#confirmModal');
    const r = confirmResolve;
    confirmResolve = null;
    if (modal && !modal.hidden) closeModal(modal);
    if (r) r(!!v);
  }
  function openModal(el) {
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    if (M) M.modalOpen(el);
  }
  function closeModal(el) {
    if (!el || el.hidden) return;
    const finish = () => {
      if ($$('.modal:not([hidden])').length === 0) document.body.style.overflow = '';
      flushDeferredSync();
    };
    if (M) M.modalClose(el, finish); else { el.hidden = true; finish(); }
  }
  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function refreshDatalists() {
    const all = D.all();
    $('#dlCustomers').innerHTML = D.customers().map(c => '<option value="' + esc(c) + '"></option>').join('');
    $('#dlModels').innerHTML = uniq(all.map(r => r.model)).sort().map(m => '<option value="' + esc(m) + '"></option>').join('');
    $('#dlPurposes').innerHTML = uniq(all.map(r => r.purpose).concat(['周后焦定期监控', '月度定期', '周次管控', '月次管控', '加严管控', '季度确认', '信赖性测试', '新品验证'])).sort((a, b) => a.localeCompare(b, 'zh-CN')).map(p => '<option value="' + esc(p) + '"></option>').join('');
  }
  function renderChrome() {
    const el = $('#navCount'); if (!el) return;
    const v = D.all().length;
    if (el.textContent !== String(v)) { el.textContent = v; if (M) M.pop(el); }
  }

  /* ============ 路由 ============ */
  function viewFromHash() {
    const v = String(location.hash || '').replace(/^#\/?/, '').split('?')[0];
    return VIEWS.includes(v) ? v : 'dashboard';
  }
  function activateView(view, scroll) {
    const allowed = allowedViews();
    state.view = allowed.includes(view) ? view : 'dashboard';
    $$('.nav-item').forEach(b => {
      const on = b.dataset.view === state.view;
      b.classList.toggle('active', on);
      if (on) { $('#pageTitle').textContent = b.dataset.title; }
    });
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + state.view));
    closeSidebar();
    if (M) M.navActive($('.nav-item.active'));
    renderView(state.view, true);
    if (M) M.enterView($('#view-' + state.view));
    if (scroll !== false) window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function go(view) {
    if (!allowedViews().includes(view)) {
      if (isGuest()) { toast('访客仅可查看数据总览与推移分析', 'warn', 'alert-triangle'); }
      view = 'dashboard';
    }
    const h = '#/' + view;
    if (location.hash !== h) location.hash = h; else activateView(view);
  }
  function renderView(view, animate) {
    const anim = animate !== false;
    refreshDatalists();
    renderChrome();
    if (view === 'dashboard') renderDashboard(anim);
    else if (view === 'trend') renderTrendView(anim);
    else if (view === 'reports') renderReports(anim);
    else if (view === 'records') renderRecords(anim);
    else if (view === 'import') renderImport();
    else if (view === 'imports') renderImportLogs(anim);
    else if (view === 'settings') renderSettings();
  }
  function closeSidebar() {
    const sb = $('#sidebar'), mask = $('#sidebarMask');
    if (M) M.drawer(false, sb, mask); else { sb.classList.remove('open'); mask.classList.remove('show'); }
  }
  function openSidebar() {
    const sb = $('#sidebar'), mask = $('#sidebarMask');
    if (M) M.drawer(true, sb, mask); else { sb.classList.add('open'); mask.classList.add('show'); }
  }

  /* ============ 数据总览 ============ */
  function renderDashboard(animate) {
    const all = D.all();
    const s = D.stats();
    const sorted = all.slice().sort(byDateDesc);
    const latest = sorted[0];
    const badList = sorted.filter(r => D.validVerdict(r) === '不合格');
    const badModels = uniq(badList.map(r => r.customer + '\u0001' + r.model)).length;
    const viewAll = $('#btnViewAll');
    if (viewAll) viewAll.hidden = isGuest();

    const ymNow = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
    const modelCountOf = name => uniq(all.filter(r => r.customer === name).map(r => r.model)).length;
    const monthRate = name => {
      const list = all.filter(r => r.customer === name && String(r.testDate || '').slice(0, 7) === ymNow);
      const pass = list.filter(r => D.validVerdict(r) === '合格').length;
      return { total: list.length, pass, rate: list.length ? pass / list.length * 100 : null };
    };
    const rateKpi = name => {
      const c = monthRate(name);
      return {
        label: name + ' 当月', icon: 'circle-check',
        value: c.rate === null ? '—' : c.rate.toFixed(1).replace(/\.0$/, ''),
        unit: c.rate === null ? '' : '%',
        note: '合格数：<b>' + c.pass + '</b>个/总数：<b>' + c.total + '</b>个',
        bad: false
      };
    };
    const kpis = [
      { label: '报告总数', icon: 'activity', value: s.total, unit: '份', note: latest ? '最近测试 <b>' + esc(latest.testDate) + '</b>' : '暂无记录', bad: false },
      { label: '镜头型号', icon: 'building', value: s.models, unit: '个', note: 'Y11 <b>' + modelCountOf('Y11') + '</b>个 · Y15 <b>' + modelCountOf('Y15') + '</b>个', bad: false },
      { label: '合格率', icon: 'circle-check', value: s.total ? (s.passRate * 100).toFixed(1) + '<small>%</small>' : '—', note: '合格 <b>' + s.pass + '</b> · 预警 <b>' + s.warning + '</b> · 不合格 <b>' + s.bad + '</b>', bad: false },
      { label: '不合格报告', icon: 'alert-triangle', value: s.bad, unit: '份', note: badList.length ? '涉及 <b>' + badModels + '</b> 个型号' : (s.warning ? '另有预警 <b>' + s.warning + '</b> 份' : '无超限记录'), bad: s.bad > 0 },
      rateKpi('Y11'),
      rateKpi('Y15')
    ];
    $('#kpiGrid').innerHTML = kpis.map(k =>
      '<div class="kpi">' +
        '<div class="kpi-label">' + svg(k.icon) + '<span>' + k.label + '</span></div>' +
        '<div class="kpi-val' + (k.bad ? ' bad' : '') + '">' + k.value + (k.unit ? '<small>' + k.unit + '</small>' : '') + '</div>' +
        '<div class="kpi-note">' + k.note + '</div>' +
      '</div>'
    ).join('');

    // 客户向 / 目的 × 机种 汇总
    const rows = D.summary(state.dashGroup);
    const isCust = state.dashGroup === 'customer';
    let st;
    if (!rows.length) {
      st = '<div class="empty">' + ic('inbox') + '<strong>暂无数据</strong><span>导入 Excel 报告或手动录入后，这里会按客户向与机种自动汇总。</span></div>';
    } else {
      st = '<table class="tbl tbl-dash"><thead><tr>' +
        '<th>' + (isCust ? '客户向' : '测试目的') + '</th><th>镜头型号</th><th>报告数</th><th>最近测试</th>' +
        '<th class="r">Max of max</th><th class="r">Max of min</th><th class="r">Max of ave</th><th class="c">合格率</th><th>最新结论</th>' +
        '</tr></thead><tbody>' +
        rows.map(row => {
          const l = row.latest;
          const cell = k => '<td class="num r' + valCls(l, k) + '">' + fmt(l[k]) + '</td>';
          return '<tr class="clickable" data-trend-customer="' + esc(row.group) + '" data-trend-model="' + esc(row.model) + '" tabindex="0">' +
            '<td>' + (isCust ? '<span class="chip chip-cust">' + esc(row.group) + '</span>' : '<span class="chip">' + esc(row.group) + '</span>') + '</td>' +
            '<td class="model-cell"><strong>' + esc(row.model) + '</strong><span class="sub">' + esc(row.baseModel) + '</span></td>' +
            '<td class="num">' + row.count + '</td>' +
            '<td class="num">' + esc(row.latestDate) + '</td>' +
            cell('maxOfMax') + cell('maxOfMin') + cell('maxOfAve') +
            '<td class="c num">' + (row.passRate * 100).toFixed(0) + '%</td>' +
            '<td>' + badge(D.validVerdict(l)) + (row.bad ? ' <span class="flag-ex">超限 ' + row.bad + '</span>' : row.warning ? ' <span class="flag-ex">预警 ' + row.warning + '</span>' : '') + '</td>' +
          '</tr>';
        }).join('') + '</tbody></table>';
    }
    $('#dashSummary').innerHTML = st;

    // 最近报告
    const recent = sorted.slice(0, 6);
    $('#recentList').innerHTML = recent.length ? recent.map(r => {
      const d = String(r.testDate || '').split('-');
      const v = D.validVerdict(r);
      const meta = esc(r.customer) + ' · ' + esc(r.purpose) + (r.example ? ' · 示例' : '') + (r.testData ? ' · 测试' : '');
      return '<button type="button" class="recent-item" data-detail="' + esc(r.id) + '">' +
        '<span class="recent-date"><b>' + esc(d[2] || '--') + '</b><span>' + esc((d[1] || '--') + '月') + '</span></span>' +
        '<span class="recent-main"><strong>' + esc(r.model) + '</strong><span class="sub">' + meta + '</span></span>' +
        '<span class="recent-right">' +
          '<span class="recent-vals"><span>Max <b>' + fmt(r.maxOfMax) + '</b></span><span>Min <b>' + fmt(r.maxOfMin) + '</b></span><span>Ave <b>' + fmt(r.maxOfAve) + '</b></span></span>' +
          badge(v) +
        '</span>' +
      '</button>';
    }).join('') : '<div class="empty">' + ic('inbox') + '<strong>暂无报告</strong><span>导入报告后会显示最近记录。</span></div>';

    // 客户向汇总
    const cmap = new Map();
    all.forEach(r => {
      if (!cmap.has(r.customer)) cmap.set(r.customer, { name: r.customer, models: new Map(), total: 0, bad: 0, latest: '' });
      const c = cmap.get(r.customer);
      c.total++; if (D.validVerdict(r) === '不合格') c.bad++;
      if (!c.models.has(r.model)) c.models.set(r.model, { count: 0, latest: '' });
      const m = c.models.get(r.model); m.count++; if (r.testDate > m.latest) m.latest = r.testDate;
      if (r.testDate > c.latest) c.latest = r.testDate;
    });
    const crows = Array.from(cmap.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    $('#custCards').innerHTML = crows.length
      ? '<table class="tbl tbl-cust"><thead><tr><th>客户向</th><th class="r">镜头型号</th><th class="r">报告数</th><th class="r">不合格</th><th class="r">合格率</th></tr></thead><tbody>' +
        crows.map(c => {
          const rate = c.total ? ((c.total - c.bad) / c.total * 100).toFixed(0) : '0';
          return '<tr class="clickable" data-cust="' + esc(c.name) + '">' +
            '<td><span class="chip chip-cust">' + esc(c.name) + '</span></td>' +
            '<td class="num r">' + c.models.size + '</td>' +
            '<td class="num r">' + c.total + '</td>' +
            '<td class="num r ' + (c.bad ? 'val-bad' : '') + '">' + c.bad + '</td>' +
            '<td class="num r">' + rate + '%</td>' +
          '</tr>';
        }).join('') + '</tbody></table>'
      : '<div class="empty">' + ic('inbox') + '<strong>暂无客户向数据</strong><span>导入报告或手动录入后自动汇总。</span></div>';

    if (animate !== false && M) {
      M.countUp($('#kpiGrid'));
      M.rows('#dashSummary', 'tbody tr');
      M.rows('#custCards', 'tbody tr');
      M.rows('#recentList', '.recent-item');
    }
  }

  /* ============ 推移分析 ============ */
  function orderedModels(customer) {
    const map = {};
    D.all().forEach(r => {
      if (customer && r.customer !== customer) return;
      if (!map[r.model] || r.testDate > map[r.model]) map[r.model] = r.testDate;
    });
    return Object.keys(map).sort((a, b) => String(map[b]).localeCompare(String(map[a])) || a.localeCompare(b));
  }
  function trendTypeOptions(customer) {
    const opts = [['', '全部类型'], ['regular', '定期（全部）'], ['experiment', '实验单']];
    D.reportSubtypes(customer).forEach(x => opts.push(['sub:' + x.value, x.label]));
    return opts;
  }
  function trendTypeMatch(cat, filter) {
    if (!filter) return true;
    if (filter === 'regular') return cat.type === 'regular';
    if (filter === 'experiment') return cat.type === 'experiment';
    if (String(filter).indexOf('sub:') === 0) return cat.type === 'regular' && cat.sub === String(filter).slice(4);
    return true;
  }
  function ensureTrendSelection() {
    const custs = D.customers();
    if (!custs.length) return false;
    if (!custs.includes(state.trend.customer)) {
      state.trend.customer = custs.includes('Y11') ? 'Y11' : custs[0];
      state.trend.model = '';
      state.trend.purpose = '';
    }
    const models = orderedModels(state.trend.customer);
    if (!models.includes(state.trend.model)) {
      state.trend.model = models[0] || '';
      state.trend.purpose = '';
    }
    const ps = D.purposes(state.trend.customer, state.trend.model);
    if (state.trend.purpose && !ps.includes(state.trend.purpose)) state.trend.purpose = '';
    const tops = trendTypeOptions(state.trend.customer).map(x => x[0]);
    if (state.trend.reportType && !tops.includes(state.trend.reportType)) state.trend.reportType = '';
    return true;
  }
  function ymParts(date) {
    const m = /^(\d{4})-(\d{2})/.exec(String(date || ''));
    if (!m) return null;
    const month = parseInt(m[2], 10);
    if (month < 1 || month > 12) return null;
    return { year: m[1], month, quarter: 'Q' + Math.ceil(month / 3) };
  }
  function periodsOf(items) {
    const months = new Set(), quarters = new Set(), years = new Set();
    items.forEach(r => {
      const p = ymParts(r.testDate);
      if (!p) return;
      months.add(p.month); quarters.add(p.quarter); years.add(p.year);
    });
    return {
      months: Array.from(months).sort((a, b) => a - b),
      quarters: Array.from(quarters).sort(),
      years: Array.from(years).sort()
    };
  }
  function monthSelText(sel) {
    if (!sel || !sel.length) return '全部月份';
    return sel.slice().sort((a, b) => a - b).map(m => m + '月').join('、');
  }
  function setMonthOpen(open) {
    state.trend.monthOpen = !!open;
    const wrap = $('#trendMonthMulti'), btn = $('#trendMonthBtn'), panel = $('#trendMonthPanel');
    if (!wrap || !btn || !panel) return;
    const wasHidden = panel.hidden;
    wrap.classList.toggle('open', state.trend.monthOpen);
    btn.setAttribute('aria-expanded', state.trend.monthOpen ? 'true' : 'false');
    panel.hidden = !state.trend.monthOpen;
    if (state.trend.monthOpen && wasHidden && M) M.dropdown(panel);
  }
  function renderPeriodControls(baseItems) {
    const t = state.trend;
    const av = periodsOf(baseItems);
    if (!['month', 'quarter', 'year'].includes(t.period)) t.period = '';
    if (t.period === 'month') {
      t.monthSel = t.monthSel.filter(m => av.months.includes(m));
      if (!av.months.length) t.monthOpen = false;
    } else if (t.period === 'quarter') {
      if (t.periodQuarter && !av.quarters.includes(t.periodQuarter)) t.periodQuarter = '';
    } else if (t.period === 'year') {
      if (t.periodYear && !av.years.includes(t.periodYear)) t.periodYear = '';
    }
    $('#trendPeriod').value = t.period;
    const wrap = $('#trendPeriodValueWrap'), label = $('#trendPeriodValueLabel');
    wrap.hidden = !t.period;
    if (!t.period) { setMonthOpen(false); return; }
    const isMonth = t.period === 'month', isQuarter = t.period === 'quarter';
    label.textContent = isMonth ? '月份' : isQuarter ? '季度' : '年度';
    $('#trendMonthMulti').hidden = !isMonth;
    $('#trendQuarter').hidden = !isQuarter;
    $('#trendYear').hidden = !(t.period === 'year');
    if (isMonth) {
      $('#trendMonthText').textContent = monthSelText(t.monthSel);
      $('#trendMonthPanel').innerHTML = av.months.length
        ? av.months.map(m => {
            const on = t.monthSel.includes(m);
            return '<div class="multi-item' + (on ? ' selected' : '') + '" data-month="' + m + '" role="option" aria-selected="' + (on ? 'true' : 'false') + '">' +
              '<span class="multi-label">' + m + '月</span>' +
              '<button type="button" class="multi-check' + (on ? ' on' : '') + '" data-month-check="' + m + '" role="checkbox" aria-checked="' + (on ? 'true' : 'false') + '" aria-label="多选 ' + m + '月" tabindex="-1"></button></div>';
          }).join('') + '<button type="button" class="multi-reset" data-month-all>全部月份</button>'
        : '<div class="combo-empty">暂无数据</div>';
      setMonthOpen(t.monthOpen && av.months.length > 0);
    } else if (isQuarter) {
      fillSelect($('#trendQuarter'), [['', '全部季度']].concat(av.quarters.map(q => [q, q])), t.periodQuarter);
      t.periodQuarter = $('#trendQuarter').value;
    } else {
      fillSelect($('#trendYear'), [['', '全部年度']].concat(av.years.map(y => [y, y + '年'])), t.periodYear);
      t.periodYear = $('#trendYear').value;
    }
  }
  function applyPeriodFilter(baseItems) {
    const t = state.trend;
    if (t.period === 'month' && t.monthSel.length) {
      return baseItems.filter(r => { const p = ymParts(r.testDate); return p && t.monthSel.includes(p.month); });
    }
    if (t.period === 'quarter' && t.periodQuarter) {
      return baseItems.filter(r => { const p = ymParts(r.testDate); return p && p.quarter === t.periodQuarter; });
    }
    if (t.period === 'year' && t.periodYear) {
      return baseItems.filter(r => { const p = ymParts(r.testDate); return p && p.year === t.periodYear; });
    }
    return baseItems;
  }
  function renderTrendView(animate) {
    const has = ensureTrendSelection();
    if (!has) {
      fillSelect($('#trendCustomer'), [['', '暂无客户向']], '');
      setCombo($('#trendModel'), [], '', '暂无型号');
      fillSelect($('#trendPurpose'), [['', '全部测试目的']], '');
      fillSelect($('#trendType'), [['', '全部类型']], '');
      $('#trendSummary').innerHTML = '';
      state.trend.period = ''; state.trend.monthSel = []; state.trend.periodQuarter = ''; state.trend.periodYear = '';
      $('#trendPeriod').value = '';
      $('#trendPeriodValueWrap').hidden = true;
      setMonthOpen(false);
      ['#statMax', '#statMin', '#statAve'].forEach(s => { $(s).textContent = ''; });
      const empty = '<div class="empty">' + ic('inbox') + '<strong>暂无测试数据</strong>' + (isGuest() ? '' : '<span>请先在「报告导入」上传报告或手动录入。</span>') + '</div>';
      ['#chartMax', '#chartMin', '#chartAve', '#trendTable'].forEach(s => { $(s).innerHTML = empty; });
      return;
    }
    const custs = D.customers();
    fillSelect($('#trendCustomer'), custs.map(c => [c, c]), state.trend.customer);
    const models = orderedModels(state.trend.customer);
    setCombo($('#trendModel'), models, state.trend.model, '选择型号');
    const ps = D.purposes(state.trend.customer, state.trend.model);
    fillSelect($('#trendPurpose'), [['', '全部测试目的']].concat(ps.map(p => [p, p])), state.trend.purpose);
    fillSelect($('#trendType'), trendTypeOptions(state.trend.customer), state.trend.reportType);
    state.trend.reportType = $('#trendType').value;

    const baseItems = D.all().filter(r => r.customer === state.trend.customer && r.model === state.trend.model
      && (!state.trend.purpose || r.purpose === state.trend.purpose)
      && trendTypeMatch(D.reportCategory(r), state.trend.reportType)).sort(byDateAsc);
    renderPeriodControls(baseItems);
    const items = applyPeriodFilter(baseItems);
    const n = items.length;
    if (!n) {
      $('#trendSummary').innerHTML = '<span class="ts-item">报告 <b>0</b> 份</span>';
      ['#statMax', '#statMin', '#statAve'].forEach(s => { $(s).textContent = ''; });
      const none = '<div class="empty">' + ic('inbox') + '<strong>暂无测试数据</strong></div>';
      ['#chartMax', '#chartMin', '#chartAve', '#trendTable'].forEach(s => { $(s).innerHTML = none; });
      return;
    }
    const latest = items[n - 1];
    const lv = D.validVerdict(latest);
    const lmx = (latest.limitMax !== null && latest.limitMax !== undefined && Number.isFinite(Number(latest.limitMax))) ? Number(latest.limitMax) : 15;
    const lmn = (latest.limitMin !== null && latest.limitMin !== undefined && Number.isFinite(Number(latest.limitMin))) ? Number(latest.limitMin) : -lmx;
    const lav = (latest.limitAve !== null && latest.limitAve !== undefined && Number.isFinite(Number(latest.limitAve))) ? Number(latest.limitAve) : 8;
    const wMax = numOrNull(latest.warnMax), wMin = numOrNull(latest.warnMin), wAve = numOrNull(latest.warnAve);
    const hasWarn = wMax != null || wAve != null;

    const lvCls = lv === '不合格' ? 'bad' : lv === '预警' ? 'warn' : 'ok';
    const badCnt = items.filter(r => D.validVerdict(r) === '不合格').length;
    const warnCnt = items.filter(r => D.validVerdict(r) === '预警').length;
    $('#trendSummary').innerHTML =
      '<span class="ts-item">报告 <b>' + n + '</b> 份</span>' +
      '<span class="ts-sep">|</span>' +
      '<span class="ts-item ' + lvCls + '">最新 ' + esc(latest.testDate) + ' <b>' + esc(lv) + '</b></span>' +
      '<span class="ts-sep">|</span>' +
      '<span class="ts-item">限值 ' + limitLine({ limitMax: lmx, limitMin: lmn, limitAve: lav, warnMax: hasWarn ? wMax : null, warnMin: hasWarn ? wMin : null, warnAve: hasWarn ? wAve : null, ruleName: latest.ruleName }, true) + '</span>' +
      (state.trend.purpose ? '<span class="ts-sep">|</span><span class="ts-item">测试目的 <b>' + esc(state.trend.purpose) + '</b></span>' : '') +
      (badCnt ? '<span class="ts-sep">|</span><span class="ts-item bad">不合格 <b>' + badCnt + '</b> 份</span>' : '') +
      (warnCnt ? '<span class="ts-sep">|</span><span class="ts-item warn">预警 <b>' + warnCnt + '</b> 份</span>' : '');
    if (!animate && M) M.fade($('#trendSummary'));

    const fields = [
      { key: 'maxOfMax', chart: 'chartMax', stat: '#statMax', color: '#2563eb', limit: lmx, warnLimit: wMax, label: 'Max of max',
        limitLabel: hasWarn ? '目标 ' + fmt(lmx) : '上限 ' + fmt(lmx), warnLabel: wMax != null ? '预警线 ' + fmt(wMax) : '' },
      { key: 'maxOfMin', chart: 'chartMin', stat: '#statMin', color: '#16a34a', limit: lmn, warnLimit: wMin, label: 'Max of min',
        limitLabel: hasWarn ? '目标 ' + fmt(lmn) : '下限 ' + fmt(lmn), warnLabel: wMin != null ? '预警线 ' + fmt(wMin) : '' },
      { key: 'maxOfAve', chart: 'chartAve', stat: '#statAve', color: '#d97706', limit: lav, warnLimit: wAve, label: 'Max of ave',
        limitLabel: hasWarn ? '目标 ' + fmt(lav) : '上限 ' + fmt(lav), warnLabel: wAve != null ? '预警线 ' + fmt(wAve) : '' }
    ];

    // 图表
    fields.forEach(f => {
      const vals = items.map(r => Number(r[f.key])).filter(Number.isFinite);
      const extreme = f.key === 'maxOfMin' ? Math.min.apply(null, vals) : Math.max.apply(null, vals);
      const latestV = Number(latest[f.key]);
      const over = items.filter(r => D.metricBad(r, f.key)).length;
      const warnCnt = items.filter(r => D.metricWarn(r, f.key)).length;
      $(f.stat).innerHTML = '最新 <b class="' + valCls(latest, f.key).trim() + '">' + fmt(latestV) + '</b> · ' + (f.key === 'maxOfMin' ? '最低' : '峰值') + ' <b>' + fmt(extreme) + '</b> · 超限 <b class="' + (over ? 'val-bad' : '') + '">' + over + '</b> 次' + (hasWarn ? ' · 预警 <b class="' + (warnCnt ? 'val-warn' : '') + '">' + warnCnt + '</b> 次' : '');
      const data = items.map(r => Object.assign({}, r, { _state: D.metricState(r, f.key), _verdict: D.validVerdict(r) }));
      C.renderTrend(f.chart, $('#' + f.chart), {
        items: data, field: f.key, fieldLabel: f.label, color: f.color,
        limit: f.limit, warnLimit: f.warnLimit, limitLabel: f.limitLabel, warnLabel: f.warnLabel,
        onPoint: id => openDetail(id)
      });
    });
    setTimeout(() => C.resizeAll(), 40);

    // 明细表
    const desc = items.slice().reverse();
    $('#trendTable').innerHTML = '<table class="tbl"><thead><tr><th>测试日期</th><th>测试目的</th><th class="r">Max of max</th><th class="r">Max of min</th><th class="r">Max of ave</th><th>判定</th><th>对比阶段<br>最大 / 最小 / 均值</th><th>测试人员</th><th>操作</th></tr></thead><tbody>' +
      desc.map(r => {
        const stage = r.stage ? [r.stage.maxOfMax, r.stage.maxOfMin, r.stage.maxOfAve].map(s => s || '—').join(' / ') : '—';
        const cat = D.reportCategory(r);
        const pTxt = (cat.type === 'regular' && r.gradient && r.purpose === r.gradient) ? cat.label : (r.purpose || '—');
        const pSub = pTxt !== cat.label ? '<span class="sub">' + esc(cat.label) + '</span>' : '';
        return '<tr>' +
          '<td class="num">' + esc(r.testDate) + (r.example ? '<span class="flag-ex">示例</span>' : '') + (r.testData ? '<span class="flag-ex">测试</span>' : '') + '</td>' +
          '<td>' + esc(pTxt) + pSub + '</td>' +
          '<td class="num r' + valCls(r, 'maxOfMax') + '">' + fmt(r.maxOfMax) + '</td>' +
          '<td class="num r' + valCls(r, 'maxOfMin') + '">' + fmt(r.maxOfMin) + '</td>' +
          '<td class="num r' + valCls(r, 'maxOfAve') + '">' + fmt(r.maxOfAve) + '</td>' +
          '<td>' + badge(D.validVerdict(r)) + '</td>' +
          '<td class="muted" style="font-size:12px;white-space:nowrap">' + esc(stage) + '</td>' +
          '<td>' + esc(r.operator || '—') + '</td>' +
          '<td><button type="button" class="icon-btn" data-detail="' + esc(r.id) + '" aria-label="查看报告详情" title="查看详情">' + svg('eye') + '</button></td>' +
        '</tr>';
      }).join('') + '</tbody></table>';
    if (animate && M) M.rows('#trendTable', 'tbody tr');
  }

  /* ============ 报告总览 ============ */
  function reportFiltered() {
    const f = state.reportFilters;
    const q = String(f.q || '').trim().toLowerCase();
    return D.all().filter(r => {
      if (f.customer && r.customer !== f.customer) return false;
      const cat = D.reportCategory(r);
      if (f.type && cat.type !== f.type) return false;
      if (f.sub && !(cat.type === 'regular' && cat.sub === f.sub)) return false;
      if (f.verdict && D.validVerdict(r) !== f.verdict) return false;
      if (f.from && r.testDate < f.from) return false;
      if (f.to && r.testDate > f.to) return false;
      if (q) {
        const hay = [r.model, r.customer, r.reportNo, r.operator, r.fileName, r.purpose, r.gradient, r.evalType, r.note, r.approver, cat.label].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort(byDateDesc);
  }
  function sparklineSvg(items) {
    const keys = ['maxOfMax', 'maxOfMin', 'maxOfAve'];
    const colors = { maxOfMax: '#2563eb', maxOfMin: '#16a34a', maxOfAve: '#d97706' };
    const vals = [];
    items.forEach(r => keys.forEach(k => { const v = Number(r[k]); if (Number.isFinite(v)) vals.push(v); }));
    if (!vals.length) return '<span class="muted">—</span>';
    let min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (max - min < 1e-6) { max += 1; min -= 1; }
    const W = 120, H = 34, P = 4;
    const X = i => items.length > 1 ? P + (W - 2 * P) * i / (items.length - 1) : W / 2;
    const Y = v => H - P - (H - 2 * P) * (v - min) / (max - min);
    const shapes = keys.map(k => {
      const pts = [];
      items.forEach((r, i) => { const v = Number(r[k]); if (Number.isFinite(v)) pts.push([X(i).toFixed(1), Y(v).toFixed(1)]); });
      if (!pts.length) return '';
      const path = pts.map((q, i) => (i ? 'L' : 'M') + q[0] + ' ' + q[1]).join(' ');
      return '<path d="' + path + '" fill="none" stroke="' + colors[k] + '" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>' +
        (pts.length === 1 ? '<circle cx="' + pts[0][0] + '" cy="' + pts[0][1] + '" r="2" fill="' + colors[k] + '"/>' : '');
    }).join('');
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" width="120" height="34" aria-hidden="true">' + shapes + '</svg>';
  }
  function reportTypeBadge(label) {
    const exp = label === '实验单';
    return '<span class="badge ' + (exp ? 'badge-muted' : 'badge-soft') + '">' + esc(label) + '</span>';
  }
  function renderReports(animate) {
    const f = state.reportFilters;
    const custs = D.customers();
    if (f.customer && !custs.includes(f.customer)) f.customer = '';
    fillSelect($('#rpCustomer'), [['', '全部客户向']].concat(custs.map(c => [c, c])), f.customer);
    f.customer = $('#rpCustomer').value;
    if (f.type !== 'regular' && f.type !== 'experiment') f.type = '';
    $('#rpType').value = f.type;
    if (f.type === 'experiment') {
      f.sub = '';
      fillSelect($('#rpSub'), [['', '—']], '');
      $('#rpSub').disabled = true;
    } else {
      $('#rpSub').disabled = false;
      const subs = D.reportSubtypes(f.customer).map(x => [x.value, x.label]);
      if (f.sub && !subs.some(x => x[0] === f.sub)) f.sub = '';
      fillSelect($('#rpSub'), [['', '全部子类']].concat(subs), f.sub);
      f.sub = $('#rpSub').value;
    }
    $('#rpVerdict').value = f.verdict || '';
    if ($('#rpSearch').value !== (f.q || '')) $('#rpSearch').value = f.q || '';
    if ($('#rpFrom').value !== (f.from || '')) $('#rpFrom').value = f.from || '';
    if ($('#rpTo').value !== (f.to || '')) $('#rpTo').value = f.to || '';

    const list = reportFiltered();
    const total = list.length;
    let regular = 0, pass = 0, warn = 0, bad = 0;
    list.forEach(r => {
      if (D.reportCategory(r).type === 'regular') regular++;
      const v = D.validVerdict(r);
      if (v === '合格') pass++; else if (v === '预警') warn++; else if (v === '不合格') bad++;
    });
    const exp = total - regular;
    const rate = total ? (pass / total * 100) : null;
    $('#rpMetrics').innerHTML =
      '<div class="metric"><div class="m-k">报告总数</div><div class="m-v">' + total + ' <span class="unit">份</span></div><div class="m-l">定期 <b>' + regular + '</b> 份 · 实验单 <b>' + exp + '</b> 份</div></div>' +
      '<div class="metric"><div class="m-k">定期报告</div><div class="m-v">' + regular + ' <span class="unit">份</span></div><div class="m-l">按客户向规则分类</div></div>' +
      '<div class="metric"><div class="m-k">实验单报告</div><div class="m-v">' + exp + ' <span class="unit">份</span></div><div class="m-l">非定期目的或梯度</div></div>' +
      '<div class="metric' + (bad ? ' bad' : '') + '"><div class="m-k">合格率</div><div class="m-v">' + (rate === null ? '—' : rate.toFixed(1) + '<span class="unit">%</span>') + '</div><div class="m-l">合格 <b>' + pass + '</b> · 预警 <b>' + warn + '</b> · 不合格 <b>' + bad + '</b></div></div>';

    const gmap = new Map();
    list.forEach(r => {
      const key = r.customer + '\u0001' + r.model;
      if (!gmap.has(key)) gmap.set(key, { key, customer: r.customer, model: r.model, items: [] });
      gmap.get(key).items.push(r);
    });
    const groups = Array.from(gmap.values()).map(g => {
      g.items.sort(byDateAsc);
      g.total = g.items.length;
      g.regular = g.items.filter(r => D.reportCategory(r).type === 'regular').length;
      g.exp = g.total - g.regular;
      g.latest = g.items[g.total - 1];
      g.pass = g.items.filter(r => D.validVerdict(r) === '合格').length;
      g.rate = g.total ? g.pass / g.total * 100 : 0;
      return g;
    }).sort((a, b) => String(b.latest.testDate).localeCompare(String(a.latest.testDate)) || b.total - a.total || a.model.localeCompare(b.model));
    $('#rpCount').textContent = groups.length + ' 个机种';

    if (!groups.length) {
      $('#rpModels').innerHTML = '<div class="empty">' + ic('inbox') + '<strong>没有符合条件的报告</strong><span>' + (D.all().length ? '可以调整筛选条件或重置后再试。' : '请先在「报告导入」上传报告，或在「数据台账」手动录入。') + '</span></div>';
    } else {
      const useSpark = true;
      const rows = groups.map(g => {
        const latest = g.latest;
        const lv = D.validVerdict(latest);
        const m3 = ['maxOfMax', 'maxOfMin', 'maxOfAve'].map(k =>
          '<span class="' + valCls(latest, k).trim() + '">' + fmt(latest[k]) + '</span>').join('/');
        return '<tr class="clickable" data-report-key="' + esc(g.key) + '">' +
          '<td class="model-cell"><strong>' + esc(g.model) + '</strong><span class="sub">' + esc(latest.aperture || latest.baseModel || '—') + '</span></td>' +
          '<td><span class="chip chip-cust">' + esc(g.customer || '—') + '</span></td>' +
          '<td class="num r">' + g.total + ' 份<span class="sub">定期 ' + g.regular + ' · 实验单 ' + g.exp + '</span></td>' +
          '<td class="num" style="white-space:nowrap">' + esc(latest.testDate) + '</td>' +
          '<td>' + badge(lv) + '</td>' +
          '<td class="num r">' + g.rate.toFixed(0) + '%<span class="sub">' + g.pass + '/' + g.total + '</span></td>' +
          '<td class="num r rp-vals">' + m3 + '</td>' +
          '<td>' + (useSpark ? '<span class="rp-spark" title="Max of max / Max of min / Max of ave">' + sparklineSvg(g.items) + '</span>' : '—') + '</td>' +
        '</tr>';
      }).join('');
      $('#rpModels').innerHTML = '<table class="tbl rp-table"><thead><tr>' +
        '<th>机种</th><th>客户向</th><th class="r">报告数</th><th>最新测试</th><th>最新判定</th><th class="r">合格率</th><th class="r">最新 Max/Min/Ave</th><th>趋势</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table>';
    }

    if (animate && M) {
      if (groups.length) M.rows('#rpModels', 'tbody tr');
    }
  }
  function openReportInTrend(key) {
    if (!key) return;
    const parts = String(key).split('\u0001');
    state.trend.customer = parts[0] || '';
    state.trend.model = parts[1] || '';
    state.trend.purpose = '';
    const f = state.reportFilters;
    state.trend.reportType = f.type === 'experiment' ? 'experiment' : (f.sub ? 'sub:' + f.sub : (f.type === 'regular' ? 'regular' : ''));
    state.trend.period = ''; state.trend.monthSel = []; state.trend.periodQuarter = ''; state.trend.periodYear = '';
    go('trend');
  }

  /* ============ 数据台账 ============ */
  function currentFiltered() {
    const f = state.filters;
    const q = String(f.q || '').trim().toLowerCase();
    const mq = String(f.model || '').trim().toLowerCase();
    const exactModel = mq && D.all().some(x => String(x.model || '').toLowerCase() === mq);
    return D.all().filter(r => {
      if (f.customer && r.customer !== f.customer) return false;
      if (mq) {
        const rm = String(r.model || '').toLowerCase();
        if (exactModel ? rm !== mq : !rm.includes(mq)) return false;
      }
      if (f.purpose && r.purpose !== f.purpose) return false;
      if (f.verdict && D.validVerdict(r) !== f.verdict) return false;
      if (f.from && r.testDate < f.from) return false;
      if (f.to && r.testDate > f.to) return false;
      if (q) {
        const hay = [r.model, r.customer, r.reportNo, r.operator, r.fileName, r.purpose, r.note, r.baseModel, r.verdict, r.approver].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort(byDateDesc);
  }
  function pagerHtml(total, page, size, sizeId) {
    const sid = sizeId || 'pgSize';
    const pages = Math.max(1, Math.ceil(total / size));
    const from = total ? (page - 1) * size + 1 : 0;
    const to = Math.min(total, page * size);
    const nums = [];
    for (let p = Math.max(1, page - 1); p <= Math.min(pages, page + 1); p++) nums.push(p);
    if (!nums.includes(1)) nums.unshift(1);
    if (!nums.includes(pages)) nums.push(pages);
    let btns = '<button type="button" class="pg" data-page="' + (page - 1) + '" ' + (page <= 1 ? 'disabled' : '') + ' aria-label="上一页">‹</button>';
    let prev = 0;
    nums.forEach(p => {
      if (p - prev > 1) btns += '<span class="pg-ellipsis">…</span>';
      btns += '<button type="button" class="pg ' + (p === page ? 'active' : '') + '" data-page="' + p + '"' + (p === page ? ' aria-current="page"' : '') + '>' + p + '</button>';
      prev = p;
    });
    btns += '<button type="button" class="pg" data-page="' + (page + 1) + '" ' + (page >= pages ? 'disabled' : '') + ' aria-label="下一页">›</button>';
    return '<div class="pager-info">第 ' + from + '–' + to + ' 条，共 ' + total + ' 条 · 第 ' + page + ' / ' + pages + ' 页</div>' +
      '<div class="pager-btns">' + btns +
      '<select class="pg-size" id="' + sid + '" aria-label="每页条数">' + [10, 20, 50].map(n => '<option value="' + n + '"' + (n === size ? ' selected' : '') + '>每页 ' + n + ' 条</option>').join('') + '</select></div>';
  }
  function renderRecords(animate) {
    const f = state.filters;
    const custs = D.customers();
    if (f.customer && !custs.includes(f.customer)) f.customer = '';
    fillSelect($('#fCustomer'), [['', '全部客户向']].concat(custs.map(c => [c, c])), f.customer);
    const models = D.models(f.customer);
    const hitModel = f.model ? models.find(m => m.toLowerCase() === String(f.model).trim().toLowerCase()) : '';
    if (hitModel) f.model = hitModel;
    setCombo($('#fModel'), models, f.model || '', '全部机种');
    const ps = D.purposes(f.customer, hitModel || '');
    if (f.purpose && !ps.includes(f.purpose)) f.purpose = '';
    fillSelect($('#fPurpose'), [['', '全部目的']].concat(ps.map(p => [p, p])), f.purpose);
    $('#fVerdict').value = f.verdict || '';
    if ($('#fFrom').value !== (f.from || '')) $('#fFrom').value = f.from || '';
    if ($('#fTo').value !== (f.to || '')) $('#fTo').value = f.to || '';
    if ($('#fSearch').value !== (f.q || '')) $('#fSearch').value = f.q || '';

    const list = currentFiltered();
    const total = list.length;
    const size = state.pageSize;
    const pages = Math.max(1, Math.ceil(total / size));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    const slice = list.slice((state.page - 1) * size, state.page * size);

    $('#recCount').textContent = total + ' 条';

    if (!total) {
      $('#recordsTable').innerHTML = '<div class="empty">' + ic('inbox') + '<strong>没有符合条件的记录</strong><span>' + (D.all().length ? '可以调整筛选条件或重置后再试。' : '点击「手动录入」新增一条，或到「报告导入」上传 Excel 报告。') + '</span></div>';
      $('#pager').innerHTML = '';
      return;
    }
    const rowsHtml = slice.map(r => {
      const v = D.validVerdict(r);
      const srcLabel = r.testData ? '测试' : r.source === 'excel' ? 'Excel' : r.source === 'example' ? '示例' : '手动';
      const td = k => '<td class="num r' + valCls(r, k) + '">' + fmt(r[k]) + '</td>';
      return '<tr data-id="' + esc(r.id) + '" class="clickable">' +
        '<td class="num" style="white-space:nowrap">' + esc(r.testDate) + (r.example ? '<span class="flag-ex">示例</span>' : '') + (r.testData ? '<span class="flag-ex">测试</span>' : '') + '</td>' +
        '<td><span class="chip ' + (r.customer ? 'chip-cust' : '') + '">' + esc(r.customer || '—') + '</span></td>' +
        '<td class="model-cell"><strong>' + esc(r.model) + '</strong><span class="sub">' + esc(r.baseModel) + ' · ' + esc(r.aperture || '—') + '</span></td>' +
        '<td>' + esc(r.purpose || '—') + (D.reportCategory(r).label !== (r.purpose || '') ? '<span class="sub">' + esc(D.reportCategory(r).label) + '</span>' : '') + '</td>' +
        td('maxOfMax') + td('maxOfMin') + td('maxOfAve') +
        '<td>' + badge(v) + '</td>' +
        '<td><span class="badge badge-muted">' + srcLabel + '</span><span class="sub">' + esc(r.reportNo || r.operator || '') + '</span></td>' +
        '<td><div class="row-actions">' +
          '<button type="button" class="icon-btn" data-act="view" data-id="' + esc(r.id) + '" aria-label="查看详情" title="查看">' + svg('eye') + '</button>' +
          '<button type="button" class="icon-btn" data-act="edit" data-id="' + esc(r.id) + '" aria-label="编辑记录" title="编辑">' + svg('pencil') + '</button>' +
          '<button type="button" class="icon-btn danger" data-act="del" data-id="' + esc(r.id) + '" aria-label="删除记录" title="删除">' + svg('trash-2') + '</button>' +
        '</div></td>' +
      '</tr>';
    }).join('');
    $('#recordsTable').innerHTML = '<table class="tbl"><thead><tr>' +
      '<th>测试日期</th><th>客户向</th><th>镜头型号</th><th>测试目的</th>' +
      '<th class="r">Max of max</th><th class="r">Max of min</th><th class="r">Max of ave</th><th>判定</th><th>来源</th><th>操作</th>' +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table>';
    $('#pager').innerHTML = pagerHtml(total, state.page, size);
    if (animate && M) M.rows('#recordsTable', 'tbody tr');
  }

  /* ============ 报告导入 ============ */
  function customerOptions() {
    const list = ['Y11', 'Y15'];
    D.customers().forEach(c => { if (c && !list.includes(c)) list.push(c); });
    return list;
  }
  function custOptions(selected) {
    const cur = String(selected || '').trim();
    const list = customerOptions();
    if (cur && !list.includes(cur)) list.push(cur);
    return '<option value="">选择客户向</option>' + list.map(c => '<option value="' + esc(c) + '"' + (c === cur ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  }
  function suggestCustomer(data) {
    const same = D.all().filter(r => r.model === data.model).sort(byDateDesc);
    return same.length ? same[0].customer : '';
  }
  function refreshDup(it) {
    it.customer = String(it.customer || '').trim();
    it.duplicate = !!(it.customer && it.data && D.duplicateOf({ customer: it.customer, model: it.data.model, testDate: it.data.testDate, purpose: it.data.purpose }));
    it.include = !it.duplicate;
  }
  function addFiles(fileList, zoneCustomer) {
    const files = Array.from(fileList || []).filter(f => /\.(xlsx|xls)$/i.test(f.name));
    if (!files.length) { toast('请选择 .xlsx 或 .xls 格式的报告', 'warn', 'alert-triangle'); return; }
    const zone = String(zoneCustomer || '').trim().toUpperCase();
    let chain = Promise.resolve();
    files.forEach(file => {
      chain = chain.then(() => file.arrayBuffer().then(buf => {
        const item = { key: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), fileName: file.name, size: file.size, status: 'ok', errors: [], data: null, customer: zone, include: true, duplicate: false };
        try {
          const wb = XLSX.read(buf, { type: 'array' });
          const res = P.parseWorkbook(wb, file.name);
          if (res.ok) {
            item.data = res.data;
            if (!item.customer) item.customer = suggestCustomer(res.data);
            refreshDup(item);
          } else { item.status = 'error'; item.errors = res.errors.length ? res.errors : ['报告内容不完整']; }
        } catch (err) {
          item.status = 'error';
          item.errors = ['文件读取失败：' + (err && err.message ? err.message : '不是有效的 Excel 文件')];
        }
        state.queue.push(item);
        renderImport();
      }).catch(err => {
        state.queue.push({ key: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), fileName: file.name, status: 'error', errors: ['读取失败：' + (err && err.message || err)], data: null, customer: zone, include: false, duplicate: false });
        renderImport();
      }));
    });
    chain.then(() => { if (files.length) toast('已解析 ' + files.length + ' 个文件', 'ok'); });
  }
  function queueCounts() {
    let ok = 0, err = 0, dup = 0, include = 0;
    state.queue.forEach(it => {
      if (it.status === 'error') err++;
      else { ok++; if (it.duplicate) dup++; if (it.include) include++; }
    });
    return { ok, err, dup, include, total: state.queue.length };
  }
  function qItemHtml(it) {
    if (it.status === 'error') {
      return '<div class="q-item err" data-key="' + esc(it.key) + '">' +
        '<div><div class="q-title">' + ic('alert-triangle') + '<span>' + esc(it.fileName) + '</span><span class="badge badge-bad">解析失败</span></div>' +
        '<div class="q-errs">' + esc(it.errors.join('；')) + '。可检查报告是否为「测试结果汇总」模板，或关闭文件后重新另存为 .xlsx，也可手动录入。</div></div>' +
        '<div class="q-side"><div class="q-actions"><button type="button" class="icon-btn" data-remove="' + esc(it.key) + '" aria-label="移除" title="移除">' + svg('x') + '</button></div></div></div>';
    }
    const d = it.data;
    const baseModel = d.baseModel || D.baseModelOf(d.model);
    const res = D.resolveLimits({ customer: it.customer, model: d.model, baseModel, aperture: d.aperture });
    // 客户向未指定或光圈缺失（需按光圈分档的客户向）时，暂不给出判定
    const ready = !!res.ready;
    const probe = Object.assign({}, d, res);
    const verdict = ready ? D.computeVerdict(probe) : '';
    const chips = [
      { k: 'Max of max', v: d.maxOfMax, key: 'maxOfMax' },
      { k: 'Max of min', v: d.maxOfMin, key: 'maxOfMin' },
      { k: 'Max of ave', v: d.maxOfAve, key: 'maxOfAve' }
    ].map(c => Object.assign(c, { state: ready ? D.metricState(probe, c.key) : 'pending' }));
    const stage = d.compareStage ? [d.compareStage.maxOfMax, d.compareStage.maxOfMin, d.compareStage.maxOfAve].filter(Boolean).join(' / ') : '';
    const cat = D.reportCategory({ customer: it.customer, purpose: d.purpose, gradient: d.gradient });
    const tips = [];
    if (it.duplicate) tips.push('同客户向、同型号、同日期、同目的已存在记录；如确认重复入库请勾选。');
    if (d.gradient && it.customer && it.customer !== 'Y15') tips.push('该报告为 Y15 定期报告模板（' + d.gradient + '），建议将客户向改为 Y15。');
    if (!ready) tips.push((res.warn || '客户向未指定') + '，暂不判定。');
    else if (verdict === '预警') tips.push('存在预警项：已超目标值，未超预警值。');
    return '<div class="q-item ' + (it.duplicate ? 'dup' : '') + (it.status === 'done' ? ' done' : '') + '" data-key="' + esc(it.key) + '">' +
      '<div>' +
        '<div class="q-title"><span>' + esc(it.fileName) + '</span>' + reportTypeBadge(cat.label) + (ready ? badge(verdict) : '<span class="badge badge-muted">待判定</span>') +
          (it.duplicate ? '<span class="badge badge-warn">疑似重复</span>' : '') +
          (it.errors && it.errors.length ? '<span class="badge badge-warn">' + esc(it.errors.length + ' 项需确认') + '</span>' : '') +
          (it.status === 'done' ? '<span class="badge badge-soft">已入库</span>' : '') +
        '</div>' +
        '<div class="q-meta">' +
          '<span><span class="k">镜头型号</span>' + esc(d.model || '—') + '</span>' +
          '<span><span class="k">测试时间</span>' + esc(d.testDate || '—') + '</span>' +
          '<span><span class="k">' + (d.gradient ? '梯度' : '测试目的') + '</span>' + esc(d.gradient || d.purpose || '—') + '</span>' +
          (d.evalType ? '<span><span class="k">评价类型</span>' + esc(d.evalType) + '</span>' : '') +
          '<span><span class="k">镜头光圈</span>' + esc(d.aperture || '缺失') + '</span>' +
          (d.operator ? '<span><span class="k">测试人员</span>' + esc(d.operator) + '</span>' : '') +
          (d.reportNo ? '<span><span class="k">报告编号</span>' + esc(d.reportNo) + '</span>' : '') +
          (stage ? '<span><span class="k">对比阶段</span>' + esc(stage) + '</span>' : '') +
          '<span><span class="k">限值规则</span>' + esc(res.ruleName + (res.ruleDetail ? '（' + res.ruleDetail + '）' : '')) + '</span>' +
          (ready ? '<span><span class="k">限值</span>' + limitLine(res, false) + '</span>' : '') +
        '</div>' +
        '<div class="q-vals">' + chips.map(c => '<span class="q-val ' + (c.state === 'bad' ? 'bad' : c.state === 'warn' ? 'warn' : 'ok') + '">' + c.k + '<b>' + fmt(c.v) + '</b> μm</span>').join('') +
        '</div>' +
        (tips.length ? '<div class="q-errs" data-dup-tip="' + esc(it.key) + '" style="color:var(--warn)">' + esc(tips.join(' ')) + '</div>' : '') +
      '</div>' +
      '<div class="q-side">' +
        '<div class="q-cust"><label for="qc_' + esc(it.key) + '">客户向 <span class="req">*</span></label>' +
          '<select class="q-cust-input" id="qc_' + esc(it.key) + '" data-key="' + esc(it.key) + '">' + custOptions(it.customer) + '</select></div>' +
        '<div class="q-actions">' +
          '<label class="q-check"><input type="checkbox" class="q-include" data-key="' + esc(it.key) + '"' + (it.include ? ' checked' : '') + (it.status === 'done' ? ' disabled' : '') + '>入库</label>' +
          '<button type="button" class="icon-btn" data-remove="' + esc(it.key) + '" aria-label="移除该报告" title="移除">' + svg('x') + '</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
  function renderImport() {
    const prevKeys = new Set($$('#importQueue .q-item').map(el => el.dataset.key));
    const c = queueCounts();
    const hasQueue = state.queue.length > 0;
    $('#importToolbar').hidden = !hasQueue;
    if (hasQueue) {
      $('#importMeta').innerHTML = '已解析 <b>' + c.ok + '</b> 份 · 待入库 <b>' + c.include + '</b> 份 · 疑似重复 <b>' + c.dup + '</b> 份 · 解析失败 <b>' + c.err + '</b> 份';
      const commitBtn = $('#btnCommitImport');
      commitBtn.disabled = c.include === 0;
      commitBtn.innerHTML = ic('check') + '确认入库 (' + c.include + ')';
    }
    $('#importQueue').innerHTML = state.queue.map(qItemHtml).join('');
    if (M) M.enterNew($('#importQueue'), '.q-item', prevKeys);
    // 防止 XSS/模板中的 data-icon 不需要 hydrate（这里均用 svg() 内联）
  }
  function commitImport() {
    if (!canEdit()) { toast('访客仅可查看数据，无法导入', 'warn', 'alert-triangle'); return; }
    const pending = state.queue.filter(it => it.status === 'ok' && it.include);
    if (!pending.length) { toast('没有勾选可入库的报告', 'warn', 'alert-triangle'); return; }
    const missing = pending.find(it => !String(it.customer || '').trim());
    if (missing) {
      toast('请先为每份待入库报告填写客户向', 'warn', 'alert-triangle');
      const inp = document.querySelector('.q-cust-input[data-key="' + missing.key + '"]');
      if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      return;
    }
    const snapshotQueue = state.queue.slice();
    const keys = new Set(pending.map(it => it.key));
    const records = pending.map(it => {
      const d = it.data;
      return {
        customer: it.customer, model: d.model, baseModel: d.baseModel || D.baseModelOf(d.model),
        testDate: d.testDate, purpose: d.purpose, aperture: d.aperture || '',
        gradient: d.gradient || '', evalType: d.evalType || '',
        operator: d.operator || '', approver: d.approver || '',
        requirement: d.requirement || '', maxOfMax: d.maxOfMax, maxOfMin: d.maxOfMin, maxOfAve: d.maxOfAve,
        reportVerdict: d.reportVerdict || '', reportLimits: d.reportLimits || null,
        stage: d.compareStage || {}, reportNo: d.reportNo || '', fileName: it.fileName,
        source: 'excel', example: false, note: ''
      };
    });
    withBusy($('#btnCommitImport'), async () => {
      const added = await D.addMany(records);
      const logItems = snapshotQueue.map(it => {
        let status = 'skipped', reason = '未勾选入库';
        if (keys.has(it.key)) { status = 'imported'; reason = ''; }
        else if (it.status === 'error') { status = 'failed'; reason = (it.errors && it.errors.join('；')) || '解析失败'; }
        else if (it.duplicate) { status = 'duplicate'; reason = '同客户向、同型号、同日期、同目的已存在，未入库'; }
        const d = it.data || {};
        const item = {
          fileName: it.fileName || '', status, reason,
          customer: String(it.customer || '').trim().toUpperCase(),
          model: d.model || '', testDate: d.testDate || '', purpose: d.purpose || '',
          gradient: d.gradient || '', evalType: d.evalType || '',
          reportNo: d.reportNo || '', verdict: ''
        };
        if (status !== 'failed') {
          ['maxOfMax', 'maxOfMin', 'maxOfAve'].forEach(k => { if (Number.isFinite(Number(d[k]))) item[k] = Number(d[k]); });
          const res = D.resolveLimits({ customer: it.customer, model: d.model, baseModel: d.baseModel || D.baseModelOf(d.model), aperture: d.aperture });
          if (res.ready) item.verdict = D.computeVerdict(Object.assign({}, d, res));
        }
        return item;
      });
      let logWarn = '';
      try {
        await D.addImportLog({
          files: snapshotQueue.length,
          imported: added.length,
          skipped: logItems.filter(x => x.status === 'duplicate' || x.status === 'skipped').length,
          failed: logItems.filter(x => x.status === 'failed').length,
          items: logItems.slice(0, 500)
        });
      } catch (err) { logWarn = (err && err.message) || '请稍后重试'; }
      state.queue = state.queue.filter(it => !keys.has(it.key));
      refreshDatalists(); renderChrome(); renderImport();
      toast('已入库 ' + added.length + ' 条报告记录', 'ok');
      if (logWarn) setTimeout(() => toast('导入记录保存失败：' + logWarn, 'warn', 'alert-triangle'), 140);
    });
  }

  /* ============ 导入记录 ============ */
  const LOG_ITEM_LABEL = {
    imported: ['已入库', 'badge-ok'],
    duplicate: ['重复未入库', 'badge-warn'],
    skipped: ['未勾选入库', 'badge-muted'],
    failed: ['解析失败', 'badge-bad']
  };
  function localDateOf(v) {
    const d = new Date(v);
    if (isNaN(d.getTime())) return String(v || '').slice(0, 10);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function importLogStatus(log) {
    return (log.skipped > 0 || log.failed > 0)
      ? { key: 'partial', label: '部分入库', cls: 'badge-warn' }
      : { key: 'full', label: '全部入库', cls: 'badge-ok' };
  }
  function importLogCustomers(log) {
    const out = [];
    (log.items || []).forEach(it => {
      const c = String(it.customer || '').trim().toUpperCase();
      if (c && !out.includes(c)) out.push(c);
    });
    return out.sort();
  }
  function importLogsFiltered() {
    const f = state.importLogFilters, q = String(f.q || '').trim().toLowerCase();
    return D.importLogs().filter(log => {
      const op = log.operator || log.operatorId || '';
      if (f.operator && op !== f.operator) return false;
      if (f.status && importLogStatus(log).key !== f.status) return false;
      const custs = importLogCustomers(log);
      if (f.customer && !custs.includes(f.customer)) return false;
      const day = localDateOf(log.createdAt);
      if (f.from && day < f.from) return false;
      if (f.to && day > f.to) return false;
      if (q) {
        const hay = [op, log.operatorId || ''].concat(custs, (log.items || []).map(it =>
          [it.fileName, it.model, it.customer, it.testDate, it.purpose, it.reportNo].join(' ')
        )).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }
  function renderImportLogs(animate) {
    const logs = D.importLogs();
    const f = state.importLogFilters;
    const ops = uniq(logs.map(l => l.operator || l.operatorId)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    if (f.operator && !ops.includes(f.operator)) f.operator = '';
    fillSelect($('#ilOperator'), [['', '全部操作人']].concat(ops.map(o => [o, o])), f.operator);
    const custs = uniq(logs.reduce((arr, l) => arr.concat(importLogCustomers(l)), [])).sort();
    if (f.customer && !custs.includes(f.customer)) f.customer = '';
    fillSelect($('#ilCustomer'), [['', '全部客户向']].concat(custs.map(c => [c, c])), f.customer);
    fillSelect($('#ilStatus'), [['', '全部结果'], ['full', '全部入库'], ['partial', '部分入库']], f.status || '');
    if ($('#ilSearch').value !== (f.q || '')) $('#ilSearch').value = f.q || '';
    if ($('#ilFrom').value !== (f.from || '')) $('#ilFrom').value = f.from || '';
    if ($('#ilTo').value !== (f.to || '')) $('#ilTo').value = f.to || '';
    const clearBtn = $('#btnIlClear');
    clearBtn.hidden = !isAdmin();
    clearBtn.disabled = logs.length === 0;

    const list = importLogsFiltered();
    const total = list.length;
    const size = state.importLogPageSize;
    const pages = Math.max(1, Math.ceil(total / size));
    if (state.importLogPage > pages) state.importLogPage = pages;
    if (state.importLogPage < 1) state.importLogPage = 1;
    $('#ilCount').textContent = total + ' 条';

    if (!total) {
      $('#ilTable').innerHTML = logs.length
        ? '<div class="empty">' + ic('inbox') + '<strong>没有符合条件的导入记录</strong><span>可以调整筛选条件或重置后再试。</span></div>'
        : '<div class="empty">' + ic('history') + '<strong>暂无导入记录</strong><span>在「报告导入」确认入库后，会自动生成一条导入记录。</span></div>';
      $('#ilPager').innerHTML = '';
      return;
    }
    const slice = list.slice((state.importLogPage - 1) * size, state.importLogPage * size);
    const rows = slice.map(log => {
      const st = importLogStatus(log);
      const items = log.items || [];
      const first = items.length ? items[0].fileName : '—';
      const nfiles = log.files || items.length;
      const custsRow = importLogCustomers(log);
      return '<tr class="clickable" data-log="' + esc(log.id) + '">' +
        '<td class="num" style="white-space:nowrap">' + esc(fmtTime(log.createdAt)) + '</td>' +
        '<td><strong>' + esc(log.operator || log.operatorId || '—') + '</strong></td>' +
        '<td class="model-cell"><strong>' + esc(first || '—') + '</strong>' + (nfiles > 1 ? '<span class="sub">共 ' + nfiles + ' 份文件</span>' : '') + '</td>' +
        '<td class="num r">' + log.imported + '</td>' +
        '<td class="num r' + (log.skipped ? '' : ' muted') + '">' + log.skipped + '</td>' +
        '<td class="num r' + (log.failed ? ' val-bad' : ' muted') + '">' + log.failed + '</td>' +
        '<td>' + (custsRow.length ? custsRow.map(c => '<span class="chip chip-cust">' + esc(c) + '</span>').join(' ') : '—') + '</td>' +
        '<td><span class="badge ' + st.cls + '">' + st.label + '</span></td>' +
        '<td><div class="row-actions">' +
          '<button type="button" class="icon-btn" data-log-act="view" data-id="' + esc(log.id) + '" aria-label="查看导入详情" title="查看详情">' + svg('eye') + '</button>' +
          (isAdmin() ? '<button type="button" class="icon-btn danger" data-log-act="del" data-id="' + esc(log.id) + '" aria-label="删除导入记录" title="删除记录">' + svg('trash-2') + '</button>' : '') +
        '</div></td>' +
      '</tr>';
    }).join('');
    $('#ilTable').innerHTML = '<table class="tbl"><thead><tr>' +
      '<th>导入时间</th><th>操作人</th><th>文件</th><th class="r">入库</th><th class="r">跳过</th><th class="r">失败</th><th>客户向</th><th>状态</th><th>操作</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
    $('#ilPager').innerHTML = pagerHtml(total, state.importLogPage, size, 'ilPgSize');
    if (animate && M) M.rows('#ilTable', 'tbody tr');
  }
  function importLogDetailHtml(log) {
    const st = importLogStatus(log);
    const items = log.items || [];
    const rows = items.map(it => {
      const lbl = LOG_ITEM_LABEL[it.status] || LOG_ITEM_LABEL.skipped;
      const hasVals = it.maxOfMax != null || it.maxOfMin != null || it.maxOfAve != null;
      const vals = [it.maxOfMax, it.maxOfMin, it.maxOfAve].map(v => (v == null || !isFinite(Number(v))) ? '—' : fmt(v)).join(' / ');
      const logCat = D.reportCategory({ customer: it.customer, purpose: it.purpose, gradient: it.gradient });
      return '<tr>' +
        '<td class="model-cell"><strong>' + esc(it.fileName || '—') + '</strong>' + (it.reportNo ? '<span class="sub">报告编号 ' + esc(it.reportNo) + '</span>' : '') + '<span class="sub">' + esc(logCat.label) + (it.gradient ? ' · ' + esc(it.gradient) : '') + '</span></td>' +
        '<td>' + (it.customer ? '<span class="chip chip-cust">' + esc(it.customer) + '</span>' : '—') + '</td>' +
        '<td class="model-cell"><strong>' + esc(it.model || '—') + '</strong>' + (hasVals ? '<span class="sub">' + esc(vals + ' μm') + '</span>' : '') + '</td>' +
        '<td class="num" style="white-space:nowrap">' + esc(it.testDate || '—') + '</td>' +
        '<td>' + (it.verdict ? badge(it.verdict) : '—') + '</td>' +
        '<td><span class="badge ' + lbl[1] + '">' + lbl[0] + '</span>' + (it.reason ? '<span class="sub">' + esc(it.reason) + '</span>' : '') + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="detail-hero"><div><h3>入库 ' + log.imported + ' 份报告</h3>' +
        '<div class="sub">' + esc(fmtTime(log.createdAt)) + ' · 操作人 ' + esc(log.operator || log.operatorId || '—') + '</div></div>' +
        '<span class="badge ' + st.cls + '">' + st.label + '</span></div>' +
      '<div class="metric-row log-metrics">' +
        '<div class="metric"><div class="m-k">文件数</div><div class="m-v">' + (log.files || items.length) + '</div></div>' +
        '<div class="metric"><div class="m-k">已入库</div><div class="m-v">' + log.imported + '</div></div>' +
        '<div class="metric"><div class="m-k">跳过</div><div class="m-v">' + log.skipped + '</div></div>' +
        '<div class="metric' + (log.failed ? ' bad' : '') + '"><div class="m-k">解析失败</div><div class="m-v">' + log.failed + '</div></div>' +
      '</div>' +
      '<div class="log-items-title">文件明细</div>' +
      (items.length
        ? '<div class="table-wrap"><table class="tbl log-items-table">' +
          '<colgroup><col style="width:20%"><col style="width:8%"><col style="width:22%"><col style="width:15%"><col style="width:11%"><col style="width:24%"></colgroup>' +
          '<thead><tr><th>文件</th><th>客户向</th><th>镜头型号 / 数值</th><th>测试日期</th><th>判定</th><th>结果</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<div class="empty">没有可显示的文件明细</div>');
  }
  function openImportLog(id) {
    const log = D.importLogs().find(l => l.id === id);
    if (!log) { toast('导入记录不存在，可能已被清理', 'warn', 'alert-triangle'); return; }
    state.importLogDetailId = id;
    $('#importLogBody').innerHTML = importLogDetailHtml(log);
    $('#importLogDelete').hidden = !isAdmin();
    openModal($('#importLogModal'));
    $('#importLogClose').focus();
  }
  function closeImportLog() {
    closeModal($('#importLogModal'));
    state.importLogDetailId = null;
  }
  async function deleteImportLog(id, fromModal) {
    if (!isAdmin()) { toast('仅管理员可删除导入记录', 'warn', 'alert-triangle'); return; }
    const log = D.importLogs().find(l => l.id === id);
    if (!log) { toast('导入记录不存在，可能已被清理', 'warn', 'alert-triangle'); return; }
    const yes = await askConfirm({
      title: '删除导入记录',
      message: '确定删除这条导入记录？对应的后焦报告数据不会受影响。',
      okText: '删除'
    });
    if (!yes) return;
    const btn = fromModal ? $('#importLogDelete') : null;
    withBusy(btn, async () => {
      await D.removeImportLog(id);
      if (fromModal) closeImportLog();
      if (state.view === 'imports') renderImportLogs(true);
      toast('导入记录已删除', 'ok');
    });
  }
  async function clearImportLogs() {
    if (!isAdmin()) { toast('仅管理员可清空导入记录', 'warn', 'alert-triangle'); return; }
    const n = D.importLogs().length;
    if (!n) { toast('当前没有导入记录', 'warn', 'alert-triangle'); return; }
    const yes = await askConfirm({
      title: '清空导入记录',
      message: '确定清空全部 ' + n + ' 条导入记录？对应的后焦报告数据不会受影响。',
      okText: '清空'
    });
    if (!yes) return;
    withBusy($('#btnIlClear'), async () => {
      const res = await D.clearImportLogs();
      renderImportLogs(true);
      toast('已清空 ' + ((res && res.deleted) || n) + ' 条导入记录', 'ok');
    }).then(() => {
      const btn = $('#btnIlClear');
      if (btn) btn.disabled = D.importLogs().length === 0;
    });
  }
  function exportImportLogs() {
    const list = importLogsFiltered();
    if (!list.length) { toast('当前筛选结果为空，没有可导出的导入记录', 'warn', 'alert-triangle'); return; }
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const head = ['导入时间', '操作人', '文件数', '入库', '跳过', '失败', '客户向', '结果', '文件明细'];
    const rows = list.map(log => {
      const items = (log.items || []).map(it => {
        const lbl = (LOG_ITEM_LABEL[it.status] || LOG_ITEM_LABEL.skipped)[0];
        return [it.fileName, it.model, it.customer, it.testDate, lbl, it.reason].filter(Boolean).join(' | ');
      }).join('；');
      return [fmtTime(log.createdAt), log.operator || log.operatorId || '', log.files || (log.items || []).length,
        log.imported, log.skipped, log.failed, importLogCustomers(log).join('/'), importLogStatus(log).label, items].map(q).join(',');
    });
    download('后焦报告导入记录_' + stamp() + '.csv', '\ufeff' + head.map(q).join(',') + '\r\n' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    toast('已导出 ' + list.length + ' 条导入记录', 'ok');
  }

  /* ============ 详情弹窗 ============ */
  function metricHtml(label, v, state, sub) {
    const cls = state === 'bad' ? ' bad' : state === 'warn' ? ' warn' : '';
    const tag = state === 'bad' ? ' · 不合格' : state === 'warn' ? ' · 预警' : '';
    return '<div class="metric' + cls + '">' +
      '<div class="m-k">' + label + tag + '</div>' +
      '<div class="m-v">' + fmt(v) + ' <span class="unit">μm</span></div>' +
      '<div class="m-l">' + sub + '</div>' +
    '</div>';
  }
  function openDetail(id) {
    const r = D.all().find(x => x.id === id);
    if (!r) return;
    state.detailId = id;
    const v = D.validVerdict(r);
    const res = D.resolveLimits(r);
    const lmx = res.limitMax, lmn = res.limitMin, lav = res.limitAve;
    const wMax = res.warnMax, wMin = res.warnMin, wAve = res.warnAve;
    const two = wMax != null || wAve != null, ready = !!res.ready;
    const subMax = ready ? (two ? '目标 &lt; ' + fmt(lmx) + (wMax != null ? ' · 预警 &lt; ' + fmt(wMax) : '') : '上限 &lt; ' + fmt(lmx)) : '限值待定';
    const subMin = ready ? (two ? '目标 &gt; ' + fmt(lmn) + (wMin != null ? ' · 预警 &gt; ' + fmt(wMin) : '') : '下限 &gt; ' + fmt(lmn)) : '限值待定';
    const subAve = ready ? (two ? '目标 &lt; ' + fmt(lav) + (wAve != null ? ' · 预警 &lt; ' + fmt(wAve) : '') : '上限 &lt; ' + fmt(lav)) : '限值待定';
    const stage = r.stage ? [r.stage.maxOfMax, r.stage.maxOfMin, r.stage.maxOfAve].map(s => s || '—').join(' / ') : '—';
    const src = r.testData ? '测试数据' : r.source === 'excel' ? 'Excel 自动解析' : r.source === 'example' ? '示例数据' : '手动录入';
    const ruleName = res.ruleName || r.ruleName || '';
    const ruleDetail = res.ruleDetail;
    const reportV = r.reportVerdict ? ((v && v !== '待判定' && r.reportVerdict !== v) ? r.reportVerdict + '（规则判定 ' + v + '）' : r.reportVerdict) : '';
    const dl = (k, val, full) => '<div class="dl' + (full ? ' dl-full' : '') + '"><dt>' + k + '</dt><dd>' + (val || '—') + '</dd></div>';
    const body =
      '<div class="detail-hero"><div><h3>' + esc(r.model) + '</h3><div class="sub"><span class="chip chip-cust">' + esc(r.customer) + '</span> · ' + esc(r.purpose) + ' · ' + esc(r.testDate) + ' · ' + esc(r.aperture || '光圈未填') + (r.example ? ' <span class="flag-ex">示例</span>' : '') + (r.testData ? ' <span class="flag-ex">测试</span>' : '') + '</div></div>' + badge(v) + '</div>' +
      '<div class="metric-row">' +
        metricHtml('Max of max', r.maxOfMax, D.metricState(r, 'maxOfMax'), subMax) +
        metricHtml('Max of min', r.maxOfMin, D.metricState(r, 'maxOfMin'), subMin) +
        metricHtml('Max of ave', r.maxOfAve, D.metricState(r, 'maxOfAve'), subAve) +
      '</div>' +
      '<div class="detail-grid">' +
        dl('测试目的', esc(r.purpose)) + dl('测试时间', esc(r.testDate)) +
        dl('测试人员', esc(r.operator || '—')) + dl('承认', esc(r.approver || '—')) +
        dl('镜头光圈', esc(r.aperture || '—')) + dl('基础机种', esc(r.baseModel)) +
        dl('报告类型', esc(D.reportCategory(r).label)) +
        (r.gradient ? dl('梯度 / 管控', esc(r.gradient)) : '') +
        (r.evalType ? dl('评价类型', esc(r.evalType)) : '') +
        dl('报告编号', esc(r.reportNo || '—')) + dl('对比阶段', esc(stage)) +
        dl('适用规则', esc(ruleName + (ruleDetail ? '（' + ruleDetail + '）' : '')), true) +
        (reportV ? dl('报告原文结论', esc(reportV)) : '') +
        (r.requirement ? dl('测试要求', esc(r.requirement), true) : '') +
        dl('数据来源', src) + dl('原始文件', esc(r.fileName || '—')) +
        dl('更新时间', esc(String(r.updatedAt || '').replace('T', ' ').slice(0, 19))) +
        (r.note ? dl('备注', esc(r.note), true) : '') +
      '</div>';
    $('#detailTitle').textContent = '报告详情';
    $('#detailBody').innerHTML = body;
    $('#detailDelete').hidden = !canEdit();
    $('#detailEdit').hidden = !canEdit();
    openModal($('#detailModal'));
    $('#detailClose').focus();
  }
  function closeDetail() { closeModal($('#detailModal')); state.detailId = null; }

  /* ============ 录入 / 编辑表单 ============ */
  function currentFormLimits() {
    const customer = $('#rfCustomer').value.trim();
    const model = $('#rfModel').value.trim().replace(/＋/g, '+');
    const baseInput = $('#rfBase').value.trim();
    const baseModel = baseInput || D.baseModelOf(model);
    return D.resolveLimits({ customer, model, baseModel, aperture: $('#rfAperture').value.trim() });
  }
  function updateVerdictPreview() {
    const lim = currentFormLimits();
    const raw = [$('#rfMax').value, $('#rfMin').value, $('#rfAve').value].map(s => s === '' ? NaN : Number(s));
    let html;
    if (raw.some(n => !Number.isFinite(n))) {
      html = '<span class="muted">填写三项数值后自动判定</span>';
    } else {
      const verdict = D.computeVerdict(Object.assign({ maxOfMax: raw[0], maxOfMin: raw[1], maxOfAve: raw[2] }, lim));
      html = badge(verdict);
    }
    const tail = lim.ready
      ? '<span class="muted">' + limitLine(lim, false) + '</span>'
      : (lim.warn ? '<span class="warn-txt">' + esc(lim.warn) + '</span>' : '');
    const prevV = $('#verdictPreview').dataset.v || '';
    $('#verdictPreview').innerHTML = html + '<span class="rule-tag">' + esc(lim.ruleName) + '</span>' + tail;
    const vb = $('#verdictPreview .badge');
    const curV = vb ? vb.textContent : '';
    $('#verdictPreview').dataset.v = curV;
    if (M && vb && curV && curV !== prevV) M.pop(vb);
  }
  function openRecordModal(rec) {
    if (!canEdit()) { toast('访客仅可查看数据', 'warn', 'alert-triangle'); return; }
    state.editingId = rec ? rec.id : null;
    $('#modalTitle').textContent = rec ? '编辑记录' : '手动录入';
    $('#rfId').value = rec ? rec.id : '';
    $('#rfCustomer').value = rec ? rec.customer : (state.filters.customer || (D.customers()[0] || ''));
    $('#rfModel').value = rec ? rec.model : '';
    $('#rfBase').value = rec ? rec.baseModel : '';
    $('#rfDate').value = rec ? rec.testDate : todayISO();
    $('#rfPurpose').value = rec ? rec.purpose : '月度定期';
    $('#rfReportNo').value = rec ? (rec.reportNo || '') : '';
    $('#rfMax').value = rec ? rec.maxOfMax : '';
    $('#rfMin').value = rec ? rec.maxOfMin : '';
    $('#rfAve').value = rec ? rec.maxOfAve : '';
    $('#rfOp').value = rec ? (rec.operator || '') : '';
    $('#rfAperture').value = rec ? (rec.aperture || '') : '';
    $('#rfRemark').value = rec ? (rec.note || '') : '';
    $('#formError').textContent = '';
    updateVerdictPreview();
    openModal($('#recordModal'));
    (state.editingId ? $('#rfModel') : $('#rfCustomer')).focus();
  }
  function closeRecordModal() { closeModal($('#recordModal')); state.editingId = null; }
  function submitRecord(e) {
    e.preventDefault();
    if (!canEdit()) { $('#formError').textContent = '访客仅可查看数据，无法保存'; return; }
    const errs = [];
    const customer = $('#rfCustomer').value.trim();
    const model = $('#rfModel').value.trim().replace(/＋/g, '+');
    const baseInput = $('#rfBase').value.trim();
    const baseModel = baseInput || D.baseModelOf(model);
    const testDate = $('#rfDate').value;
    const purpose = $('#rfPurpose').value.trim();
    const aperture = $('#rfAperture').value.trim();
    if (!customer) errs.push('请填写客户向');
    if (!model) errs.push('请填写镜头型号');
    if (!testDate) errs.push('请选择测试时间');
    if (!purpose) errs.push('请填写测试目的');
    if (!aperture) errs.push('请填写镜头光圈（限值依据）');
    else if (!isFinite(D.parseAperture(aperture))) errs.push('镜头光圈格式应类似 F1.0 或 F2.0');
    const numOf = sel => { const s = $(sel).value.trim(); const n = s === '' ? NaN : Number(s); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
    const mx = numOf('#rfMax'), mn = numOf('#rfMin'), av = numOf('#rfAve');
    if (!isFinite(mx)) errs.push('Max of max 需为数字');
    if (!isFinite(mn)) errs.push('Max of min 需为数字');
    if (!isFinite(av)) errs.push('Max of ave 需为数字');
    if (mn > mx && isFinite(mn) && isFinite(mx)) errs.push('Max of min 不应大于 Max of max');
    if (errs.length) { $('#formError').textContent = errs.join('；'); return; }
    $('#formError').textContent = '';
    const lim = D.resolveLimits({ customer, model, baseModel, aperture });
    const requirement = lim.ready ? '实验前后镜头后焦变化最大不超过' + lim.limitMax + 'μm，均值不超过' + lim.limitAve + 'μm' : '';
    const fields = {
      customer: customer.toUpperCase(), model, baseModel, testDate, purpose,
      reportNo: $('#rfReportNo').value.trim(), maxOfMax: mx, maxOfMin: mn, maxOfAve: av,
      operator: $('#rfOp').value.trim(), aperture, note: $('#rfRemark').value.trim()
    };
    withBusy($('#recordForm button[type=submit]'), async () => {
      try {
        if (state.editingId) {
          const old = D.all().find(r => r.id === state.editingId);
          if (!old) { toast('记录不存在，可能已被其他成员删除', 'bad'); closeRecordModal(); renderView(state.view); return; }
          await D.update(state.editingId, Object.assign({}, fields, {
            source: old.source, fileName: old.fileName || '', example: !!old.example,
            reportVerdict: old.reportVerdict || '', reportLimits: old.reportLimits || null,
            requirement: old.requirement || requirement, stage: old.stage || {}
          }));
          toast('记录已更新', 'ok');
        } else {
          await D.add(Object.assign({}, fields, {
            source: 'manual', fileName: '', example: false, stage: {}, reportVerdict: '', reportLimits: null, requirement
          }));
          toast('已手动录入一条记录', 'ok');
        }
        closeRecordModal();
        refreshDatalists(); renderChrome(); renderView(state.view);
      } catch (err) {
        $('#formError').textContent = (err && err.message) || '保存失败，请稍后重试';
      }
    });
  }
  async function deleteRecord(id, fromDetail) {
    if (!canEdit()) { toast('访客仅可查看数据，无法删除', 'warn', 'alert-triangle'); return; }
    const r = D.all().find(x => x.id === id);
    if (!r) return;
    const yes = await askConfirm({
      title: '删除后焦记录',
      message: '确定删除「' + r.model + ' · ' + r.testDate + '」这条后焦记录？此操作不可撤销。',
      okText: '删除'
    });
    if (!yes) return;
    const run = async () => {
      try {
        await D.remove(id);
        if (fromDetail) closeDetail();
        refreshDatalists(); renderChrome(); renderView(state.view);
        toast('记录已删除', 'ok');
      } catch (err) { toast((err && err.message) || '删除失败，请稍后重试', 'bad', 'circle-x'); }
    };
    if (fromDetail) withBusy($('#detailDelete'), run); else run();
  }

  /* ============ 系统设置 ============ */
  const RULE_ROWS = [
    { key: 'f10', name: 'F1.0 档', sub: 'F < 1.2' },
    { key: 'gt', name: '非 F1.0 档', sub: 'F ≥ 1.2' },
    { key: 'cost', name: '12 系列', sub: '12 开头五位机种' }
  ];
  const ruleHasWarn = (name, c) => name === 'Y15' || D.hasWarnFields(c);
  function renderRules() {
    const r = state.rulesDraft || D.getRules();
    const cards = Object.keys(r.customers).map(name => {
      const c = r.customers[name], warn = ruleHasWarn(name, c);
      const th = warn
        ? '<th>最大目标</th><th>均值目标</th><th>最大预警</th><th>均值预警</th>'
        : '<th>最大上限</th><th>均值上限</th>';
      const inp = (f, v, label) => '<input class="rule-num" type="number" step="0.01" min="0" inputmode="decimal" data-cust="' + esc(name) + '" data-f="' + f + '" value="' + esc(v == null ? '' : v) + '" aria-label="' + esc(label) + '">';
      const rows = RULE_ROWS.map(row => {
        let tds = '<td>' + inp(row.key + 'Max', c[row.key + 'Max'], name + ' ' + row.name + ' 最大' + (warn ? '目标' : '')) + '</td>' +
          '<td>' + inp(row.key + 'Ave', c[row.key + 'Ave'], name + ' ' + row.name + ' 均值' + (warn ? '目标' : '')) + '</td>';
        if (warn) tds += '<td>' + inp(row.key + 'WarnMax', c[row.key + 'WarnMax'], name + ' ' + row.name + ' 最大预警') + '</td>' +
          '<td>' + inp(row.key + 'WarnAve', c[row.key + 'WarnAve'], name + ' ' + row.name + ' 均值预警') + '</td>';
        return '<tr><td>' + row.name + '<small>' + row.sub + '</small></td>' + tds + '</tr>';
      }).join('');
      return '<div class="rule-card" data-cust-card="' + esc(name) + '">' +
        '<div class="rule-card-head"><div class="left"><span class="chip chip-cust">' + esc(name) + '</span><span class="rule-kind">' + (warn ? '目标 / 预警两级判定' : '目标上限判定') + '</span></div>' +
        '<button type="button" class="icon-btn danger" data-del-rule="' + esc(name) + '" aria-label="删除 ' + esc(name) + ' 规则" title="删除规则">' + svg('trash-2') + '</button></div>' +
        '<table class="rule-matrix"><thead><tr><th>适用范围</th>' + th + '</tr></thead><tbody>' + rows + '</tbody></table>' +
      '</div>';
    }).join('');
    $('#ruleCards').innerHTML = cards +
      '<div class="rule-card rule-card-wide">' +
        '<div class="rule-card-head"><div class="left"><span class="chip">其他客户向</span><span class="rule-kind">默认上限（含 12 系列）</span></div></div>' +
        '<div class="rule-default">' +
          '<label>最大上限<input class="rule-num" id="setDefaultMax" type="number" step="0.01" min="0" value="' + esc(r.defaultMax) + '"></label>' +
          '<label>均值上限<input class="rule-num" id="setDefaultAve" type="number" step="0.01" min="0" value="' + esc(r.defaultAve) + '"></label>' +
        '</div>' +
      '</div>';
    if (M && $('#ruleCards').offsetParent) M.rows('#ruleCards', '.rule-card');
  }
  function collectRules() {
    const draft = state.rulesDraft ? JSON.parse(JSON.stringify(state.rulesDraft)) : D.getRules();
    draft.defaultMax = Number($('#setDefaultMax').value);
    draft.defaultAve = Number($('#setDefaultAve').value);
    $$('#ruleCards .rule-num[data-cust]').forEach(inp => {
      const name = inp.dataset.cust, f = inp.dataset.f;
      if (name && f && draft.customers[name]) draft.customers[name][f] = inp.value.trim() === '' ? NaN : Number(inp.value);
    });
    state.rulesDraft = draft;
    return draft;
  }
  function validateRules(r) {
    const errs = [];
    const pos = (v, label) => { if (!(Number.isFinite(v) && v > 0)) errs.push(label + '需为大于 0 的数字'); };
    pos(r.defaultMax, '默认最大上限'); pos(r.defaultAve, '默认均值上限');
    Object.keys(r.customers).forEach(name => {
      const c = r.customers[name], warn = ruleHasWarn(name, c);
      RULE_ROWS.forEach(row => {
        const label = name + ' ' + row.name;
        pos(c[row.key + 'Max'], label + ' 最大' + (warn ? '目标' : ''));
        pos(c[row.key + 'Ave'], label + ' 均值' + (warn ? '目标' : ''));
        if (!warn) return;
        pos(c[row.key + 'WarnMax'], label + ' 最大预警');
        pos(c[row.key + 'WarnAve'], label + ' 均值预警');
        if (Number.isFinite(c[row.key + 'WarnMax']) && Number.isFinite(c[row.key + 'Max']) && c[row.key + 'WarnMax'] <= c[row.key + 'Max']) errs.push(label + ' 最大预警值需大于目标值');
        if (Number.isFinite(c[row.key + 'WarnAve']) && Number.isFinite(c[row.key + 'Ave']) && c[row.key + 'WarnAve'] <= c[row.key + 'Ave']) errs.push(label + ' 均值预警值需大于目标值');
      });
    });
    return errs;
  }
  function updateMaintButtons() {
    $('#btnClearExample').disabled = D.all().filter(r => r.example).length === 0;
    $('#btnWipe').disabled = D.all().length === 0;
  }
  function updateTestDataPanel() {
    const n = D.all().filter(r => r.testData).length;
    const cnt = $('#testDataCount');
    if (cnt) { const nv = n + ' 条'; if (cnt.textContent !== nv) { cnt.textContent = nv; if (M) M.pop(cnt); } }
    if ($('#btnDelTestLatest')) $('#btnDelTestLatest').disabled = n === 0;
    if ($('#btnClearTest')) $('#btnClearTest').disabled = n === 0;
  }
  function showSettingsTab(tab) {
    const allowed = isAdmin() ? ['rules', 'members', 'testdata', 'maint'] : ['maint'];
    if (!allowed.includes(tab)) tab = allowed[0];
    state.settingsTab = tab;
    $$('#settingsTabs .stab').forEach(b => {
      const on = b.dataset.stab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.stab-panel').forEach(p => { p.hidden = p.dataset.stabPanel !== tab; });
    const panel = $('.stab-panel[data-stab-panel="' + tab + '"]');
    if (M && panel) {
      M.panelIn(panel);
      if (tab === 'rules') M.rows('#ruleCards', '.rule-card');
    }
    if (tab === 'members') { renderCurrentMember(); loadMembers(false); }
    if (tab === 'testdata') updateTestDataPanel();
    if (tab === 'maint') updateMaintButtons();
  }
  function renderSettings() {
    state.rulesDraft = D.getRules();
    renderRules();
    ['#newRuleCustomer', '#newF10Max', '#newF10Ave', '#newGtMax', '#newGtAve'].forEach(s => { $(s).value = ''; });
    updateMaintButtons();
    updateTestDataPanel();
    const admin = isAdmin();
    $('#settingsTabs').hidden = !admin;
    const allowed = admin ? ['rules', 'members', 'testdata', 'maint'] : ['maint'];
    if (!allowed.includes(state.settingsTab)) state.settingsTab = admin ? 'rules' : 'maint';
    showSettingsTab(state.settingsTab);
  }
  function saveRules() {
    if (!isAdmin()) { toast('仅管理员可修改限值规则', 'warn', 'alert-triangle'); return; }
    const draft = collectRules();
    const errs = validateRules(draft);
    if (errs.length) { toast(errs[0], 'warn', 'alert-triangle'); return; }
    withBusy($('#btnSaveRules'), async () => {
      const before = new Map(D.all().map(r => [r.id, r.verdict]));
      await D.setRules(draft);
      const changed = D.all().filter(r => before.get(r.id) !== r.verdict).length;
      state.rulesDraft = D.getRules();
      renderRules();
      refreshDatalists(); renderChrome();
      toast('规则已保存，' + D.all().length + ' 条记录已重算' + (changed ? '（' + changed + ' 条判定变化）' : ''), 'ok');
    });
  }
  function addCustRule() {
    if (!isAdmin()) { toast('仅管理员可修改限值规则', 'warn', 'alert-triangle'); return; }
    const name = $('#newRuleCustomer').value.trim().toUpperCase();
    if (!name) { toast('请填写客户向', 'warn', 'alert-triangle'); $('#newRuleCustomer').focus(); return; }
    if (!/^[A-Z0-9][A-Z0-9_-]{0,15}$/.test(name)) { toast('客户向仅支持字母、数字、下划线和短横线', 'warn', 'alert-triangle'); return; }
    const draft = collectRules();
    if (draft.customers[name]) { toast('客户向「' + name + '」已有规则', 'warn', 'alert-triangle'); return; }
    const spec = [['#newF10Max', 'F1.0 档 最大'], ['#newF10Ave', 'F1.0 档 均值'], ['#newGtMax', '非 F1.0 档 最大'], ['#newGtAve', '非 F1.0 档 均值']];
    const vals = spec.map(([s]) => { const t = $(s).value.trim(); return t === '' ? NaN : Number(t); });
    if (vals.some(v => !(Number.isFinite(v) && v > 0))) { toast('请填写 4 个大于 0 的限值', 'warn', 'alert-triangle'); return; }
    const def = D.getRules();
    draft.customers[name] = { f10Max: vals[0], f10Ave: vals[1], gtMax: vals[2], gtAve: vals[3], costMax: def.defaultMax, costAve: def.defaultAve };
    state.rulesDraft = draft;
    ['#newRuleCustomer', '#newF10Max', '#newF10Ave', '#newGtMax', '#newGtAve'].forEach(s => { $(s).value = ''; });
    renderRules();
    toast('已添加「' + name + '」，点击「保存并重算」生效', 'ok');
  }
  /* ============ 人员管理（管理员） ============ */
  function fmtTime(v) {
    const s = String(v || '');
    if (!s) return '—';
    const d = new Date(s);
    if (isNaN(d.getTime())) return s.replace('T', ' ').slice(0, 16);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function renderCurrentMember() {
    const wrap = $('#currentMemberInfo');
    if (!wrap) return;
    const u = currentUser || {};
    const emp = String(u.employeeId || '');
    const mine = (state.members || []).find(m => String(m.employeeId || '').toLowerCase() === emp.toLowerCase());
    const roleHtml = u.role === 'admin' ? '<span class="chip chip-cust">管理员</span>' : u.role === 'guest' ? '<span class="chip">访客</span>' : '<span class="chip">成员</span>';
    const activeHtml = mine ? (mine.active ? '<span class="badge badge-ok">启用</span>' : '<span class="badge badge-muted">停用</span>') : '<span class="muted">—</span>';
    const created = mine && mine.createdAt ? fmtTime(mine.createdAt) : '—';
    const info = BFCloud.sessionInfo ? BFCloud.sessionInfo() : null;
    const expires = info && info.expiresAt ? fmtTime(info.expiresAt) : '—';
    wrap.innerHTML =
      '<div class="dl"><dt>工号</dt><dd><strong>' + esc(emp || '—') + '</strong></dd></div>' +
      '<div class="dl"><dt>角色</dt><dd>' + roleHtml + '</dd></div>' +
      '<div class="dl"><dt>状态</dt><dd>' + activeHtml + '</dd></div>' +
      '<div class="dl"><dt>创建时间</dt><dd>' + esc(created) + '</dd></div>' +
      '<div class="dl"><dt>会话有效期至</dt><dd>' + esc(expires) + '</dd></div>';
  }
  async function loadMembers(silent) {
    const wrap = $('#memberList');
    if (!wrap) return;
    const seq = ++state.memberSeq;
    if (!silent) wrap.innerHTML = '<div class="empty"><span>正在加载成员…</span></div>';
    try {
      const list = await BFCloud.adminListMembers();
      if (seq !== state.memberSeq) return;
      state.members = Array.isArray(list) ? list : [];
      renderMembers();
    } catch (err) {
      if (seq !== state.memberSeq) return;
      state.members = null;
      renderCurrentMember();
      wrap.innerHTML = '<div class="empty"><strong>成员列表加载失败</strong><span>' + esc((err && err.message) || '请稍后重试') + '</span></div>';
    }
  }
  function renderMembers() {
    renderCurrentMember();
    const list = state.members || [];
    const mc = $('#memberCount');
    if (mc) { const nv = list.length + ' 人'; if (mc.textContent !== nv) { mc.textContent = nv; if (M) M.pop(mc); } }
    if (!list.length) {
      $('#memberList').innerHTML = '<div class="empty"><strong>暂无成员</strong></div>';
      return;
    }
    const me = String((currentUser && currentUser.employeeId) || '').toLowerCase();
    $('#memberList').innerHTML = '<div class="table-wrap"><table class="tbl"><thead><tr><th>工号</th><th>角色</th><th>状态</th><th>创建时间</th><th class="r">操作</th></tr></thead><tbody>' +
      list.map(m => {
        const id = String(m.employeeId || '');
        const isMe = id.toLowerCase() === me;
        const adminRow = m.role === 'admin';
        return '<tr>' +
          '<td><strong>' + esc(id) + '</strong>' + (isMe ? '<span class="badge badge-soft" style="margin-left:6px">当前</span>' : '') + '</td>' +
          '<td>' + (adminRow ? '<span class="chip chip-cust">管理员</span>' : '<span class="chip">成员</span>') + '</td>' +
          '<td>' + (m.active ? '<span class="badge badge-ok">启用</span>' : '<span class="badge badge-muted">停用</span>') + '</td>' +
          '<td class="num muted" style="white-space:nowrap">' + esc(fmtTime(m.createdAt)) + '</td>' +
          '<td class="r"><div class="row-actions">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-m-act="edit" data-emp="' + esc(id) + '">编辑</button>' +
            (adminRow ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-m-act="toggle" data-emp="' + esc(id) + '" data-active="' + (m.active ? '1' : '0') + '">' + (m.active ? '停用' : '启用') + '</button>') +
          '</div></td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>';
    if (M) M.rows('#memberList', 'tbody tr');
  }
  function addMember() {
    if (!isAdmin()) return;
    const idEl = $('#newMemberId'), pwdEl = $('#newMemberPwd'), roleEl = $('#newMemberRole');
    const id = idEl.value.trim(), pwd = pwdEl.value, role = roleEl ? roleEl.value : 'member';
    if (!/^[A-Za-z0-9._-]{2,32}$/.test(id)) { toast('工号格式不正确（2–32 位字母、数字、. _ -）', 'warn', 'alert-triangle'); idEl.focus(); return; }
    if (!pwdOk(pwd)) { toast('初始密码需为 8–72 位，且包含字母和数字', 'warn', 'alert-triangle'); pwdEl.focus(); return; }
    withBusy($('#btnAddMember'), async () => {
      await BFCloud.adminCreateMember(id, pwd, role);
      idEl.value = ''; pwdEl.value = ''; if (roleEl) roleEl.value = 'member';
      toast('已新增' + (role === 'admin' ? '管理员 ' : '成员 ') + id, 'ok');
      await loadMembers(true);
    });
  }
  async function toggleMember(id, activeNow, btn) {
    if (!isAdmin()) return;
    const next = !activeNow;
    const yes = await askConfirm({
      title: next ? '启用成员' : '停用成员',
      message: next
        ? '启用成员「' + id + '」后，该工号可重新登录维护数据。'
        : '停用成员「' + id + '」后，该工号将立即退出登录且无法再登录，历史记录保留。',
      okText: next ? '启用' : '停用',
      danger: !next
    });
    if (!yes) return;
    withBusy(btn, async () => {
      await BFCloud.adminSetMemberActive(id, next);
      toast((next ? '已启用 ' : '已停用 ') + id, 'ok');
      await loadMembers(true);
    });
  }
  function openPwdModal(emp) {
    if (!isAdmin()) return;
    const m = (state.members || []).find(x => String(x.employeeId || '').toLowerCase() === String(emp || '').toLowerCase());
    state.pwdTarget = emp;
    $('#pwdTitle').textContent = '编辑成员';
    $('#pwdEmpId').value = emp || '';
    $('#pwdNew').value = '';
    $('#pwdRole').value = (m && m.role === 'admin') ? 'admin' : 'member';
    $('#pwdError').textContent = '';
    openModal($('#pwdModal'));
    $('#pwdNew').focus();
  }
  function closePwdModal() {
    closeModal($('#pwdModal'));
    state.pwdTarget = '';
    $('#pwdTitle').textContent = '编辑成员';
    $('#pwdError').textContent = '';
  }
  function submitPwd(e) {
    e.preventDefault();
    if (!isAdmin()) return;
    const target = state.pwdTarget;
    const newId = $('#pwdEmpId').value.trim(), pwd = $('#pwdNew').value, role = $('#pwdRole').value;
    if (!target) return;
    if (!/^[A-Za-z0-9._-]{2,32}$/.test(newId)) { $('#pwdError').textContent = '工号格式不正确（2–32 位字母、数字、. _ -）'; return; }
    if (pwd && !pwdOk(pwd)) { $('#pwdError').textContent = '密码需为 8–72 位，且包含字母和数字'; return; }
    $('#pwdError').textContent = '';
    withBusy($('#pwdForm button[type=submit]'), async () => {
      let saved;
      try {
        saved = await BFCloud.adminUpdateMember(target, { employeeId: newId, password: pwd, role });
      } catch (err) {
        $('#pwdError').textContent = (err && err.message) || '保存失败，请稍后重试';
        return;
      }
      const self = String((currentUser && currentUser.employeeId) || '').toLowerCase() === target.toLowerCase();
      const selfChanged = self && (newId.toLowerCase() !== target.toLowerCase() || !!pwd || (currentUser && currentUser.role !== role));
      const finalId = (saved && saved.employeeId) || newId;
      closePwdModal();
      if (selfChanged) { await handleLogout('账号信息已更新，请重新登录'); return; }
      toast('已更新成员 ' + finalId, 'ok');
      await loadMembers(true);
    });
  }

  /* ============ 测试数据（管理员快捷造数） ============ */
  function dateOffset(days) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  const TEST_PRESETS = {
    ok: { customer: 'Y11', model: 'YT11001+IR0650', baseModel: 'YT11001', aperture: 'F1.0', maxOfMax: 4.5, maxOfMin: -5.2, maxOfAve: 3.1 },
    warn: { customer: 'Y15', model: 'YT15001+IR0650', baseModel: 'YT15001', aperture: 'F1.0', maxOfMax: 7.0, maxOfMin: -5.5, maxOfAve: 4.8 },
    bad: { customer: 'Y15', model: 'YT15002+IR0650', baseModel: 'YT15002', aperture: 'F2.0', maxOfMax: 10.8, maxOfMin: -6.0, maxOfAve: 5.0 }
  };
  function testRecord(kind, seq) {
    const p = TEST_PRESETS[kind] || TEST_PRESETS.ok;
    const n = D.all().filter(r => r.testData && r.model === p.model).length + (seq || 0);
    const r2 = v => Math.round(v * 100) / 100;
    return Object.assign({}, p, {
      testData: true, source: 'test', purpose: '月度定期', testDate: dateOffset((n * 3 + 1) % 60),
      operator: '测试员', note: '测试数据', fileName: '',
      maxOfMax: r2(p.maxOfMax + (n % 3) * 0.1),
      maxOfMin: r2(p.maxOfMin - (n % 2) * 0.1),
      maxOfAve: r2(p.maxOfAve + (n % 2) * 0.1)
    });
  }
  function addTests(kinds, btn) {
    if (!isAdmin()) return;
    withBusy(btn, async () => {
      const list = kinds.map((k, i) => testRecord(k, i));
      await D.addMany(list);
      refreshDatalists(); renderChrome(); updateTestDataPanel();
      toast('已新增 ' + list.length + ' 条测试数据', 'ok');
    });
  }
  function deleteLatestTest(btn) {
    if (!isAdmin()) return;
    const list = D.all().filter(r => r.testData).sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.testDate || '').localeCompare(String(a.testDate || '')));
    if (!list.length) { toast('当前没有测试数据', 'warn', 'alert-triangle'); return; }
    const r = list[0];
    withBusy(btn, async () => {
      await D.remove(r.id);
      refreshDatalists(); renderChrome(); updateTestDataPanel();
      toast('已删除测试数据（' + r.model + ' · ' + r.testDate + '）', 'ok');
    }).then(updateTestDataPanel);
  }
  async function clearTests(btn) {
    if (!isAdmin()) return;
    const list = D.all().filter(r => r.testData);
    if (!list.length) { toast('当前没有测试数据', 'warn', 'alert-triangle'); return; }
    const yes = await askConfirm({
      title: '删除全部测试数据',
      message: '确定删除全部 ' + list.length + ' 条测试数据？其他记录不受影响。',
      okText: '删除'
    });
    if (!yes) return;
    withBusy(btn, async () => {
      const c = await D.removeMany(list.map(r => r.id));
      refreshDatalists(); renderChrome(); updateTestDataPanel();
      toast('已删除 ' + c + ' 条测试数据', 'ok');
    }).then(updateTestDataPanel);
  }

  function exportCsv(list, name) {
    const head = ['测试时间', '客户向', '镜头型号', '基础机种', '测试目的', 'Max of max(μm)', 'Max of min(μm)', 'Max of ave(μm)', '判定', '上限', '下限', '均值上限', '限值规则', '对比阶段(最大/最小/均值)', '测试人员', '承认', '镜头光圈', '报告编号', '原始文件', '来源', '备注'];
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = list.map(r => {
      const stage = r.stage ? [r.stage.maxOfMax, r.stage.maxOfMin, r.stage.maxOfAve].join(' / ') : '';
      return [r.testDate, r.customer, r.model, r.baseModel, r.purpose, fmt(r.maxOfMax), fmt(r.maxOfMin), fmt(r.maxOfAve), D.validVerdict(r), r.limitMax, r.limitMin, r.limitAve, r.ruleName || '', stage, r.operator, r.approver, r.aperture, r.reportNo, r.fileName, r.testData ? '测试数据' : r.source === 'excel' ? 'Excel解析' : r.source === 'example' ? '示例' : '手动', r.note].map(q).join(',');
    });
    download((name || ('后焦测试记录_' + stamp())) + '.csv', '\ufeff' + head.map(q).join(',') + '\r\n' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    toast('已导出 ' + list.length + ' 条记录为 CSV', 'ok');
  }
  function backupJson() {
    const payload = { app: 'backfocus-data', version: 2, exportedAt: new Date().toISOString(), rules: D.getRules(), records: D.all() };
    download('后焦数据备份_' + stamp() + '.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    toast('已导出 JSON 备份（' + D.all().length + ' 条）', 'ok');
  }
  function restoreFile(file) {
    if (!file) return;
    if (!canEdit()) { toast('访客仅可查看数据，无法恢复备份', 'warn', 'alert-triangle'); return; }
    file.text().then(async txt => {
      let data;
      try { data = JSON.parse(txt); } catch (e) { toast('JSON 文件格式错误', 'bad'); return; }
      const recs = Array.isArray(data) ? data : (data && data.records);
      if (!Array.isArray(recs)) { toast('备份文件中没有 records 数组', 'bad'); return; }
      if (!recs.length) { toast('备份文件中没有记录', 'warn', 'alert-triangle'); return; }
      const yes = await askConfirm({
        title: '追加备份记录',
        message: '将备份中未重复的 ' + recs.length + ' 条记录追加到共享数据？已有记录不会被覆盖。',
        okText: '追加',
        danger: false
      });
      if (!yes) return;
      try {
        const n = await D.restoreBackup(recs);
        refreshDatalists(); renderChrome(); renderView(state.view);
        toast(n ? '已追加 ' + n + ' 条记录' + (n < recs.length ? '，跳过 ' + (recs.length - n) + ' 条重复或无效记录' : '') : '没有可追加的新记录', n ? 'ok' : 'warn');
      } catch (err) { toast((err && err.message) || '恢复失败，请稍后重试', 'bad'); }
    }).catch(() => toast('读取备份文件失败', 'bad'));
  }

  /* ============ 事件绑定 ============ */
  function bind() {
    $$('.nav-item').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
    $('#openNav').addEventListener('click', openSidebar);
    $('#closeNav').addEventListener('click', closeSidebar);
    $('#sidebarMask').addEventListener('click', closeSidebar);
    window.addEventListener('hashchange', () => activateView(viewFromHash()));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !currentUser) return;
      if (window.BFRealtime) window.BFRealtime.nudge();
      scheduleSync(60);
    });
    window.addEventListener('online', () => {
      if (!currentUser) return;
      if (window.BFRealtime) window.BFRealtime.nudge();
      scheduleSync(60);
    });
    window.addEventListener('focus', () => { if (currentUser) scheduleSync(350); });

    $('#btnExport').addEventListener('click', () => exportCsv(D.all(), '后焦测试记录_全部_' + stamp()));
    $('#btnQuickImport').addEventListener('click', () => go('import'));

    // 总览
    $('#dashGroupSeg').addEventListener('click', e => {
      const b = e.target.closest('.seg-btn'); if (!b) return;
      state.dashGroup = b.dataset.group;
      $$('#dashGroupSeg .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      renderDashboard(true);
    });
    $('#dashSummary').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-trend-model]'); if (!tr) return;
      state.trend.customer = tr.dataset.trendCustomer;
      state.trend.model = tr.dataset.trendModel;
      state.trend.purpose = '';
      go('trend');
    });
    $('#dashSummary').addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const tr = e.target.closest('tr[data-trend-model]'); if (!tr) return;
      e.preventDefault(); tr.click();
    });
    $('#recentList').addEventListener('click', e => {
      const b = e.target.closest('[data-detail]'); if (!b) return;
      openDetail(b.dataset.detail);
    });
    $('#custCards').addEventListener('click', e => {
      const b = e.target.closest('[data-cust]'); if (!b) return;
      if (isGuest()) {
        state.trend.customer = b.dataset.cust; state.trend.model = ''; state.trend.purpose = '';
        go('trend');
        return;
      }
      resetFilters(false);
      state.filters.customer = b.dataset.cust;
      state.page = 1;
      go('records');
    });
    $$('[data-goto]').forEach(b => b.addEventListener('click', () => go(b.dataset.goto)));

    // 推移分析
    ['#trendCustomer', '#trendPurpose', '#trendType'].forEach(sel => {
      $(sel).addEventListener('change', () => {
        if (sel === '#trendCustomer') {
          state.trend.customer = $('#trendCustomer').value;
          state.trend.purpose = '';
          state.trend.reportType = '';
        } else if (sel === '#trendPurpose') {
          state.trend.purpose = $('#trendPurpose').value;
        } else {
          state.trend.reportType = $('#trendType').value;
        }
        renderTrendView();
      });
    });
    mountCombo($('#trendModel'), {
      autoPick: true,
      onPick: v => {
        if (!v || v === state.trend.model) return;
        state.trend.model = v; state.trend.purpose = '';
        renderTrendView();
      }
    });
    $('#trendPeriod').addEventListener('change', e => {
      state.trend.period = e.target.value;
      state.trend.monthSel = []; state.trend.periodQuarter = ''; state.trend.periodYear = '';
      state.trend.monthOpen = false;
      renderTrendView();
      if (M && state.trend.period) M.fade($('#trendPeriodValueWrap'));
    });
    $('#trendQuarter').addEventListener('change', e => { state.trend.periodQuarter = e.target.value; renderTrendView(); });
    $('#trendYear').addEventListener('change', e => { state.trend.periodYear = e.target.value; renderTrendView(); });
    $('#trendMonthBtn').addEventListener('click', () => {
      if (state.trend.period !== 'month') return;
      setMonthOpen(!state.trend.monthOpen);
    });
    $('#trendMonthPanel').addEventListener('click', e => {
      if (state.trend.period !== 'month') return;
      const chk = e.target.closest('[data-month-check]');
      if (chk) {
        e.stopPropagation();
        const m = Number(chk.dataset.monthCheck);
        const sel = state.trend.monthSel.slice();
        const i = sel.indexOf(m);
        if (i >= 0) sel.splice(i, 1); else sel.push(m);
        state.trend.monthSel = sel.sort((a, b) => a - b);
        renderTrendView();
        if (M) M.pop(document.querySelector('#trendMonthPanel .multi-check[data-month-check="' + m + '"]'));
        return;
      }
      if (e.target.closest('[data-month-all]')) {
        state.trend.monthSel = [];
        state.trend.monthOpen = false;
        renderTrendView();
        return;
      }
      const row = e.target.closest('.multi-item[data-month]');
      if (!row) return;
      state.trend.monthSel = [Number(row.dataset.month)];
      state.trend.monthOpen = false;
      renderTrendView();
    });
    document.addEventListener('click', e => {
      if (!state.trend.monthOpen) return;
      if (e.target.closest('#trendMonthMulti')) return;
      setMonthOpen(false);
    });
    $('#trendTable').addEventListener('click', e => {
      const b = e.target.closest('[data-detail]'); if (!b) return;
      openDetail(b.dataset.detail);
    });

    // 数据台账筛选
    $('#fSearch').addEventListener('input', e => { state.filters.q = e.target.value; state.page = 1; renderRecords(); });
    $('#fCustomer').addEventListener('change', e => { state.filters.customer = e.target.value; state.filters.model = ''; state.filters.purpose = ''; state.page = 1; renderRecords(true); });
    const applyModel = v => { state.filters.model = String(v || '').trim(); state.filters.purpose = ''; state.page = 1; renderRecords(true); };
    mountCombo($('#fModel'), { onPick: applyModel, onText: applyModel, onType: applyModel });
    $('#fPurpose').addEventListener('change', e => { state.filters.purpose = e.target.value; state.page = 1; renderRecords(true); });
    $('#fVerdict').addEventListener('change', e => { state.filters.verdict = e.target.value; state.page = 1; renderRecords(true); });
    $('#fFrom').addEventListener('change', e => { state.filters.from = e.target.value; state.page = 1; renderRecords(true); });
    $('#fTo').addEventListener('change', e => { state.filters.to = e.target.value; state.page = 1; renderRecords(true); });
    $('#btnResetFilter').addEventListener('click', () => { resetFilters(true); });
    $('#btnAddRecord').addEventListener('click', () => openRecordModal(null));
    $('#btnExportCsv').addEventListener('click', () => {
      const list = currentFiltered();
      if (!list.length) { toast('当前筛选结果为空，没有可导出的记录', 'warn', 'alert-triangle'); return; }
      exportCsv(list, '后焦测试记录_' + stamp());
    });
    $('#recordsTable').addEventListener('click', e => {
      const act = e.target.closest('[data-act]');
      if (act) {
        e.stopPropagation();
        const id = act.dataset.id;
        if (act.dataset.act === 'view') openDetail(id);
        else if (act.dataset.act === 'edit') { const r = D.all().find(x => x.id === id); if (r) openRecordModal(r); }
        else if (act.dataset.act === 'del') deleteRecord(id, false);
        return;
      }
      const tr = e.target.closest('tr[data-id]');
      if (tr) openDetail(tr.dataset.id);
    });
    $('#pager').addEventListener('click', e => {
      const b = e.target.closest('[data-page]');
      if (!b || b.disabled) return;
      state.page = Number(b.dataset.page) || 1;
      renderRecords(true);
    });
    $('#pager').addEventListener('change', e => {
      if (e.target.id === 'pgSize') { state.pageSize = Number(e.target.value) || 10; state.page = 1; renderRecords(true); }
    });

    // 报告总览
    [['#rpCustomer', 'customer'], ['#rpType', 'type'], ['#rpSub', 'sub'], ['#rpVerdict', 'verdict'], ['#rpFrom', 'from'], ['#rpTo', 'to']].forEach(pair => {
      $(pair[0]).addEventListener('change', () => {
        state.reportFilters[pair[1]] = $(pair[0]).value;
        renderReports(true);
      });
    });
    $('#rpSearch').addEventListener('input', e => { state.reportFilters.q = e.target.value; renderReports(false); });
    $('#btnRpReset').addEventListener('click', () => { state.reportFilters = emptyReportFilters(); renderReports(true); });
    $('#rpModels').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-report-key]');
      if (tr) openReportInTrend(tr.dataset.reportKey);
    });

    // 报告导入
    [['#dropzoneY11', '#fileInputY11', 'Y11'], ['#dropzoneY15', '#fileInputY15', 'Y15']].forEach(zone => {
      const dz = $(zone[0]), fi = $(zone[1]), customer = zone[2];
      dz.addEventListener('click', () => fi.click());
      dz.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
      ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); dz.classList.add('drag'); }));
      ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); dz.classList.remove('drag'); }));
      dz.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files, customer); });
      fi.addEventListener('change', () => { if (fi.files.length) addFiles(fi.files, customer); fi.value = ''; });
    });

    $('#btnClearQueue').addEventListener('click', () => { state.queue = []; renderImport(); });
    $('#btnCommitImport').addEventListener('click', commitImport);
    $('#importQueue').addEventListener('input', e => {
      const inp = e.target.closest('.q-cust-input'); if (!inp) return;
      const it = state.queue.find(x => x.key === inp.dataset.key); if (it) it.customer = inp.value.trim();
    });
    $('#importQueue').addEventListener('change', e => {
      const key = e.target.dataset ? e.target.dataset.key : '';
      const it = state.queue.find(x => x.key === key); if (!it) return;
      if (e.target.classList.contains('q-cust-input')) { it.customer = e.target.value.trim(); refreshDup(it); renderImport(); }
      else if (e.target.classList.contains('q-include')) { it.include = e.target.checked; renderImport(); }
    });
    $('#importQueue').addEventListener('click', e => {
      const b = e.target.closest('[data-remove]'); if (!b) return;
      state.queue = state.queue.filter(x => x.key !== b.dataset.remove);
      renderImport();
    });
    $('#btnManualImport').addEventListener('click', () => openRecordModal(null));

    // 导入记录
    $('#ilSearch').addEventListener('input', e => { state.importLogFilters.q = e.target.value; state.importLogPage = 1; renderImportLogs(false); });
    $('#ilOperator').addEventListener('change', e => { state.importLogFilters.operator = e.target.value; state.importLogPage = 1; renderImportLogs(true); });
    $('#ilCustomer').addEventListener('change', e => { state.importLogFilters.customer = e.target.value; state.importLogPage = 1; renderImportLogs(true); });
    $('#ilStatus').addEventListener('change', e => { state.importLogFilters.status = e.target.value; state.importLogPage = 1; renderImportLogs(true); });
    $('#ilFrom').addEventListener('change', e => { state.importLogFilters.from = e.target.value; state.importLogPage = 1; renderImportLogs(true); });
    $('#ilTo').addEventListener('change', e => { state.importLogFilters.to = e.target.value; state.importLogPage = 1; renderImportLogs(true); });
    $('#btnIlReset').addEventListener('click', () => {
      state.importLogFilters = { q: '', operator: '', customer: '', status: '', from: '', to: '' };
      state.importLogPage = 1;
      renderImportLogs(true);
    });
    $('#ilTable').addEventListener('click', e => {
      const act = e.target.closest('[data-log-act]');
      if (act) {
        e.stopPropagation();
        if (act.dataset.logAct === 'view') openImportLog(act.dataset.id);
        else if (act.dataset.logAct === 'del') deleteImportLog(act.dataset.id, false);
        return;
      }
      const tr = e.target.closest('tr[data-log]');
      if (tr) openImportLog(tr.dataset.log);
    });
    $('#ilPager').addEventListener('click', e => {
      const b = e.target.closest('[data-page]');
      if (!b || b.disabled) return;
      state.importLogPage = Number(b.dataset.page) || 1;
      renderImportLogs(true);
    });
    $('#ilPager').addEventListener('change', e => {
      if (e.target.id === 'ilPgSize') {
        state.importLogPageSize = Number(e.target.value) || 10;
        state.importLogPage = 1;
        renderImportLogs(true);
      }
    });
    $('#btnIlExport').addEventListener('click', exportImportLogs);
    $('#btnIlClear').addEventListener('click', clearImportLogs);
    $('#importLogClose').addEventListener('click', closeImportLog);
    $('#importLogDone').addEventListener('click', closeImportLog);
    $('#importLogDelete').addEventListener('click', () => { if (state.importLogDetailId) deleteImportLog(state.importLogDetailId, true); });
    $('#importLogModal').addEventListener('click', e => { if (e.target === $('#importLogModal')) closeImportLog(); });

    // 录入/编辑弹窗
    $('#recordForm').addEventListener('submit', submitRecord);
    $('#modalCancel').addEventListener('click', closeRecordModal);
    $('#modalClose').addEventListener('click', closeRecordModal);
    ['#rfMax', '#rfMin', '#rfAve', '#rfCustomer', '#rfModel', '#rfBase', '#rfAperture'].forEach(sel => $(sel).addEventListener('input', updateVerdictPreview));
    $('#recordModal').addEventListener('click', e => { if (e.target === $('#recordModal')) closeRecordModal(); });

    // 详情弹窗
    $('#detailClose').addEventListener('click', closeDetail);
    $('#detailModal').addEventListener('click', e => { if (e.target === $('#detailModal')) closeDetail(); });
    $('#detailEdit').addEventListener('click', () => { const r = D.all().find(x => x.id === state.detailId); closeDetail(); if (r) openRecordModal(r); });
    $('#detailDelete').addEventListener('click', () => { if (state.detailId) deleteRecord(state.detailId, true); });
    $('#detailTrend').addEventListener('click', () => {
      const r = D.all().find(x => x.id === state.detailId);
      if (!r) return;
      state.trend.customer = r.customer; state.trend.model = r.model; state.trend.purpose = '';
      closeDetail(); go('trend');
    });

    // 设置
    $('#settingsTabs').addEventListener('click', e => {
      const b = e.target.closest('.stab'); if (!b) return;
      showSettingsTab(b.dataset.stab);
    });
    $('#btnSaveRules').addEventListener('click', saveRules);
    $('#btnAddCustRule').addEventListener('click', addCustRule);
    $('#ruleCards').addEventListener('click', async e => {
      const b = e.target.closest('[data-del-rule]'); if (!b) return;
      if (!isAdmin()) return;
      const name = b.dataset.delRule;
      const yes = await askConfirm({
        title: '删除限值规则',
        message: '删除客户向「' + name + '」的限值规则？保存后该客户向按默认上限判定。',
        okText: '删除'
      });
      if (!yes) return;
      const draft = collectRules();
      delete draft.customers[name];
      state.rulesDraft = draft;
      renderRules();
    });
    // 人员管理
    $('#btnAddMember').addEventListener('click', addMember);
    ['#newMemberId', '#newMemberPwd'].forEach(sel => $(sel).addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); addMember(); }
    }));
    $('#memberList').addEventListener('click', e => {
      const b = e.target.closest('[data-m-act]'); if (!b) return;
      if (!isAdmin()) return;
      if (b.dataset.mAct === 'edit') openPwdModal(b.dataset.emp);
      else if (b.dataset.mAct === 'toggle') toggleMember(b.dataset.emp, b.dataset.active === '1', b);
    });
    $('#pwdForm').addEventListener('submit', submitPwd);
    $('#pwdCancel').addEventListener('click', closePwdModal);
    $('#pwdClose').addEventListener('click', closePwdModal);
    $('#pwdModal').addEventListener('click', e => { if (e.target === $('#pwdModal')) closePwdModal(); });
    // 测试数据
    $('#btnAddTestOk').addEventListener('click', e => addTests(['ok'], e.currentTarget));
    $('#btnAddTestWarn').addEventListener('click', e => addTests(['warn'], e.currentTarget));
    $('#btnAddTestBad').addEventListener('click', e => addTests(['bad'], e.currentTarget));
    $('#btnAddTestMix').addEventListener('click', e => addTests(['ok', 'warn', 'bad', 'ok', 'warn'], e.currentTarget));
    $('#btnDelTestLatest').addEventListener('click', e => deleteLatestTest(e.currentTarget));
    $('#btnClearTest').addEventListener('click', e => clearTests(e.currentTarget));
    // 数据维护
    $('#btnBackup').addEventListener('click', backupJson);
    $('#btnRestore').addEventListener('click', () => $('#restoreInput').click());
    $('#restoreInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; restoreFile(f); });
    $('#btnClearExample').addEventListener('click', async () => {
      if (!isAdmin()) { toast('仅管理员可执行此操作', 'warn', 'alert-triangle'); return; }
      const n = D.all().filter(r => r.example).length;
      if (!n) { toast('当前没有示例数据', 'ok'); return; }
      const yes = await askConfirm({
        title: '清除示例数据',
        message: '确定清除 ' + n + ' 条示例数据？其他记录会保留。',
        okText: '清除'
      });
      if (!yes) return;
      withBusy($('#btnClearExample'), async () => {
        const c = await D.clearExample();
        state.trend = emptyTrend();
        refreshDatalists(); renderChrome(); renderSettings();
        toast('已清除 ' + c + ' 条示例数据', 'ok');
      }).then(updateMaintButtons);
    });
    $('#btnWipe').addEventListener('click', async () => {
      if (!isAdmin()) { toast('仅管理员可执行此操作', 'warn', 'alert-triangle'); return; }
      const n = D.all().length;
      if (!n) { toast('当前没有记录', 'ok'); return; }
      const yes = await askConfirm({
        title: '清空全部记录',
        message: '确定清空共享数据中的全部 ' + n + ' 条后焦记录？全体成员都会看到此操作的结果，且不可撤销。',
        okText: '清空'
      });
      if (!yes) return;
      withBusy($('#btnWipe'), async () => {
        const c = await D.wipe();
        state.trend = emptyTrend();
        refreshDatalists(); renderChrome(); renderView(state.view);
        toast('已清空 ' + c + ' 条记录', 'ok');
      }).then(updateMaintButtons);
    });

    // 登录 / 退出
    $('#loginForm').addEventListener('submit', handleLogin);
    $('#btnGuest').addEventListener('click', handleGuest);
    $('#btnLogout').addEventListener('click', () => { handleLogout(''); });

    // 二次确认弹窗
    $('#confirmOk').addEventListener('click', () => resolveConfirm(true));
    $('#confirmCancel').addEventListener('click', () => resolveConfirm(false));
    $('#confirmModal').addEventListener('click', e => { if (e.target === $('#confirmModal')) resolveConfirm(false); });

    // Esc 关闭
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (state.trend.monthOpen) { setMonthOpen(false); return; }
      if (!$('#confirmModal').hidden) { resolveConfirm(false); return; }
      if (!$('#pwdModal').hidden) closePwdModal();
      else if (!$('#recordModal').hidden) closeRecordModal();
      else if (!$('#detailModal').hidden) closeDetail();
      else if (!$('#importLogModal').hidden) closeImportLog();
      else closeSidebar();
    });
  }
  function resetFilters(rerender) {
    state.filters = { q: '', customer: '', model: '', purpose: '', verdict: '', from: '', to: '' };
    state.page = 1;
    if (rerender) renderRecords(true);
  }

  /* ============ 实时同步（Realtime 信号 + 切回页面兜底） ============ */
  let rtTimer = 0;
  let rtBusy = false;
  let rtAgain = false;
  let rtDeferred = false;
  let rtHadConnect = false;
  let rtLastEnd = 0;
  let rtScopes = { records: false, settings: false, members: false, imports: false };
  const modalVisible = () => $$('.modal:not([hidden])').length > 0;

  function scheduleSync(delay, scope) {
    if (!currentUser) return;
    if (scope && Object.prototype.hasOwnProperty.call(rtScopes, scope)) rtScopes[scope] = true;
    if (rtTimer) return;
    rtTimer = setTimeout(() => { rtTimer = 0; runSync(); }, delay == null ? 180 : delay);
  }
  function onRemoteSignal(scope) {
    if (!currentUser) return;
    // 自己的写入已用 RPC 返回结果更新本地，忽略本次回流信号，避免重复拉取与闪烁
    if (window.BFCloud.isWriting() || Date.now() - window.BFCloud.lastWriteAt() < 1200) return;
    if (document.hidden) {
      rtScopes[scope || 'records'] = true;
      rtDeferred = true;
      return;
    }
    scheduleSync(180, scope || 'records');
  }
  async function runSync() {
    if (!currentUser) return;
    const wait = 800 - (Date.now() - rtLastEnd);
    if (wait > 0) { scheduleSync(wait); return; }
    if (modalVisible()) { rtDeferred = true; return; }
    if (rtBusy) { rtAgain = true; return; }
    rtBusy = true;
    rtDeferred = false;
    const scopes = rtScopes;
    rtScopes = { records: false, settings: false, members: false, imports: false };
    const prevRules = JSON.stringify(D.getRules());
    // 规则页可能正有未保存的输入（只在 DOM 中），先取当前草稿判断是否被改过
    let prevDraft = null;
    if (state.view === 'settings' && state.settingsTab === 'rules' && $('#setDefaultMax') && $('#ruleCards')) {
      try { prevDraft = JSON.stringify(collectRules()); } catch (e) { prevDraft = null; }
    }
    try {
      await D.load();
      if (!currentUser) return;
      applyRemoteRefresh(scopes, prevRules, prevDraft);
    } catch (err) {
      rtScopes.records = true; // 拉取失败不提示，等下一次信号或切回页面时重试
    } finally {
      rtBusy = false;
      rtLastEnd = Date.now();
      if (rtAgain) { rtAgain = false; scheduleSync(80); }
    }
  }
  function applyRemoteRefresh(scopes, prevRules, prevDraft) {
    refreshDatalists();
    renderChrome();
    const rulesChanged = JSON.stringify(D.getRules()) !== prevRules;
    if (scopes.members && isAdmin() && state.view === 'settings' && state.settingsTab === 'members') {
      loadMembers(true);
    }
    if (state.view === 'settings') {
      updateMaintButtons();
      updateTestDataPanel();
      const draftClean = prevDraft === null || prevDraft === prevRules;
      if (rulesChanged && state.settingsTab === 'rules' && draftClean) {
        state.rulesDraft = D.getRules();
        renderRules();
      }
      return;
    }
    if (state.view === 'dashboard') renderDashboard(true);
    else if (state.view === 'trend') renderTrendView(true);
    else if (state.view === 'reports') renderReports(true);
    else if (state.view === 'records') renderRecords(true);
    else if (state.view === 'import' && state.queue.length) {
      state.queue.forEach(refreshDup);
      renderImport();
    }
    else if (state.view === 'imports') renderImportLogs(true);
  }
  function flushDeferredSync() {
    if (!rtDeferred || rtBusy || !currentUser || modalVisible()) return;
    rtDeferred = false;
    scheduleSync(0);
  }
  function startRealtime() {
    if (!window.BFRealtime) return;
    window.BFRealtime.connect({
      onSignal: onRemoteSignal,
      onStatus: s => {
        if (s !== 'connected') return;
        if (rtHadConnect && currentUser) scheduleSync(120); // 断线重连后补拉一次
        rtHadConnect = true;
      }
    });
  }
  function stopRealtime() {
    rtHadConnect = false;
    if (rtTimer) { clearTimeout(rtTimer); rtTimer = 0; }
    rtAgain = false; rtDeferred = false; rtBusy = false;
    rtScopes = { records: false, settings: false, members: false, imports: false };
    if (window.BFRealtime) window.BFRealtime.disconnect();
  }

  /* ============ 登录与启动 ============ */
  function showLogin(message) {
    stopRealtime();
    if (M) M.loading(false);
    $('#authLoading').hidden = true;
    $('#app').hidden = true;
    $('#mainApp').hidden = true;
    $('#authScreen').hidden = false;
    $('#loginError').textContent = message || '';
    if (M) { M.enterAuth(); if (message) M.shake($('#loginError')); }
    const el = $('#loginAccount'); if (el) el.focus();
  }
  function applyRoleUi() {
    const guest = isGuest();
    $$('.nav-item').forEach(b => {
      b.hidden = guest && !GUEST_VIEWS.includes(b.dataset.view);
    });
    if ($('#navSep')) $('#navSep').hidden = guest;
    if ($('#btnQuickImport')) $('#btnQuickImport').hidden = guest;
    if ($('#btnExport')) $('#btnExport').hidden = guest;
    if ($('#btnViewAll')) $('#btnViewAll').hidden = guest;
    if ($('#settingsTabs')) $('#settingsTabs').hidden = !isAdmin();
  }
  function userLabel(user) {
    if (!user) return '';
    if (user.role === 'guest') return '访客';
    return String(user.employeeId || '已登录');
  }
  async function enterApp(user) {
    await D.load();
    currentUser = user || null;
    const label = userLabel(user);
    $('#userEmail').textContent = label;
    $('#userEmail').title = isGuest() ? '访客模式（只读）' : '当前登录工号：' + label;
    const roleEl = $('#userRole');
    if (roleEl) {
      roleEl.hidden = !currentUser || currentUser.role === 'member';
      roleEl.textContent = isGuest() ? '只读' : '管理员';
      roleEl.classList.toggle('admin', isAdmin());
    }
    state.queue = []; state.rulesDraft = null; state.editingId = null; state.detailId = null;
    state.importLogFilters = { q: '', operator: '', customer: '', status: '', from: '', to: '' };
    state.importLogPage = 1; state.importLogDetailId = null;
    state.members = null; state.memberSeq++; state.pwdTarget = '';
    state.reportFilters = emptyReportFilters();
    state.settingsTab = isAdmin() ? 'rules' : 'maint';
    applyRoleUi();
    $('#authScreen').hidden = true;
    $('#authLoading').hidden = true;
    $('#mainApp').hidden = false;
    $('#app').hidden = false;
    renderChrome();
    if (M) { M.loading(false); M.enterApp(); }
    activateView(viewFromHash(), false);
    startRealtime();
  }
  async function handleLogin(e) {
    e.preventDefault();
    const account = $('#loginAccount').value.trim();
    const password = $('#loginPassword').value;
    const errEl = $('#loginError'), btn = $('#loginSubmit');
    if (!account || !password) { errEl.textContent = '请输入工号和密码'; if (M) M.shake(errEl); return; }
    errEl.textContent = '';
    btn.disabled = true; btn.textContent = '登录中…';
    try {
      const user = await BFCloud.signIn(account, password);
      $('#loginPassword').value = '';
      await enterApp(user);
    } catch (err) {
      errEl.textContent = (err && err.message) || '登录失败，请稍后重试';
      if (M) M.shake(errEl);
      try { await BFCloud.signOut(); } catch (e2) { /* 忽略 */ }
    } finally {
      btn.disabled = false; btn.textContent = '登录';
    }
  }
  async function handleGuest() {
    const btn = $('#btnGuest');
    if (btn.disabled) return;
    btn.disabled = true; btn.textContent = '正在进入…';
    $('#loginError').textContent = '';
    try {
      const user = BFCloud.enterGuest();
      await enterApp(user);
    } catch (err) {
      try { await BFCloud.signOut(); } catch (e2) { /* 忽略 */ }
      currentUser = null;
      $('#loginError').textContent = (err && err.message) || '访客模式进入失败，请稍后重试';
      if (M) M.shake($('#loginError'));
    } finally {
      if (btn.isConnected) { btn.disabled = false; btn.textContent = '访客查看'; }
    }
  }
  async function handleLogout(message) {
    stopRealtime();
    try { await BFCloud.signOut(); } catch (err) { /* 本地会话仍清除 */ }
    currentUser = null;
    D.clearSession();
    state.queue = []; state.rulesDraft = null; state.detailId = null; state.editingId = null;
    state.importLogFilters = { q: '', operator: '', customer: '', status: '', from: '', to: '' };
    state.importLogPage = 1; state.importLogDetailId = null;
    state.members = null; state.memberSeq++;
    state.trend = emptyTrend();
    state.reportFilters = emptyReportFilters();
    resetFilters(false);
    closeModal($('#recordModal')); closeModal($('#detailModal')); closeModal($('#pwdModal')); closeModal($('#importLogModal'));
    $('#recordForm').reset();
    $('#pwdNew').value = ''; $('#pwdEmpId').value = ''; $('#pwdError').textContent = ''; $('#pwdTitle').textContent = '编辑成员';
    $('#importQueue').innerHTML = '';
    if ($('#ilTable')) $('#ilTable').innerHTML = '';
    if ($('#ilPager')) $('#ilPager').innerHTML = '';
    if ($('#ilCount')) $('#ilCount').textContent = '0 条';
    $('#navCount').textContent = '0';
    $('#userEmail').textContent = '';
    if ($('#userRole')) { $('#userRole').hidden = true; $('#userRole').textContent = ''; }
    $('#loginAccount').value = ''; $('#loginPassword').value = '';
    $('#btnGuest').disabled = false; $('#btnGuest').textContent = '访客查看';
    applyRoleUi();
    showLogin(typeof message === 'string' ? message : '');
  }
  async function boot() {
    window.hydrateIcons(document);
    bind();
    if (M) { M.init(); M.loading(true); }
    try {
      BFCloud.init();
      const user = await BFCloud.restore();
      if (user) await enterApp(user); else showLogin('');
    } catch (err) {
      showLogin((err && err.message) || '初始化失败，请刷新页面重试');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
