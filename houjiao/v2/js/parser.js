/* 后焦测试报告（Excel）解析器：浏览器与 Node 通用。依赖全局 XLSX（SheetJS）。
 * 解析策略：按中文/英文标签定位，不依赖固定单元格坐标，兼容行列微调。
 * shortcut: 仅覆盖「测试结果汇总」类报告（型号/时间/目的/三值/限值/判定），
 *           报告模板大改（标签改名）时需同步更新 LABELS。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BFParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LABELS = {
    model: ['镜头型号', '机种', '型号'],
    date: ['测试时间', '测试日期', '时间'],
    purpose: ['测试目的'],
    gradient: ['梯度'],
    evalType: ['评价类型'],
    operator: ['测试人员'],
    approver: ['承认', '审核'],
    aperture: ['镜头光圈', '光圈档位', '光圈'],
    requirement: ['测试要求'],
    conclusion: ['本次测试结论', '测试结论']
  };
  const DEFAULT_LIMITS = { limitMax: 15, limitMin: -15, limitAve: 8 };

  const txt = v => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return dateToISO(v);
    return String(v).replace(/\u00a0/g, ' ').trim();
  };
  const norm = s => s.toLowerCase().replace(/\s+/g, '');

  function pad(n) { return String(n).padStart(2, '0'); }
  function dateToISO(d) {
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function toISO(v) {
    if (v === null || v === undefined || v === '') return '';
    if (v instanceof Date) return dateToISO(v);
    if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel 序列日期
      const ms = Date.UTC(1899, 11, 30) + Math.round(v * 86400000);
      return new Date(ms).toISOString().slice(0, 10);
    }
    const s = txt(v);
    let m = s.match(/(\d{4})[-\/.年](\d{1,2})[-\/.月](\d{1,2})/);
    if (m) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    const d = new Date(s);
    return isNaN(d.getTime()) ? '' : dateToISO(d);
  }
  function toNum(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    const m = txt(v).replace(/,/g, '').match(/^-?\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : NaN;
  }

  function findLabel(grid, labels) {
    const want = labels.map(norm);
    // 先精确匹配，再包含匹配，避免「测试目的」误命中「测试人员」之类
    for (const exact of [true, false]) {
      for (let r = 0; r < grid.length; r++) {
        const row = grid[r] || [];
        for (let c = 0; c < row.length; c++) {
          const t = norm(txt(row[c]));
          if (!t) continue;
          if (want.some(w => exact ? t === w : (t.includes(w) && t.length <= w.length + 4))) {
            return { r, c };
          }
        }
      }
    }
    return null;
  }
  // 同标签右侧首个满足条件的值（跳过合并单元格留下的空位），必要时下探一行
  function rightValue(grid, pos, pred) {
    if (!pos) return null;
    for (let dr = 0; dr <= 2; dr++) {
      const row = grid[pos.r + dr] || [];
      const start = dr === 0 ? pos.c + 1 : 0;
      for (let c = start; c < row.length; c++) {
        const v = row[c];
        if (v === null || v === undefined || txt(v) === '') continue;
        if (!pred || pred(v)) return { r: pos.r + dr, c, v };
      }
    }
    return null;
  }
  function rightNumeric(grid, pos) {
    return rightValue(grid, pos, v => !isNaN(toNum(v)));
  }
  function rightText(grid, pos) {
    return rightValue(grid, pos, v => txt(v) !== '');
  }

  // Y15 定期报告：测试评价表（极值(Max) / 极值(Min) / 均值(Avg|X|_Max)）标签下方或右侧取值
  function belowOrRightNumber(grid, pos, rowLimit) {
    if (!pos) return null;
    for (let r = pos.r + 1; r <= Math.min(rowLimit, pos.r + 3, grid.length - 1); r++) {
      const v = (grid[r] || [])[pos.c];
      if (v !== null && v !== undefined && txt(v) !== '' && isFinite(toNum(v))) return toNum(v);
    }
    const row = grid[pos.r] || [];
    for (let c = pos.c + 1; c < row.length; c++) {
      if (row[c] !== null && row[c] !== undefined && txt(row[c]) !== '' && isFinite(toNum(row[c]))) return toNum(row[c]);
    }
    return null;
  }
  function parseY15Evaluation(grid, evaPos) {
    const start = evaPos ? evaPos.r : 0;
    const end = Math.min(grid.length - 1, start + 9);
    const specs = [
      ['maxOfMax', t => /极值.{0,2}max/.test(t)],
      ['maxOfMin', t => /极值.{0,2}min/.test(t)],
      ['maxOfAve', t => /均值/.test(t) && /(avg|\|x\|)/.test(t)]
    ];
    const out = {};
    specs.forEach(([key, pred]) => {
      for (let r = start; r <= end && !(key in out); r++) {
        const row = grid[r] || [];
        for (let c = 0; c < row.length; c++) {
          const t = norm(txt(row[c]));
          if (!t || !pred(t)) continue;
          const n = belowOrRightNumber(grid, { r, c }, end);
          if (n !== null && isFinite(n)) { out[key] = Math.round(n * 100) / 100; break; }
        }
      }
    });
    let vtext = '';
    for (let r = start; r <= end; r++) {
      const row = grid[r] || [];
      for (let c = 0; c < row.length; c++) {
        const t = txt(row[c]);
        if (t && /(评价本次测试结果|评价结果|测试结果为)/.test(t)) vtext += t + ' ';
      }
    }
    for (let r = start; r <= end && !vtext; r++) {
      const row = grid[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (norm(txt(row[c])) === '结果') {
          for (let cc = c + 1; cc < row.length; cc++) { if (txt(row[cc])) { vtext = txt(row[cc]); break; } }
        }
      }
    }
    const vm = vtext.match(/(不合格|预警|合格)/);
    if (vm) out.verdict = vm[1];
    return out;
  }

  function findConclusionLabel(grid) {
    const want = ['maxofmax', 'maxofmin', 'maxofave', 'maxofaverage'];
    const out = {};
    for (let r = 0; r < grid.length; r++) {
      const row = grid[r] || [];
      for (let c = 0; c < row.length; c++) {
        const k = norm(txt(row[c]));
        if (want.includes(k)) {
          const key = k === 'maxofmax' ? 'maxOfMax' : k === 'maxofmin' ? 'maxOfMin' : 'maxOfAve';
          if (!(key in out)) out[key] = { r, c };
        }
      }
    }
    return out;
  }

  function parseLimits(text) {
    const lim = Object.assign({}, DEFAULT_LIMITS);
    const s = txt(text);
    let m = s.match(/(?:最大|最大值|max)[^\d-]{0,6}(-?\d+(?:\.\d+)?)\s*(?:μm|um|µ)/i) || s.match(/不超过\s*(-?\d+(?:\.\d+)?)/);
    if (m) { lim.limitMax = parseFloat(m[1]); lim.limitMin = -Math.abs(lim.limitMax); }
    m = s.match(/(?:最小值|min)[^\d-]{0,6}(-?\d+(?:\.\d+)?)\s*(?:μm|um|µ)/i);
    if (m) lim.limitMin = parseFloat(m[1]);
    m = s.match(/(?:均值|平均|ave)[^\d-]{0,6}(-?\d+(?:\.\d+)?)\s*(?:μm|um|µ)/i) || s.match(/均值(?:不超过|≤|<=)\s*(\d+(?:\.\d+)?)/);
    if (m) lim.limitAve = parseFloat(m[1]);
    return lim;
  }

  function judge(vals, lim) {
    if (!isFinite(vals.maxOfMax) || !isFinite(vals.maxOfMin) || !isFinite(vals.maxOfAve)) return '';
    return (vals.maxOfMax < lim.limitMax && vals.maxOfMin > lim.limitMin && vals.maxOfAve < lim.limitAve) ? '合格' : '不合格';
  }

  function parseSheet(aoa) {
    const grid = (aoa || []).map(r => (r || []).slice());
    const errors = [];
    const d = { reportLimits: null, reportVerdict: '' };

    // 头部信息
    const modelHit = rightText(grid, findLabel(grid, LABELS.model));
    const dateHit = rightValue(grid, findLabel(grid, LABELS.date), v => !!toISO(v));
    const purposeHit = rightText(grid, findLabel(grid, LABELS.purpose));
    const opHit = rightText(grid, findLabel(grid, LABELS.operator));
    const apprHit = rightText(grid, findLabel(grid, LABELS.approver));
    const apHit = rightText(grid, findLabel(grid, LABELS.aperture));
    const reqHit = rightText(grid, findLabel(grid, LABELS.requirement));
    const gradPos = findLabel(grid, LABELS.gradient);
    const gradHit = rightText(grid, gradPos);
    const evalPos = findLabel(grid, LABELS.evalType);
    const evalHit = rightText(grid, evalPos);
    const evaPos = findLabel(grid, ['测试评价']);
    const gradient = gradHit ? txt(gradHit.v) : '';
    const isY15Regular = !!evaPos && /周次管控|月次管控|加严管控/.test(gradient);

    if (modelHit) d.model = txt(modelHit.v).replace(/＋/g, '+').replace(/\s+/g, ' ');
    if (dateHit) d.testDate = toISO(dateHit.v);
    if (purposeHit) d.purpose = txt(purposeHit.v);
    if (opHit) d.operator = txt(opHit.v);
    if (apprHit) d.approver = txt(apprHit.v);
    if (apHit) d.aperture = txt(apHit.v);
    if (reqHit) d.requirement = txt(reqHit.v);
    if (gradient) d.gradient = gradient;
    if (evalHit) d.evalType = txt(evalHit.v);

    // 结论三值 + 对比阶段
    const cpos = findConclusionLabel(grid);
    const nums = {};
    const stages = {};
    if (isY15Regular) {
      // Y15 定期报告没有测试目的：测试目的记为该报告的梯度（周次管控 / 月次管控 / 加严管控）
      d.purpose = gradient;
      const ev = parseY15Evaluation(grid, evaPos);
      ['maxOfMax', 'maxOfMin', 'maxOfAve'].forEach(k => { if (isFinite(ev[k])) nums[k] = ev[k]; });
      Object.assign(d, nums);
      // 报告原文结论：仅作对照保存，不直接作为判定结果
      d.reportVerdict = ev.verdict || '';
    } else {
      for (const key of ['maxOfMax', 'maxOfMin', 'maxOfAve']) {
        const hit = rightNumeric(grid, cpos[key]);
        if (hit) {
          nums[key] = Math.round(toNum(hit.v) * 100) / 100;
          const st = txt((grid[hit.r] || [])[hit.c + 1]);
          const sm = st.match(/[①②③④⑤⑥]\s*[-—~]\s*[①②③④⑤⑥]/);
          if (sm) stages[key] = sm[0].replace(/\s+/g, '');
        }
      }
      Object.assign(d, nums);
      if (stages.maxOfMax || stages.maxOfMin || stages.maxOfAve) d.compareStage = stages;

      // 报告原文结论：仅作对照保存，不直接作为判定结果
      let verdict = '';
      const anchor = cpos.maxOfMax || cpos.maxOfMin || cpos.maxOfAve;
      if (anchor) {
        for (let r = Math.max(0, anchor.r - 2); r <= anchor.r + 4 && !verdict; r++) {
          for (const v of (grid[r] || [])) {
            const t = txt(v);
            if (t === '合格' || t === '不合格') { verdict = t; break; }
          }
        }
      }
      d.reportVerdict = verdict;
    }

    // 报告原文的测试要求限值：仅作对照保存，实际限值按客户向 + 光圈 + 机种规则在数据层套用
    d.reportLimits = reqHit ? parseLimits(reqHit.v) : null;

    // 必填校验
    if (!d.model) errors.push('未找到「镜头型号」');
    if (!d.testDate) errors.push('未找到「测试时间」');
    if (!d.purpose) errors.push('未找到「测试目的」');
    if (!isFinite(d.maxOfMax)) errors.push('未找到 Max of max');
    if (!isFinite(d.maxOfMin)) errors.push('未找到 Max of min');
    if (!isFinite(d.maxOfAve)) errors.push('未找到 Max of ave');
    return { ok: errors.length === 0, errors, data: d };
  }

  function parseFileName(name) {
    const s = String(name || '').replace(/\.[^.]+$/, '');
    const m = s.match(/^(\d{4,})[(_-](.+?)[)_-]/);
    return {
      reportNo: m ? m[1] : '',
      fileModel: m ? m[2] : '',
      fileStem: s
    };
  }

  function baseModelOf(model) {
    return String(model || '').split(/[+＋]/)[0].trim();
  }

  // XLSX 工作簿 → 结果；优先用「测试报告」sheet
  function parseWorkbook(wb, fileName) {
    const pick = () => {
      for (const n of wb.SheetNames) {
        if (/测试报告|汇总|报告/.test(n)) return wb.Sheets[n];
      }
      return wb.Sheets[wb.SheetNames[0]];
    };
    const ws = pick();
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
    const res = parseSheet(aoa);
    const fn = parseFileName(fileName);
    res.data.baseModel = baseModelOf(res.data.model);
    res.data.reportNo = fn.reportNo || '';
    res.data.fileName = fileName || '';
    res.data.source = 'excel';
    return res;
  }

  return { parseSheet, parseWorkbook, parseFileName, baseModelOf, judge, parseLimits, toISO, dateToISO, DEFAULT_LIMITS };
});
