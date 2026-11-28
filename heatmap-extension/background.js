// Fallback data reader: used only if the content script cannot fetch the data file itself.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'PERSONAL_HEATMAP_READ') return;
  fetch(chrome.runtime.getURL('data/heatmap.geojson'))
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error('missing'))))
    .then((text) => sendResponse({ text }))
    .catch(() => sendResponse({ error: true }));
  return true; // async response
});
