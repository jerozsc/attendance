/* 后焦规则与云端共享数据层：记录只保存在当前页面内存，云端确认成功后更新。 */
(function (root) {
  'use strict';
  const DEFAULT_RULES = {
    defaultMax: 15, defaultAve: 8,
    customers: {
      // Y11：目标上限单级判定（超限即 NG）
      Y11: { f10Max: 6, f10Ave: 4, gtMax: 8, gtAve: 5, costMax: 15, costAve: 8 },
      // Y15：目标值 / 预警值两级判定（超目标预警，超预警 NG）
      Y15: { f10Max: 6, f10Ave: 4, gtMax: 7, gtAve: 5, costMax: 11, costAve: 8,
        f10WarnMax: 8, f10WarnAve: 6, gtWarnMax: 10, gtWarnAve: 7, costWarnMax: 13, costWarnAve: 9 }
    }
  };
  const BASE_KEYS = ['f10Max', 'f10Ave', 'gtMax', 'gtAve', 'costMax', 'costAve'];
  const WARN_KEYS = ['f10WarnMax', 'f10WarnAve', 'gtWarnMax', 'gtWarnAve', 'costWarnMax', 'costWarnAve'];
  const FIELDS = ['maxOfMax', 'maxOfMin', 'maxOfAve'];
  let records = [], rules = null, settingsVersion = 0, importLogs = [];
  const clone = v => JSON.parse(JSON.stringify(v));
  function posNum(v, fallback) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : fallback; }
  const hasWarnFields = c => !!c && WARN_KEYS.some(k => c[k] != null && c[k] !== '');
  const BASE_FALLBACK = { f10Max: 15, f10Ave: 8, gtMax: 15, gtAve: 8, costMax: 15, costAve: 8 };
  function cloneRules(r) {
    const src = r && typeof r === 'object' ? r : DEFAULT_RULES;
    const out = { defaultMax: posNum(src.defaultMax, 15), defaultAve: posNum(src.defaultAve, 8), customers: {} };
    const cs = src.customers && typeof src.customers === 'object' ? src.customers : DEFAULT_RULES.customers;
    Object.keys(cs).forEach(name => {
      const key = String(name || '').trim().toUpperCase();
      if (!key || ['__PROTO__', 'CONSTRUCTOR', 'PROTOTYPE'].includes(key)) return;
      const raw = cs[name] && typeof cs[name] === 'object' ? cs[name] : {};
      const defaults = DEFAULT_RULES.customers[key] || {};
      const row = {};
      BASE_KEYS.forEach(k => { row[k] = posNum(raw[k], defaults[k] != null ? defaults[k] : BASE_FALLBACK[k]); });
      if (hasWarnFields(raw) || key === 'Y15') {
        WARN_KEYS.forEach(k => { row[k] = posNum(raw[k], defaults[k]); });
      }
      out.customers[key] = row;
    });
    return out;
  }
  rules = cloneRules(DEFAULT_RULES);
  function uid() { return root.crypto.randomUUID(); }
  function num(v) { if (v === '' || v == null) return NaN; const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; }
  function round2(v) { return Number.isFinite(v) ? Math.round(v * 100) / 100 : v; }
  function baseModelOf(model) { return String(model || '').split(/[+＋]/)[0].trim(); }
  function parseAperture(v) { const m = String(v == null ? '' : v).trim().match(/^(?:F\s*\/?\s*)?(\d+(?:\.\d+)?)$/i); return m && Number(m[1]) > 0 ? Number(m[1]) : NaN; }
  function modelDigits(model, baseModel) { const m = String(baseModel || baseModelOf(model)).match(/\d{3,}/); return m ? m[0] : ''; }
  function isCostSeries(model, baseModel) { return /^12\d{3}$/.test(modelDigits(model, baseModel)); }

  /* 规则：F < 1.2 为 F1.0 档，F ≥ 1.2 为非 F1.0 档；12 开头五位机种走 12 系列，不看光圈。 */
  function resolveLimits(rec) {
    const r = rec || {}, customer = String(r.customer || '').trim().toUpperCase();
    const cr = rules.customers[customer];
    const cost = isCostSeries(r.model, r.baseModel), ap = parseAperture(r.aperture);
    const make = (key, name, detail, max, ave, wmax, wave, warn) => ({
      ruleKey: key, ruleName: name, ruleDetail: detail,
      limitMax: max == null ? null : max, limitMin: max == null ? null : -max, limitAve: ave == null ? null : ave,
      warnMax: wmax == null ? null : wmax, warnMin: wmax == null ? null : -wmax, warnAve: wave == null ? null : wave,
      warn: warn || '', ready: max != null && ave != null
    });
    if (!customer) return make('pending', '待指定客户向', '', null, null, null, null, '请指定客户向');
    if (cr && !cost && !Number.isFinite(ap)) return make('pending', '待补充光圈', '光圈缺失或格式无法识别', null, null, null, null, '请填写有效镜头光圈');
    if (cr) {
      const key = cost ? 'cost' : ap < 1.2 ? 'f10' : 'gt';
      const name = customer + ' · ' + (cost ? '12 系列' : ap < 1.2 ? 'F1.0 档' : '非 F1.0 档');
      const detail = cost ? '12 开头五位机种' : ap < 1.2 ? 'F < 1.2' : 'F ≥ 1.2';
      const wmax = cr[key + 'WarnMax'], wave = cr[key + 'WarnAve'];
      return make(customer + ':' + key, name, detail, cr[key + 'Max'], cr[key + 'Ave'],
        wmax == null ? null : wmax, wave == null ? null : wave);
    }
    return make(cost ? 'cost' : 'default', '默认规则', cost ? '12 开头五位机种' : '', rules.defaultMax, rules.defaultAve);
  }

  /* 单项状态：合格 / 预警（超目标未超预警）/ 不合格（超预警或无预警档时超目标）。 */
  function metricState(rec, key) {
    const v = num(rec[key]), max = num(rec.limitMax), ave = num(rec.limitAve);
    if (!Number.isFinite(v) || !Number.isFinite(max) || !Number.isFinite(ave)) return 'pending';
    const target = key === 'maxOfAve' ? ave : max;
    const warning = num(key === 'maxOfAve' ? rec.warnAve : rec.warnMax);
    const value = Math.abs(v);
    if (value <= target) return 'ok';
    return Number.isFinite(warning) && warning > target && value <= warning ? 'warn' : 'bad';
  }
  function computeVerdict(rec) {
    const states = FIELDS.map(k => metricState(rec, k));
    if (states.includes('pending')) return '待判定';
    if (states.includes('bad')) return '不合格';
    return states.includes('warn') ? '预警' : '合格';
  }
  const metricBad = (r, k) => metricState(r, k) === 'bad';
  const metricWarn = (r, k) => metricState(r, k) === 'warn';
  const validVerdict = r => (r ? computeVerdict(r) : '待判定');

  function normalize(r) {
    const copy = Object.assign({}, r);
    copy.id = copy.id || uid();
    ['customer', 'model', 'testDate', 'purpose', 'aperture', 'gradient', 'evalType'].forEach(k => { copy[k] = String(copy[k] || '').trim(); });
    copy.customer = copy.customer.toUpperCase();
    copy.baseModel = String(copy.baseModel || baseModelOf(copy.model)).trim();
    FIELDS.forEach(k => { copy[k] = num(copy[k]); });
    const lim = resolveLimits(copy);
    Object.assign(copy, lim, { ruleWarn: lim.warn, verdictSource: '按规则自动判定' });
    copy.verdict = computeVerdict(copy);
    copy.example = !!copy.example;
    copy.testData = copy.testData === true;
    copy.source = copy.source || (copy.fileName ? 'excel' : 'manual');
    return copy;
  }

  /* 报告分类：Y11 按测试目的完全匹配；Y15 按梯度（兼容旧数据的周后焦/月度定期映射）。 */
  const Y11_WEEKLY = '周后焦定期监控';
  const Y11_MONTHLY = '月度定期';
  const Y15_SUBS = ['周次管控', '月次管控', '加严管控'];
  function y15Gradient(rec) {
    const raw = String((rec && rec.gradient) || '').trim();
    if (Y15_SUBS.includes(raw)) return raw;
    const p = String((rec && rec.purpose) || '').trim();
    if (Y15_SUBS.includes(p)) return p;
    if (p === Y11_WEEKLY) return '周次管控';
    if (p === Y11_MONTHLY) return '月次管控';
    return '';
  }
  function reportCategory(rec) {
    const r = rec || {};
    const c = String(r.customer || '').trim().toUpperCase();
    const exp = { type: 'experiment', typeLabel: '实验单', sub: '', label: '实验单', key: c + ':experiment' };
    if (c === 'Y15') {
      const g = y15Gradient(r);
      if (g) return { type: 'regular', typeLabel: '定期', sub: g, label: '定期·' + g, key: 'Y15:' + g };
      return exp;
    }
    const p = String(r.purpose || '').trim();
    if (p === Y11_WEEKLY) return { type: 'regular', typeLabel: '定期', sub: Y11_WEEKLY, label: '定期·周后焦', key: c + ':weekly' };
    if (p === Y11_MONTHLY) return { type: 'regular', typeLabel: '定期', sub: Y11_MONTHLY, label: '定期·月度', key: c + ':monthly' };
    return exp;
  }
  function reportSubtypes(customer) {
    const c = String(customer || '').trim().toUpperCase();
    const y11 = [{ value: Y11_WEEKLY, label: '定期·周后焦' }, { value: Y11_MONTHLY, label: '定期·月度' }];
    const y15 = Y15_SUBS.map(g => ({ value: g, label: '定期·' + g }));
    if (c === 'Y11') return y11;
    if (c === 'Y15') return y15;
    if (!c) return y11.concat(y15);
    return [];
  }
  const all = () => records;
  function acceptRows(rows) {
    return (rows || []).map(row => normalize(Object.assign({}, row.payload, { id: row.id, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at })));
  }
  /* 导入记录：仅保存批次摘要与文件条目，云端最多返回最近 300 条 */
  const LOG_ITEM_STATUS = ['imported', 'duplicate', 'skipped', 'failed'];
  function cleanLogItem(it) {
    const s = v => String(v == null ? '' : v).slice(0, 300);
    const n = v => { const x = Number(v); return Number.isFinite(x) ? Math.round(x * 100) / 100 : null; };
    const raw = it && typeof it === 'object' ? it : {};
    return {
      fileName: s(raw.fileName), customer: s(raw.customer).toUpperCase(), model: s(raw.model),
      testDate: s(raw.testDate), purpose: s(raw.purpose), gradient: s(raw.gradient), evalType: s(raw.evalType), reportNo: s(raw.reportNo),
      status: LOG_ITEM_STATUS.includes(raw.status) ? raw.status : 'skipped',
      reason: s(raw.reason), verdict: s(raw.verdict),
      maxOfMax: n(raw.maxOfMax), maxOfMin: n(raw.maxOfMin), maxOfAve: n(raw.maxOfAve)
    };
  }
  function acceptLogs(rows) {
    return (rows || []).filter(row => row && row.id).map(row => {
      const p = row.payload && typeof row.payload === 'object' ? row.payload : {};
      const items = Array.isArray(p.items) ? p.items.slice(0, 500).map(cleanLogItem) : [];
      const countOf = (v, pred) => {
        const x = Number(v);
        if (Number.isFinite(x) && x >= 0) return Math.round(x);
        return items.filter(pred).length;
      };
      const operator = String(p.operator || row.operatorId || '').trim();
      const files = countOf(p.files, () => true);
      return {
        id: String(row.id),
        operatorId: String(row.operatorId || operator),
        operator,
        createdAt: String(row.createdAt || row.created_at || ''),
        files: files || items.length,
        imported: countOf(p.imported, it => it.status === 'imported'),
        skipped: countOf(p.skipped, it => it.status === 'duplicate' || it.status === 'skipped'),
        failed: countOf(p.failed, it => it.status === 'failed'),
        items
      };
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }
  async function addImportLog(entry) {
    const pl = entry && typeof entry === 'object' ? entry : {};
    const payload = {
      files: Math.max(0, Math.round(Number(pl.files) || 0)),
      imported: Math.max(0, Math.round(Number(pl.imported) || 0)),
      skipped: Math.max(0, Math.round(Number(pl.skipped) || 0)),
      failed: Math.max(0, Math.round(Number(pl.failed) || 0)),
      items: Array.isArray(pl.items) ? pl.items.slice(0, 500) : []
    };
    const row = await root.BFCloud.addImportLog(payload);
    const added = acceptLogs([row])[0];
    if (!added) throw new Error('导入记录返回格式有误');
    importLogs = [added].concat(importLogs.filter(x => x.id !== added.id))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    if (importLogs.length > 300) importLogs.length = 300;
    return added;
  }
  async function removeImportLog(id) {
    const res = await root.BFCloud.adminDeleteImportLog(id);
    importLogs = importLogs.filter(x => x.id !== id);
    return res || { id };
  }
  async function clearImportLogs() {
    const res = await root.BFCloud.adminClearImportLogs();
    importLogs = [];
    return res || { deleted: 0 };
  }
  function clearSession() { records = []; rules = cloneRules(DEFAULT_RULES); settingsVersion = 0; importLogs = []; }
  async function load() {
    const snapshot = await root.BFCloud.snapshot();
    const nextRules = cloneRules(snapshot.settings && snapshot.settings.payload && snapshot.settings.payload.rules);
    settingsVersion = snapshot.settings ? snapshot.settings.version : 0;
    rules = nextRules;
    records = acceptRows(snapshot.records);
    importLogs = acceptLogs(snapshot.importLogs);
    return records;
  }
  function payloadOf(rec) {
    const out = {};
    ['customer', 'model', 'baseModel', 'testDate', 'purpose', 'aperture', 'gradient', 'evalType', 'maxOfMax', 'maxOfMin', 'maxOfAve', 'operator', 'approver', 'reportNo', 'fileName', 'source', 'example', 'testData', 'note', 'stage', 'reportVerdict', 'reportLimits', 'requirement'].forEach(k => { if (rec[k] !== undefined) out[k] = rec[k]; });
    return out;
  }
  async function apply(ops) { return root.BFCloud.apply(ops); }
  function chunk(list, size) { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; }
  async function applyChunks(ops) {
    const rows = [];
    for (const part of chunk(ops, 400)) {
      const res = await apply(part);
      if (Array.isArray(res)) rows.push(...res);
    }
    return rows;
  }
  async function addMany(list) {
    const entries = list.map(r => normalize(Object.assign({}, r, { id: uid() })));
    let rows;
    try {
      rows = await applyChunks(entries.map(r => ({ action: 'insert', id: r.id, payload: payloadOf(r) })));
    } catch (err) { await load().catch(() => {}); throw err; }
    const added = acceptRows(rows);
    records.push(...added);
    return added;
  }
  async function add(rec) { return (await addMany([rec]))[0]; }
  async function update(id, patch) {
    const old = records.find(r => r.id === id);
    if (!old) throw new Error('记录已不存在，请刷新');
    const row = normalize(Object.assign({}, old, patch));
    let rows;
    try {
      rows = await apply([{ action: 'update', id, version: old.version, payload: payloadOf(row) }]);
    } catch (err) { await load().catch(() => {}); throw err; }
    const saved = acceptRows(rows)[0];
    records = records.map(r => r.id === id ? saved : r);
    return saved;
  }
  async function removeMany(ids) {
    const set = new Set(ids), list = records.filter(r => set.has(r.id));
    if (!list.length) return 0;
    try {
      await applyChunks(list.map(r => ({ action: 'delete', id: r.id, version: r.version })));
    } catch (err) { await load().catch(() => {}); throw err; }
    records = records.filter(r => !set.has(r.id));
    return list.length;
  }
  async function remove(id) { return removeMany([id]); }
  async function clearExample() { return removeMany(records.filter(r => r.example).map(r => r.id)); }
  async function wipe() {
    const res = await root.BFCloud.adminWipeRecords();
    records = [];
    return (res && Number(res.deleted)) || 0;
  }
  function getRules() { return clone(rules); }
  function reapplyRules() { records = records.map(normalize); return records.length; }
  async function setRules(next) {
    const validated = cloneRules(next);
    let rows;
    try {
      rows = await apply([{ action: 'settings', version: settingsVersion, payload: { rules: validated } }]);
    } catch (err) { await load().catch(() => {}); throw err; }
    rules = validated;
    settingsVersion = rows && rows[0] && Number.isFinite(Number(rows[0].version)) ? Number(rows[0].version) : settingsVersion + 1;
    return reapplyRules();
  }
  const duplicateOf = rec => records.find(r => r.customer === String(rec.customer || '').trim().toUpperCase() && r.model === rec.model && r.testDate === rec.testDate && r.purpose === rec.purpose) || null;
  async function restoreBackup(data) {
    // 恢复只追加不覆盖：跳过与云端现有记录重复或备份内部重复的条目。
    const src = (Array.isArray(data) ? data : (data && data.records) || []).filter(r => r && typeof r === 'object' && r.model && r.testDate);
    const seen = new Set();
    const list = src.filter(r => {
      if (duplicateOf(r)) return false;
      const key = [String(r.customer || '').trim().toUpperCase(), r.model, r.testDate, r.purpose].join('\u0001');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!list.length) return 0;
    await addMany(list.map(r => Object.assign({}, r, { example: false })));
    return list.length;
  }
  function uniq(arr) { return Array.from(new Set(arr.filter(Boolean))); }
  const customers = () => uniq(records.map(r => r.customer)).sort();
  const models = customer => uniq(records.filter(r => !customer || r.customer === customer).map(r => r.model)).sort();
  const purposes = (customer, model) => uniq(records.filter(r => (!customer || r.customer === customer) && (!model || r.model === model)).map(r => r.purpose)).sort();
  function counts(list) {
    const total = list.length, pass = list.filter(r => validVerdict(r) === '合格').length, bad = list.filter(r => validVerdict(r) === '不合格').length, warning = list.filter(r => validVerdict(r) === '预警').length;
    return { total, pass, bad, warning, pending: total - pass - bad - warning, passRate: total ? pass / total : 0 };
  }
  function summary(key) {
    const groups = new Map();
    records.forEach(r => { const group = key === 'customer' ? r.customer : r.purpose, id = group + '\u0001' + r.model; if (!groups.has(id)) groups.set(id, { group, model: r.model, baseModel: r.baseModel, list: [] }); groups.get(id).list.push(r); });
    return Array.from(groups.values()).map(g => {
      const list = g.list.slice().sort((a, b) => String(a.testDate).localeCompare(String(b.testDate))), latest = list[list.length - 1];
      return Object.assign({}, g, counts(list), { count: list.length, latest, latestDate: latest.testDate });
    }).sort((a, b) => a.group.localeCompare(b.group) || a.model.localeCompare(b.model));
  }
  const stats = () => Object.assign(counts(records), { models: uniq(records.map(r => r.model)).length, customers: customers().length });
  root.BFData = { DEFAULT_RULES, WARN_KEYS, Y11_WEEKLY, Y11_MONTHLY, Y15_SUBS, y15Gradient, reportCategory, reportSubtypes, all, add, addMany, update, remove, removeMany, clearExample, wipe, load, clearSession, getRules, setRules, reapplyRules, restoreBackup, getSettings: () => ({ rules: getRules() }), importLogs: () => importLogs, addImportLog, removeImportLog, clearImportLogs, resolveLimits, parseAperture, isCostSeries, modelDigits, normalize, computeVerdict, metricState, metricBad, metricWarn, validVerdict, baseModelOf, round2, num, uid, customers, models, purposes, summary, stats, duplicateOf, hasWarnFields };
})(typeof window !== 'undefined' ? window : globalThis);
