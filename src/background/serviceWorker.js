importScripts("/src/shared/messages.js");

// Content scripts cannot open the options page themselves, so they ask here.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== IG_BULK_MESSAGES.OPEN_OPTIONS) return false;
  chrome.runtime.openOptionsPage(() => sendResponse({ ok: !chrome.runtime.lastError }));
  return true;
});
