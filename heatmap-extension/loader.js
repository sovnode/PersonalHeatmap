// Runs in the extension's isolated world. Reads the local data file and hands it to hook.js
// (which runs in the page so it can reach the map). Nothing is sent over the network.
(async () => {
  const post = (payload) =>
    window.postMessage(Object.assign({ type: 'PERSONAL_HEATMAP_DATA' }, payload), location.origin);
  const missing = 'No data file. Run tools/build_heatmap.py, then reload the extension.';
  try {
    const r = await fetch(chrome.runtime.getURL('data/heatmap.geojson'));
    if (!r.ok) throw new Error('missing');
    post({ text: await r.text() });
  } catch (e) {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'PERSONAL_HEATMAP_READ' });
      if (res && res.text) post({ text: res.text });
      else post({ error: missing });
    } catch (e2) {
      post({ error: missing });
    }
  }
})();
