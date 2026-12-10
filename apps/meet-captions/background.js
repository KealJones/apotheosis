// Relays caption batches from the Meet tab to the local Apotheosis MCP server. Runs in the
// extension's service worker so the request carries the extension's Origin, which is the only
// origin the /captions endpoint accepts. Port 47330 is APOTHEOSIS_MCP_PORT's default.
const ENDPOINT = "http://127.0.0.1:47330/captions";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "captions" || !Array.isArray(message.captions)) return false;
  fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ captions: message.captions }),
  })
    .then((res) => res.json())
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true; // keeps sendResponse alive for the async fetch
});
