/* ECharts 推移图：单系列折线；单级规则画限值线，两级规则同时画目标线与预警线；合格 / 预警 / 不合格分色。 */
(function (root) {
  'use strict';
  const charts = {};
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt2 = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v).toFixed(2) : '—');
  const COLORS = { bad: '#dc2626', warn: '#d97706', pending: '#64748b' };

  /**
   * @param {string} key chartMax / chartMin / chartAve
   * @param {HTMLElement} el 容器
   * @param {object} opts {items, field, fieldLabel, limit, warnLimit, limitLabel, warnLabel, color, onPoint}
   */
  function renderTrend(key, el, opts) {
    if (!el || !root.echarts) return;
    if (charts[key] && charts[key].getDom() !== el) { charts[key].dispose(); delete charts[key]; }
    const chart = charts[key] || (charts[key] = root.echarts.init(el));
    const items = opts.items || [];
    const color = opts.color || '#1e40af';
    const limit = Number(opts.limit);
    const hasWarn = opts.warnLimit !== null && opts.warnLimit !== undefined && Number.isFinite(Number(opts.warnLimit));
    const warnLimit = hasWarn ? Number(opts.warnLimit) : null;
    const lower = opts.field === 'maxOfMin';
    const n = items.length;
    const showAllLabels = n > 0 && n <= 5;

    const data = items.map(it => {
      const st = it._state || 'ok';
      const pc = st === 'bad' ? COLORS.bad : st === 'warn' ? COLORS.warn : color;
      return {
        value: it[opts.field],
        itemStyle: { color: pc, borderColor: '#fff', borderWidth: 2 },
        symbolSize: st === 'bad' ? 10 : st === 'warn' ? 9 : 7,
        raw: it
      };
    });

    const markLines = [];
    if (Number.isFinite(limit)) {
      markLines.push({
        yAxis: limit,
        lineStyle: { color: hasWarn ? '#d97706' : '#dc2626', type: 'dashed', width: 1.2, opacity: .8 },
        label: {
          formatter: opts.limitLabel || ((hasWarn ? '目标 ' : '限值 ') + fmt2(limit)),
          color: hasWarn ? '#b45309' : '#b91c1c',
          backgroundColor: hasWarn ? 'rgba(254,243,199,.92)' : 'rgba(254,226,226,.9)',
          position: hasWarn ? 'insideStartTop' : 'insideEndTop'
        }
      });
    }
    if (hasWarn) {
      markLines.push({
        yAxis: warnLimit,
        lineStyle: { color: '#dc2626', type: 'dashed', width: 1.2, opacity: .85 },
        label: {
          formatter: opts.warnLabel || ('预警线 ' + fmt2(warnLimit)),
          color: '#b91c1c',
          backgroundColor: 'rgba(254,226,226,.92)',
          position: 'insideEndTop'
        }
      });
    }
    const thresholds = [limit, warnLimit].filter(v => Number.isFinite(v));
    const pad = v => (thresholds.length ? (lower ? Math.min(v.min, ...thresholds) : Math.max(v.max, ...thresholds)) : (lower ? v.min : v.max));

    const option = {
      animation: false,
      grid: { left: 46, right: 18, top: 28, bottom: 30 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'rgba(15,23,42,.94)',
        borderWidth: 0,
        padding: [9, 12],
        textStyle: { color: '#f1f5f9', fontSize: 12 },
        formatter: params => {
          const p = params && params[0];
          if (!p) return '';
          const it = items[p.dataIndex];
          const verdict = it._verdict || '待判定';
          const vc = it._state === 'bad' ? '#fca5a5' : it._state === 'warn' ? '#fcd34d' : it._state === 'pending' ? '#cbd5e1' : '#86efac';
          const pc = it._state === 'bad' ? COLORS.bad : it._state === 'warn' ? COLORS.warn : color;
          return '<div style="font-weight:700;margin-bottom:4px">' + esc(it.testDate) + ' · ' + esc(it.purpose || '—') + '</div>' +
            '<div style="display:flex;align-items:center;gap:6px"><span style="width:7px;height:7px;border-radius:50%;background:' + pc + ';display:inline-block"></span><b>' + esc(opts.fieldLabel) + '：' + fmt2(it[opts.field]) + ' μm</b></div>' +
            '<div style="margin-top:4px">判定：<span style="color:' + vc + ';font-weight:600">' + esc(verdict) + '</span></div>' +
            '<div style="color:#94a3b8;margin-top:2px">点击查看报告详情</div>';
        }
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: items.map(it => it.testDate),
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { show: false },
        axisLabel: { color: '#64748b', fontSize: 11, formatter: v => String(v).slice(5), margin: 10 }
      },
      yAxis: {
        type: 'value',
        scale: true,
        min: lower ? v => Math.floor(pad(v) - 0.5) : null,
        max: !lower ? v => Math.ceil(pad(v) + 0.5) : null,
        name: 'μm',
        nameTextStyle: { color: '#94a3b8', fontSize: 11, padding: [0, 0, 0, -18] },
        axisLabel: { color: '#64748b', fontSize: 11 },
        splitLine: { lineStyle: { color: '#eef2f7', type: 'dashed' } }
      },
      series: [{
        type: 'line',
        data,
        smooth: 0.25,
        showSymbol: true,
        symbol: 'circle',
        lineStyle: { width: 2.5, color },
        itemStyle: { color },
        areaStyle: {
          origin: 'start',
          color: new root.echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: hexA(color, .14) },
            { offset: 1, color: hexA(color, .01) }
          ])
        },
        label: {
          show: n > 0,
          position: lower ? 'bottom' : 'top',
          distance: 7,
          color: '#334155',
          fontSize: 10.5,
          fontWeight: 600,
          formatter: p => (showAllLabels || p.dataIndex === n - 1) ? fmt2(p.value) : ''
        },
        markLine: {
          silent: true,
          symbol: 'none',
          precision: 2,
          lineStyle: { type: 'dashed', width: 1.2, opacity: .8 },
          label: { fontSize: 10.5, padding: [2, 5], borderRadius: 4 },
          data: markLines
        },
        emphasis: { focus: 'series', scale: 1.3 }
      }]
    };
    chart.setOption(option, true);
    chart.off('click');
    chart.on('click', p => {
      const it = p && p.data && p.data.raw;
      if (it && opts.onPoint) opts.onPoint(it.id);
    });
    return chart;
  }

  function hexA(hex, a) {
    const h = String(hex).replace('#', '');
    const f = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const num = parseInt(f, 16);
    return 'rgba(' + ((num >> 16) & 255) + ',' + ((num >> 8) & 255) + ',' + (num & 255) + ',' + a + ')';
  }

  function resizeAll() { Object.keys(charts).forEach(k => { try { charts[k].resize(); } catch (e) {} }); }
  root.addEventListener('resize', () => { clearTimeout(root.__bfResize); root.__bfResize = setTimeout(resizeAll, 120); });

  root.BFCharts = { renderTrend, resizeAll, _charts: charts };
})(window);
