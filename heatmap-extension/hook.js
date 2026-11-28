// Runs in the page (MAIN world) at document_start.
// 1. Finds onX's Mapbox map object.
// 2. Adds the personal heatmap as two native line layers (glow + core) on that map.
// 3. Shows a small control to toggle and tune it.
(() => {
  'use strict';
  if (window.__personalHeatmap) return;
  const S = (window.__personalHeatmap = { map: null, data: null, status: 'Looking for the map…' });

  const SRC = 'personal-heatmap';
  const GLOW = 'personal-heatmap-glow';
  const CORE = 'personal-heatmap-core';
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
  // Mapbox is bundled inside onX's code, so there is no global to ask. Every Mapbox event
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
      for (const id of [GLOW, CORE]) {
        m.setLayoutProperty(id, 'visibility', vis);
        m.setFilter(id, filter);
      }
    } catch (e) {}
  }

  // keep the heatmap above onX's own layers, without fighting over it
  let lastRaise = 0;
  function raise() {
    const m = S.map;
    const order = m && m.style && m.style._order;
    if (!Array.isArray(order) || Date.now() - lastRaise < 3000) return;
    const n = order.length;
    if (order[n - 1] === CORE && order[n - 2] === GLOW) return;
    lastRaise = Date.now();
    try {
      m.moveLayer(GLOW);
      m.moveLayer(CORE);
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
      for (const f of gj.features) {
        const s = (f.properties && f.properties.sport) || 'Other';
        S.sports[s] = (S.sports[s] || 0) + 1;
      }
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
    const host = (ui.host = el('div', { style: 'position:fixed;left:112px;bottom:30px;z-index:2147483000' }));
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
          '.status{margin-top:8px;color:#555;font-size:12px}.retry{margin-top:6px;cursor:pointer}',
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
      ui.status,
      ui.retry
    );
    root.append(panel, btn);
    document.body.append(host);
    buildSports();
    setStatus(S.status);
  }

  if (document.body) buildUI();
  else document.addEventListener('DOMContentLoaded', buildUI);

  // Never arm while onX is starting up (the temporary setter breaks its boot). Wait until
  // the map's canvas is on the page, then arm in short windows until the map is found.
  setInterval(() => {
    if (!S.map && !armed && document.querySelector('canvas.mapboxgl-canvas')) arm(5000);
  }, 1000);
})();
