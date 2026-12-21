/* ===================================================================
   anime-fx.js — 基于 anime.js v5 的动效增强层（kq 考勤 / machine 机台）
   设计原则：
   1. 仅在 anime.js 未加载时回退原 CSS 动画；系统“减少动态效果”不禁用本层；
   2. 入场动画同步置初值避免首帧闪烁，结束后清理内联 opacity/transform，
      避免残留 transform 改变 fixed 后代元素的定位包含块；
   3. 动画期间给目标加 .fx-animating 临时关闭 CSS transition；
   4. 取消重复动画时同步清理内联属性。
   =================================================================== */
(function (global) {
  'use strict';

  var A = global.anime && typeof global.anime.animate === 'function' ? global.anime : null;
  var READY = !!A;

  if (READY) {
    try { document.documentElement.classList.add('fx-ready'); } catch (e) {}
  }

  var FX = global.AnimeFX = {
    available: READY,
    anime: A
  };
  if (!A) return;

  var CLEAR_TRANSFORM = ['opacity', 'transform'];

  function isEl(el) { return !!(el && el.nodeType === 1); }

  function toArr(targets) {
    if (!targets) return [];
    if (isEl(targets)) return [targets];
    var out = [];
    for (var i = 0; i < targets.length; i++) {
      if (isEl(targets[i])) out.push(targets[i]);
    }
    return out;
  }

  function addClass(el, c, on) {
    if (isEl(el)) el.classList[on ? 'add' : 'remove'](c);
  }

  function clearProps(el, props) {
    if (!isEl(el) || !props) return;
    for (var i = 0; i < props.length; i++) {
      try { el.style.removeProperty(props[i]); } catch (e) {}
    }
  }

  function cancelOne(anim, holder, key) {
    if (!anim) return;
    try {
      if (anim._fxTargets) {
        anim._fxTargets.forEach(function (el) { addClass(el, 'fx-animating', false); });
      }
    } catch (e) {}
    try { if (typeof anim.cancel === 'function') anim.cancel(); } catch (e) {}
    try {
      if (anim._fxClear && anim._fxTargets) {
        anim._fxTargets.forEach(function (el) { clearProps(el, anim._fxClear); });
      }
      if (anim._fxCleanup) anim._fxCleanup();
    } catch (e) {}
    if (holder && key && holder[key] === anim) holder[key] = null;
  }

  function stop(holder, key) {
    if (!holder) return;
    var cur = holder[key];
    if (!cur) return;
    if (Array.isArray(cur)) {
      cur.forEach(function (a) { cancelOne(a, holder, key); });
    } else {
      cancelOne(cur, holder, key);
    }
    holder[key] = null;
  }

  function primeEnter(list, o) {
    list.forEach(function (el) {
      el.style.opacity = String(o.opacity != null ? o.opacity : 0);
      var parts = [];
      if (o.y != null) parts.push('translateY(' + o.y + 'px)');
      if (o.x != null) parts.push('translateX(' + o.x + 'px)');
      if (o.scale != null) parts.push('scale(' + o.scale + ')');
      if (parts.length) el.style.transform = parts.join(' ');
    });
  }

  /**
   * 核心执行器：同步置初值 → anime.js 驱动 → 完成后释放
   * opts: { holder, cancelKey, prime(arr), clear: [props], cleanup() }
   */
  function run(targets, params, opts) {
    if (!READY) return null;
    opts = opts || {};
    var arr = toArr(targets);
    if (!arr.length) return null;

    if (opts.holder && opts.cancelKey) stop(opts.holder, opts.cancelKey);
    arr.forEach(function (el) { addClass(el, 'fx-animating', true); });
    if (opts.prime) {
      try { opts.prime(arr); } catch (e) {}
    }

    var userComplete = params.onComplete;
    var p = {};
    for (var k in params) { p[k] = params[k]; }
    p.onComplete = function (self) {
      arr.forEach(function (el) { addClass(el, 'fx-animating', false); });
      if (userComplete) { try { userComplete(self); } catch (e) {} }
      if (opts.clear) arr.forEach(function (el) { clearProps(el, opts.clear); });
      if (opts.cleanup) { try { opts.cleanup(); } catch (e) {} }
    };

    var anim;
    try {
      anim = A.animate(arr.length === 1 ? arr[0] : arr, p);
    } catch (e) {
      arr.forEach(function (el) { addClass(el, 'fx-animating', false); });
      if (opts.clear) arr.forEach(function (el) { clearProps(el, opts.clear); });
      return null;
    }
    anim._fxTargets = arr;
    anim._fxClear = opts.clear || null;
    anim._fxCleanup = opts.cleanup || null;
    if (opts.holder && opts.cancelKey) opts.holder[opts.cancelKey] = anim;
    return anim;
  }

  /* ---------- 通用入场（单/多目标 + 可选 stagger） ---------- */
  function enter(targets, opts) {
    if (!READY) return null;
    opts = opts || {};
    var arr = toArr(targets);
    if (!arr.length) return null;
    var fromOpacity = opts.opacityFrom != null ? opts.opacityFrom : 0;
    var y = opts.y != null ? opts.y : 12;
    var params = {
      opacity: [fromOpacity, 1],
      translateY: [y, 0],
      duration: opts.duration != null ? opts.duration : 360,
      ease: opts.ease || 'outExpo'
    };
    if (opts.x != null) params.translateX = [opts.x, 0];
    if (opts.scale != null) params.scale = [opts.scale, 1];
    if (opts.stagger != null) params.delay = A.stagger(opts.stagger, { start: opts.start || 0 });
    if (opts.onComplete) params.onComplete = opts.onComplete;
    return run(arr, params, {
      holder: opts.holder || arr[0],
      cancelKey: opts.cancelKey || '_fxIn',
      clear: CLEAR_TRANSFORM,
      prime: function (list) { primeEnter(list, { opacity: fromOpacity, y: y, x: opts.x, scale: opts.scale }); }
    });
  }

  FX.enter = enter;
  FX.staggerIn = function (targets, opts) {
    opts = opts || {};
    var o = {};
    for (var k in opts) o[k] = opts[k];
    if (o.stagger == null) o.stagger = 24;
    return enter(targets, o);
  };

  /* ---------- 弹窗/浮层入场 ---------- */
  FX.modalIn = function (el) {
    if (!READY || !isEl(el)) return;
    stop(el, '_fxModalBg');
    stop(el, '_fxModalBox');
    run(el, { opacity: [0, 1], duration: 200, ease: 'outQuad' }, {
      holder: el, cancelKey: '_fxModalBg', clear: ['opacity'],
      prime: function () { el.style.opacity = '0'; }
    });
    var box = el.querySelector('.mo-ct, .modal, .lb-box, .simulate-modal-ct');
    if (box) {
      run(box, {
        opacity: [0, 1],
        translateY: [12, 0],
        scale: [0.96, 1],
        duration: 380,
        ease: 'outExpo'
      }, {
        holder: el, cancelKey: '_fxModalBox', clear: CLEAR_TRANSFORM,
        prime: function () { box.style.opacity = '0'; box.style.transform = 'translateY(12px) scale(0.96)'; }
      });
    }
  };

  FX.modalStop = function (el) {
    if (!isEl(el)) return;
    stop(el, '_fxModalBg');
    stop(el, '_fxModalBox');
  };

  /* ---------- 下拉/右键菜单等浮层 ---------- */
  FX.popIn = function (el, opts) {
    if (!READY || !isEl(el)) return null;
    opts = opts || {};
    var cs = null;
    try { cs = global.getComputedStyle(el); } catch (e) {}
    var baseTransform = !!(cs && cs.transform && cs.transform !== 'none');
    var items = el.querySelectorAll('.main-picker-item, .admin-picker-item, .sim-picker-item');

    var anim = null;
    if (baseTransform) {
      // 保留原 CSS 的居中/偏移 transform，只做透明度 + 子项错峰入场
      anim = run(el, { opacity: [0, 1], duration: opts.duration || 220, ease: 'outQuad' }, {
        holder: el, cancelKey: '_fxPop', clear: ['opacity'],
        prime: function () { el.style.opacity = '0'; }
      });
    } else {
      var y = opts.y != null ? opts.y : -6;
      var sc = opts.scale != null ? opts.scale : 0.96;
      anim = run(el, {
        opacity: [0, 1],
        translateY: [y, 0],
        scale: [sc, 1],
        duration: opts.duration || 240,
        ease: opts.ease || 'outExpo'
      }, {
        holder: el, cancelKey: '_fxPop', clear: CLEAR_TRANSFORM,
        prime: function (list) { primeEnter(list, { opacity: 0, y: y, scale: sc }); }
      });
    }
    if (items.length) {
      enter(items, {
        y: 4, duration: 240, stagger: 12, ease: 'outCubic',
        holder: el, cancelKey: '_fxPopItems'
      });
    }
    return anim;
  };

  /* ---------- 数值滚动 ---------- */
  var countPrev = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  FX.countTo = function (el, to, opts) {
    if (!isEl(el)) return;
    opts = opts || {};
    to = Number(to);
    if (!isFinite(to)) to = 0;
    var prev = (countPrev && countPrev.has(el)) ? countPrev.get(el) : null;
    var from = opts.from != null ? Number(opts.from) : (prev != null ? prev : 0);
    if (!isFinite(from)) from = 0;
    if (countPrev) countPrev.set(el, to);

    var format = opts.format || function (v) {
      var n = opts.decimals != null ? Number(v).toFixed(opts.decimals) : String(Math.round(v * 10) / 10);
      if (opts.thousands) {
        n = Number(n).toLocaleString('zh-CN', {
          minimumFractionDigits: opts.decimals || 0,
          maximumFractionDigits: opts.decimals || 0
        });
      }
      return (opts.prefix || '') + n + (opts.suffix || '');
    };
    stop(el, '_fxCount');
    if (!READY || from === to) {
      el.textContent = format(to);
      return;
    }
    el.textContent = format(from);
    var proxy = { v: from };
    try {
      el._fxCount = A.animate(proxy, {
        v: to,
        duration: opts.duration != null ? opts.duration : 620,
        ease: opts.ease || 'outExpo',
        onUpdate: function () { el.textContent = format(proxy.v); },
        onComplete: function () { el.textContent = format(to); el._fxCount = null; }
      });
    } catch (e) {
      el.textContent = format(to);
    }
  };

  /* ---------- 徽标/选中态脉冲 ---------- */
  FX.pulse = function (el, opts) {
    if (!READY || !isEl(el)) return;
    opts = opts || {};
    var sc = opts.scale != null ? opts.scale : 0.5;
    var op = opts.opacity != null ? opts.opacity : 0;
    return run(el, {
      scale: [sc, 1],
      opacity: [op, 1],
      duration: opts.duration != null ? opts.duration : 420,
      ease: opts.ease || 'outBack'
    }, {
      holder: el, cancelKey: '_fxPulse', clear: CLEAR_TRANSFORM,
      prime: function (list) { primeEnter(list, { opacity: op, scale: sc }); }
    });
  };

  /* ---------- Toast ---------- */
  FX.toastIn = function (el, opts) {
    if (!READY || !isEl(el)) return;
    opts = opts || {};
    stop(el, '_fxToast');
    if (opts.mode === 'fade') {
      // 机器页 toast 依赖 translateX(-50%) 居中：不动 transform，只做淡入 + 微位移
      run(el, { opacity: [0, 1], marginTop: [-12, 0], duration: opts.duration || 300, ease: 'outExpo' }, {
        holder: el, cancelKey: '_fxToast', clear: ['opacity', 'margin-top'],
        prime: function () { el.style.opacity = '0'; el.style.marginTop = '-12px'; }
      });
    } else {
      run(el, {
        opacity: [0, 1], translateX: [56, 0], scale: [0.94, 1],
        duration: opts.duration || 420, ease: 'outExpo'
      }, {
        holder: el, cancelKey: '_fxToast', clear: CLEAR_TRANSFORM,
        prime: function () { el.style.opacity = '0'; el.style.transform = 'translateX(56px) scale(0.94)'; }
      });
    }
  };

  FX.toastOut = function (el, done, opts) {
    if (!isEl(el)) { if (done) done(); return; }
    if (!READY) { if (done) done(); return; }
    opts = opts || {};
    stop(el, '_fxToast');
    if (opts.mode === 'fade') {
      run(el, {
        opacity: [1, 0], marginTop: [0, -8], duration: opts.duration || 220, ease: 'inQuad',
        onComplete: function () { if (done) done(); }
      }, {
        holder: el, cancelKey: '_fxToast', clear: ['opacity', 'margin-top'],
        prime: function () { el.style.opacity = '1'; el.style.marginTop = '0px'; }
      });
    } else {
      run(el, {
        opacity: [1, 0], translateX: [0, 40], scale: [1, 0.95],
        duration: opts.duration || 240, ease: 'inQuad',
        onComplete: function () { if (done) done(); }
      }, {
        holder: el, cancelKey: '_fxToast', clear: CLEAR_TRANSFORM,
        prime: function () { el.style.opacity = '1'; el.style.transform = 'translateX(0) scale(1)'; }
      });
    }
  };

  /* ---------- 加载框弹入 ---------- */
  FX.loadingPop = function (overlay) {
    if (!READY || !isEl(overlay)) return;
    var box = overlay.querySelector('.loading-box');
    if (!box) return;
    run(box, {
      opacity: [0, 1], scale: [0.92, 1], translateY: [8, 0],
      duration: 360, ease: 'outExpo'
    }, {
      holder: overlay, cancelKey: '_fxLoading', clear: CLEAR_TRANSFORM,
      prime: function () { box.style.opacity = '0'; box.style.transform = 'translateY(8px) scale(0.92)'; }
    });
  };

  /* ---------- 滚动跑马灯（替代 CSS marquee） ---------- */
  FX.marquee = function (el, duration) {
    if (!READY || !isEl(el)) return null;
    stop(el, '_fxMarquee');
    var w = el.scrollWidth || el.offsetWidth || 300;
    el.style.transform = 'translateX(' + w + 'px)';
    try {
      el._fxMarquee = A.animate(el, {
        translateX: [w, -w],
        duration: duration || 26000,
        ease: 'linear',
        loop: true
      });
    } catch (e) { return null; }
    return el._fxMarquee;
  };

  FX.stopMarquee = function (el) {
    if (!isEl(el)) return;
    stop(el, '_fxMarquee');
  };

  /* ---------- 环形进度条扫入 ---------- */
  FX.ringSweep = function (root) {
    if (!READY || !root) return;
    var rings = root.querySelectorAll('.sr-ring');
    Array.prototype.forEach.call(rings, function (ring) {
      var cir = ring.querySelector('circle.f');
      var txt = ring.querySelector('.sr-ring-txt');
      if (!cir) return;
      if (ring._fxRing) {
        try { ring._fxRing.cancel(); } catch (e) {}
        ring._fxRing = null;
        cir.classList.remove('fx-animating');
      }
      var finalOff = parseFloat(cir.getAttribute('stroke-dashoffset'));
      if (!isFinite(finalOff)) finalOff = 0;
      var CIRC = 169.646;
      if (finalOff > CIRC) finalOff = CIRC;
      var finalTxt = txt ? txt.textContent : '';
      var m = /^\s*(\d+(?:\.\d+)?)\s*%/.exec(finalTxt);
      var endPct = m ? parseFloat(m[1]) : null;
      cir.classList.add('fx-animating');
      cir.setAttribute('stroke-dashoffset', CIRC.toFixed(2));
      if (txt && endPct != null) txt.textContent = '0%';
      var proxy = { off: CIRC, pct: 0 };
      try {
        ring._fxRing = A.animate(proxy, {
          off: finalOff,
          pct: endPct != null ? endPct : 0,
          duration: 780,
          ease: 'outCubic',
          onUpdate: function () {
            cir.setAttribute('stroke-dashoffset', proxy.off.toFixed(2));
            if (txt && endPct != null) txt.textContent = Math.round(proxy.pct) + '%';
          },
          onComplete: function () {
            cir.setAttribute('stroke-dashoffset', finalOff.toFixed(2));
            if (txt) txt.textContent = finalTxt;
            cir.classList.remove('fx-animating');
            ring._fxRing = null;
          }
        });
      } catch (e) {
        cir.classList.remove('fx-animating');
        cir.setAttribute('stroke-dashoffset', finalOff.toFixed(2));
        if (txt) txt.textContent = finalTxt;
      }
    });
  };

  /* ---------- 进度条宽度 ---------- */
  FX.barTo = function (el, pct, opts) {
    if (!isEl(el)) return;
    opts = opts || {};
    pct = Math.max(0, Math.min(100, Number(pct) || 0));
    if (!READY) { el.style.width = pct + '%'; return; }
    var prev = el._fxBarVal != null ? el._fxBarVal : (parseFloat(el.style.width) || 0);
    el._fxBarVal = pct;
    if (el._fxBar) {
      try { el._fxBar.cancel(); } catch (e) {}
      el._fxBar = null;
    }
    el.classList.add('fx-animating');
    if (prev === pct) {
      el.style.width = pct + '%';
      el.classList.remove('fx-animating');
      return;
    }
    el.style.width = prev + '%';
    var proxy = { v: prev };
    try {
      el._fxBar = A.animate(proxy, {
        v: pct,
        duration: opts.duration != null ? opts.duration : 700,
        ease: opts.ease || 'outExpo',
        onUpdate: function () { el.style.width = proxy.v.toFixed(2) + '%'; },
        onComplete: function () {
          el.style.width = pct + '%';
          el.classList.remove('fx-animating');
          el._fxBar = null;
        }
      });
    } catch (e) {
      el.style.width = pct + '%';
      el.classList.remove('fx-animating');
    }
  };

  /* ---------- 淡出（全屏加载层等） ---------- */
  FX.fadeOut = function (el, opts) {
    if (!isEl(el)) { if (opts && opts.done) opts.done(); return null; }
    if (!READY) { if (opts && opts.done) opts.done(); return null; }
    opts = opts || {};
    return run(el, {
      opacity: [1, 0],
      duration: opts.duration != null ? opts.duration : 300,
      ease: opts.ease || 'outQuad',
      onComplete: opts.done
    }, {
      holder: el, cancelKey: opts.cancelKey || '_fxOut', clear: ['opacity'],
      prime: function () { el.style.opacity = '1'; }
    });
  };

  /* ---------- 类名变化观察（入场动画不侵入业务逻辑） ---------- */
  FX.observeClass = function (selector, className, onAdd, onRemove) {
    if (!READY) return;
    var els;
    try { els = document.querySelectorAll(selector); } catch (e) { return; }
    Array.prototype.forEach.call(els, function (el) {
      var on = el.classList.contains(className);
      var mo = new MutationObserver(function () {
        var now = el.classList.contains(className);
        if (now === on) return;
        on = now;
        try {
          if (now && onAdd) onAdd(el);
          if (!now && onRemove) onRemove(el);
        } catch (e) {}
      });
      mo.observe(el, { attributes: true, attributeFilter: ['class'] });
    });
  };

  FX.observeHidden = function (selector, onShow, onHide) {
    FX.observeClass(selector, 'hidden',
      function (el) { if (onHide) onHide(el); },     // hidden 被加上 = 隐藏
      function (el) { if (onShow) onShow(el); }      // hidden 被移除 = 显示
    );
  };
})(window);
