// Runs in the page (MAIN world) at document_start.
// 1. Finds the site's Mapbox map object (onX and Gaia GPS both bundle Mapbox GL).
// 2. Adds the personal heatmap as two native line layers (glow + core) on that map.
// 3. Shows a small control to toggle and tune it.
// 4. Option-click (Alt-click) on a track lists the activities there; a row opens it in Strava.
(() => {
  'use strict';
  if (window.__personalHeatmap) return;
  const S = (window.__personalHeatmap = { map: null, data: null, status: 'Looking for the map…' });

  const SRC = 'personal-heatmap';
  const GLOW = 'personal-heatmap-glow';
  const CORE = 'personal-heatmap-core';
  const HI = 'personal-heatmap-highlight';
  const NONE = ['==', ['get', 'id'], ''];
  const ALT = /Mac/i.test(navigator.platform || '') ? 'Option' : 'Alt';
  const KEY = 'personalHeatmapSettings';
  const PALETTES = {
    Orange: ['#ff2a00', '#ffb000'],
    Blue: ['#0050ff', '#5fe0ff'],
    Purple: ['#9a00ff', '#ff8af0'],
    Red: ['#c40000', '#ff5a4d'],
  };

  const cfg = { on: true, opacity: 0.5, width: 2.5, palette: 'Orange', hidden: [] };
  try {
    Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch (e) {}
  if (!PALETTES[cfg.palette]) cfg.palette = 'Orange';
  if (!Array.isArray(cfg.hidden)) cfg.hidden = [];
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(cfg));
    } catch (e) {}
  };

  // ---------- finding the map ----------
  // Mapbox is bundled inside the site's code, so there is no global to ask. Every Mapbox event
  // object gets `.target = map` assigned, so a temporary setter on Object.prototype sees the
  // map the first time it fires an event. The setter is removed as soon as the map is found.
  let armed = false;
  let armTimer = 0;

  const isMap = (v) => {
    try {
      return (
        !!v &&
        typeof v === 'object' &&
        typeof v.project === 'function' &&
        typeof v.getCenter === 'function' &&
        typeof v.addLayer === 'function'
      );
    } catch (e) {
      return false;
    }
  };

  function disarm() {
    if (!armed) return;
    armed = false;
    clearTimeout(armTimer);
    delete Object.prototype.target;
  }

  function arm(ms) {
    if (S.map || armed) return;
    if (Object.getOwnPropertyDescriptor(Object.prototype, 'target')) return;
    armed = true;
    Object.defineProperty(Object.prototype, 'target', {
      configurable: true,
      enumerable: false,
      get() {
        return undefined;
      },
      set(v) {
        try {
          Object.defineProperty(this, 'target', { value: v, writable: true, configurable: true, enumerable: true });
        } catch (e) {}
        if (!S.map && isMap(v)) {
          disarm();
          setTimeout(() => gotMap(v), 0);
        }
      },
    });
    armTimer = setTimeout(disarm, ms);
  }

  function gotMap(m) {
    S.map = m;
    try {
      m.on('styledata', schedule);
      m.on('movestart', closeList);
    } catch (e) {}
    refreshStatus();
    schedule();
  }

  // ---------- layers ----------
  let pending = 0;
  function schedule() {
    clearTimeout(pending);
    pending = setTimeout(ensure, 150);
  }

  function addLine(m, id) {
    const layout = { 'line-cap': 'round', 'line-join': 'round' };
    // emissive strength keeps the colours true under Mapbox v3 lighting
    m.addLayer({ id, type: 'line', source: SRC, layout, paint: { 'line-emissive-strength': 1 } });
    if (!m.getLayer(id)) m.addLayer({ id, type: 'line', source: SRC, layout, paint: {} });
  }

  function ensure() {
    const m = S.map;
    if (!m || !S.data) return;
    try {
      if (!m.getSource(SRC)) m.addSource(SRC, { type: 'geojson', data: S.data });
      if (!m.getLayer(GLOW)) addLine(m, GLOW);
      if (!m.getLayer(CORE)) addLine(m, CORE);
      if (!m.getLayer(HI)) {
        addLine(m, HI);
        m.setFilter(HI, NONE);
        m.setPaintProperty(HI, 'line-color', '#00e5ff');
      }
      apply();
      raise();
    } catch (e) {
      // style not ready yet; the interval below tries again
    }
  }

  function apply() {
    const m = S.map;
    if (!m || !m.getLayer(CORE) || !m.getLayer(GLOW)) return;
    const [glow, core] = PALETTES[cfg.palette];
    const vis = cfg.on ? 'visible' : 'none';
    const filter = cfg.hidden.length ? ['!', ['in', ['get', 'sport'], ['literal', cfg.hidden]]] : null;
    try {
      m.setPaintProperty(GLOW, 'line-color', glow);
      m.setPaintProperty(GLOW, 'line-opacity', Math.min(1, cfg.opacity * 0.6));
      m.setPaintProperty(GLOW, 'line-width', cfg.width * 4);
      m.setPaintProperty(GLOW, 'line-blur', cfg.width * 2.4);
      m.setPaintProperty(CORE, 'line-color', core);
      m.setPaintProperty(CORE, 'line-opacity', cfg.opacity);
      m.setPaintProperty(CORE, 'line-width', cfg.width);
      if (m.getLayer(HI)) m.setPaintProperty(HI, 'line-width', cfg.width + 2.5);
      for (const id of [GLOW, CORE]) {
        m.setLayoutProperty(id, 'visibility', vis);
        // The map counts setting "no filter" again as a style change, which calls this again: only set a new one.
        if (JSON.stringify(m.getFilter(id) || null) !== JSON.stringify(filter)) m.setFilter(id, filter);
      }
    } catch (e) {}
  }

  // keep the heatmap above the site's own layers, without fighting over it
  let lastRaise = 0;
  function raise() {
    const m = S.map;
    const order = m && m.style && m.style._order;
    if (!Array.isArray(order) || Date.now() - lastRaise < 3000) return;
    const n = order.length;
    if (order[n - 1] === HI && order[n - 2] === CORE && order[n - 3] === GLOW) return;
    lastRaise = Date.now();
    try {
      m.moveLayer(GLOW);
      m.moveLayer(CORE);
      if (m.getLayer(HI)) m.moveLayer(HI);
    } catch (e) {}
  }

  setInterval(() => {
    if (S.map && S.map._removed) {
      S.map = null;
      refreshStatus();
    }
    ensure();
  }, 3000);

  // ---------- data from loader.js ----------
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.type !== 'PERSONAL_HEATMAP_DATA') return;
    if (e.data.error) {
      S.dataError = e.data.error;
      refreshStatus();
      return;
    }
    try {
      const gj = JSON.parse(e.data.text);
      if (!gj || !Array.isArray(gj.features)) throw new Error('bad data');
      S.data = gj;
      S.dataError = null;
      S.sports = {};
      S.byId = new Map();
      for (const f of gj.features) {
        if (f.properties && f.properties.id != null) S.byId.set(String(f.properties.id), f);
        const s = (f.properties && f.properties.sport) || 'Other';
        S.sports[s] = (S.sports[s] || 0) + 1;
      }
      closeList();
      const m = S.map;
      try {
        if (m && m.getSource(SRC)) m.getSource(SRC).setData(gj);
      } catch (e2) {}
      buildSports();
      refreshStatus();
      schedule();
    } catch (err) {
      S.dataError = 'The data file could not be read.';
      refreshStatus();
    }
  });

  // ---------- Option-click: list the activities under the pointer ----------
  // Export dates are UTC text ("Nov 27, 2026, 6:37:08 PM"); synced ones are local ISO.
  const when = (d) => {
    const t = Date.parse(/^\d{4}-/.test(d || '') ? d : (d || '') + ' UTC');
    return isNaN(t) ? 0 : t;
  };
  const lines = (f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates);

  function drawThumb(cv, f, at) {
    const px = 112; // drawn at 2x for sharp lines
    cv.width = cv.height = px;
    const g = cv.getContext('2d');
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const l of lines(f))
      for (const c of l) {
        if (c[0] < x0) x0 = c[0];
        if (c[0] > x1) x1 = c[0];
        if (c[1] < y0) y0 = c[1];
        if (c[1] > y1) y1 = c[1];
      }
    if (x0 === Infinity) return;
    const k = Math.cos(((y0 + y1) / 2) * (Math.PI / 180)) || 1;
    const w = Math.max((x1 - x0) * k, 1e-6), h = Math.max(y1 - y0, 1e-6);
    const pad = 10, sc = (px - 2 * pad) / Math.max(w, h);
    const ox = (px - w * sc) / 2, oy = (px - h * sc) / 2;
    const X = (lon) => ox + (lon - x0) * k * sc;
    const Y = (lat) => px - oy - (lat - y0) * sc;
    g.lineWidth = 3;
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = PALETTES[cfg.palette][0];
    g.beginPath();
    for (const l of lines(f)) l.forEach((c, i) => (i ? g.lineTo(X(c[0]), Y(c[1])) : g.moveTo(X(c[0]), Y(c[1]))));
    g.stroke();
    if (at) {
      const ax = X(at.lng), ay = Y(at.lat);
      if (ax > -4 && ax < px + 4 && ay > -4 && ay < px + 4) {
        g.beginPath();
        g.arc(ax, ay, 6, 0, 7);
        g.fillStyle = '#111';
        g.fill();
        g.lineWidth = 2.5;
        g.strokeStyle = '#fff';
        g.stroke();
      }
    }
  }

  function highlight(id) {
    const m = S.map;
    try {
      if (m && m.getLayer(HI)) m.setFilter(HI, id ? ['==', ['get', 'id'], id] : NONE);
    } catch (e) {}
  }

  function closeList() {
    if (!ui.list) return;
    if (ui.listObs) ui.listObs.disconnect();
    ui.list.remove();
    ui.list = ui.listObs = null;
    highlight(null);
  }

  function openList(feats, at, cx, cy) {
    closeList();
    if (!ui.root) return;
    feats.sort((a, b) => when(b.properties.date) - when(a.properties.date));
    const rows = el('div', { className: 'rows' });
    const obs = (ui.listObs = new IntersectionObserver(
      (es) => {
        for (const e of es)
          if (e.isIntersecting) {
            obs.unobserve(e.target);
            drawThumb(e.target, e.target._f, at);
          }
      },
      { root: rows, rootMargin: '200px' }
    ));
    for (const f of feats) {
      const p = f.properties;
      const id = String(p.id);
      const t = when(p.date);
      const day = t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
      const cv = el('canvas');
      cv._f = f;
      obs.observe(cv);
      const a = el('a', { className: 'item', title: 'Open in Strava' }, [
        cv,
        el('div', { className: 'txt' }, [
          el('div', { className: 'name', textContent: p.name || 'Untitled' }),
          el('div', { className: 'meta', textContent: [day, p.sport].filter(Boolean).join(' · ') }),
        ]),
      ]);
      if (/^\d+$/.test(id)) {
        a.href = 'https://www.strava.com/activities/' + id;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      a.addEventListener('mouseenter', () => highlight(id));
      a.addEventListener('focus', () => highlight(id));
      a.addEventListener('mouseleave', () => highlight(null));
      rows.append(a);
    }
    const x = el('button', { className: 'x', textContent: '×', title: 'Close' });
    x.addEventListener('click', closeList);
    const n = feats.length;
    const list = (ui.list = el('div', { className: 'list' }, [
      el('div', { className: 'head' }, [el('span', { textContent: n + (n === 1 ? ' activity here' : ' activities here') }), x]),
      rows,
    ]));
    ui.root.append(list);
    const r = list.getBoundingClientRect();
    list.style.left = Math.max(8, Math.min(cx + 14, innerWidth - r.width - 8)) + 'px';
    list.style.top = Math.max(8, Math.min(cy - 24, innerHeight - r.height - 8)) + 'px';
  }

  // Capture phase, so the site's own map click (cards, waypoints) does not also fire.
  window.addEventListener(
    'click',
    (e) => {
      const m = S.map;
      if (!e.altKey || e.button !== 0 || !m || !cfg.on || !S.byId) return;
      let hits;
      let at;
      try {
        if (!m.getCanvasContainer().contains(e.target) || !m.getLayer(CORE)) return;
        const r = m.getCanvas().getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        hits = m.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: [CORE] });
        at = m.unproject([x, y]);
      } catch (err) {
        return;
      }
      const seen = new Set();
      const feats = [];
      for (const h of hits || []) {
        const id = h.properties && String(h.properties.id);
        const f = id && S.byId.get(id);
        if (f && !seen.has(id)) {
          seen.add(id);
          feats.push(f);
        }
      }
      if (!feats.length) return closeList(); // nothing of ours here: leave the click to the site
      e.preventDefault();
      e.stopImmediatePropagation();
      openList(feats, at, e.clientX, e.clientY);
    },
    true
  );
  window.addEventListener('keydown', (e) => e.key === 'Escape' && closeList(), true);
  window.addEventListener(
    'mousedown',
    (e) => ui.list && !e.composedPath().includes(ui.list) && closeList(),
    true
  );

  // ---------- control ----------
  const ui = {};
  function setStatus(t) {
    S.status = t;
    if (ui.status) ui.status.textContent = t;
    if (ui.retry) ui.retry.style.display = S.map ? 'none' : '';
  }
  function refreshStatus() {
    if (S.dataError) return setStatus(S.dataError);
    if (!S.data) return setStatus(S.map ? 'Loading activities…' : 'Looking for the map…');
    const n = S.data.features.length;
    setStatus(S.map ? n + ' activities loaded' : n + ' activities loaded. Looking for the map…');
  }

  function el(tag, props, kids) {
    const n = document.createElement(tag);
    if (props) for (const k in props) k === 'style' ? (n.style.cssText = props[k]) : (n[k] = props[k]);
    for (const c of kids || []) n.append(c);
    return n;
  }

  function buildSports() {
    if (!ui.sports) return;
    ui.sports.textContent = '';
    const names = Object.keys(S.sports || {}).sort((a, b) => S.sports[b] - S.sports[a]);
    for (const name of names) {
      const cb = el('input', { type: 'checkbox', checked: !cfg.hidden.includes(name) });
      cb.addEventListener('change', () => {
        cfg.hidden = cfg.hidden.filter((x) => x !== name);
        if (!cb.checked) cfg.hidden.push(name);
        save();
        apply();
      });
      ui.sports.append(el('label', { className: 'row' }, [cb, name + ' (' + S.sports[name] + ')']));
    }
  }

  function buildUI() {
    if (ui.host || !document.body) return;
    // sit clear of each site's own bottom-left furniture (Gaia has a scale bar and footer there)
    const bottom = /gaiagps\.com$/.test(location.hostname) ? 74 : 30;
    const host = (ui.host = el('div', { style: 'position:fixed;left:112px;bottom:' + bottom + 'px;z-index:2147483000' }));
    const root = host.attachShadow({ mode: 'open' });
    root.append(
      el('style', {
        textContent:
          ':host{all:initial}*{box-sizing:border-box;font:13px/1.35 system-ui,sans-serif;color:#1c1c1c}' +
          '.btn{cursor:pointer;border:0;border-radius:18px;padding:8px 14px;background:#fff;font-weight:600;box-shadow:0 1px 4px rgba(0,0,0,.35)}' +
          '.btn.on{background:#ff7a1a;color:#fff}' +
          '.panel{position:absolute;left:0;bottom:44px;width:230px;max-height:60vh;overflow:auto;background:#fff;border-radius:10px;padding:12px;box-shadow:0 2px 10px rgba(0,0,0,.35)}' +
          '.row{display:flex;align-items:center;gap:8px;margin:6px 0}.row span{width:58px;flex:none}' +
          'input[type=range]{flex:1;min-width:0}select{flex:1}h4{margin:10px 0 2px;font-weight:600}' +
          '.status{margin-top:8px;color:#555;font-size:12px}.retry{margin-top:6px;cursor:pointer}' +
          '.hint{margin-top:8px;color:#555;font-size:12px}' +
          '.list{position:fixed;width:300px;max-height:60vh;display:flex;flex-direction:column;background:#fff;border-radius:10px;box-shadow:0 2px 12px rgba(0,0,0,.45);overflow:hidden}' +
          '.head{display:flex;align-items:center;justify-content:space-between;padding:8px 8px 8px 12px;border-bottom:1px solid #e4e4e4}.head span{font-weight:600}' +
          '.x{cursor:pointer;border:0;background:none;font-size:18px;line-height:1;padding:2px 6px;color:#555}' +
          '.rows{overflow:auto;overscroll-behavior:contain}' +
          '.item{display:flex;align-items:center;gap:10px;padding:6px 10px;text-decoration:none;cursor:pointer;border-bottom:1px solid #f0f0f0}' +
          '.item:hover,.item:focus{background:#fff1e6;outline:none}' +
          '.item canvas{flex:none;width:56px;height:56px;border-radius:6px;background:#f1f1ee}' +
          '.txt{min-width:0;flex:1}.name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
          '.meta{font-size:12px;color:#666}',
      })
    );

    const btn = el('button', { className: 'btn', textContent: 'Heatmap', title: 'Personal heatmap' });
    const panel = el('div', { className: 'panel' });
    panel.style.display = 'none';
    btn.addEventListener('click', () => {
      panel.style.display = panel.style.display === 'none' ? '' : 'none';
    });
    const paint = () => btn.classList.toggle('on', !!cfg.on);
    paint();

    const show = el('input', { type: 'checkbox', checked: !!cfg.on });
    show.addEventListener('change', () => {
      cfg.on = show.checked;
      save();
      paint();
      apply();
    });

    const range = (key, min, max, step) => {
      const r = el('input', { type: 'range', min, max, step, value: cfg[key] });
      r.addEventListener('input', () => {
        cfg[key] = Number(r.value);
        save();
        apply();
      });
      return r;
    };

    const sel = el('select', null, Object.keys(PALETTES).map((p) => el('option', { value: p, textContent: p })));
    sel.value = cfg.palette;
    sel.addEventListener('change', () => {
      cfg.palette = sel.value;
      save();
      apply();
    });

    ui.sports = el('div');
    ui.status = el('div', { className: 'status', textContent: S.status });
    ui.retry = el('button', { className: 'retry', textContent: 'Retry' });
    ui.retry.addEventListener('click', () => {
      setStatus('Move the mouse over the map…');
      arm(20000);
    });

    panel.append(
      el('label', { className: 'row' }, [show, 'Show my heatmap']),
      el('label', { className: 'row' }, [el('span', { textContent: 'Opacity' }), range('opacity', 0.03, 1, 0.01)]),
      el('label', { className: 'row' }, [el('span', { textContent: 'Width' }), range('width', 0.5, 6, 0.1)]),
      el('label', { className: 'row' }, [el('span', { textContent: 'Colour' }), sel]),
      el('h4', { textContent: 'Activity types' }),
      ui.sports,
      el('div', { className: 'hint', textContent: ALT + '-click a track to list the activities there.' }),
      ui.status,
      ui.retry
    );
    ui.root = root;
    root.append(panel, btn);
    document.body.append(host);
    buildSports();
    setStatus(S.status);
  }

  // Never arm while the site is starting up (the temporary setter breaks its boot). Wait until
  // the map's canvas is on the page, then arm in short windows until the map is found.
  // The control is only shown on pages that have a map.
  setInterval(() => {
    const canvas = document.querySelector('canvas.mapboxgl-canvas');
    if (canvas) buildUI();
    if (ui.host) ui.host.style.display = canvas ? '' : 'none';
    if (canvas && !S.map && !armed) arm(5000);
  }, 1000);
})();
