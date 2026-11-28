(() => {
  if (globalThis.fbtPreferences) return;
  const AUTO = "fbtAutomaticTranslation";
  const VIDEO_ORIGINS = "fbtApprovedVideoOrigins";
  const HOSTS = ["https://www.facebook.com/*", "https://facebook.com/*"];

  async function read() {
    const stored = await chrome.storage.local.get([AUTO, VIDEO_ORIGINS]);
    return {
      enabled: stored[AUTO] === true,
      videoOrigins: Array.isArray(stored[VIDEO_ORIGINS]) ? stored[VIDEO_ORIGINS] : []
    };
  }

  function observe(callback) {
    let revision = 0;
    async function refresh() {
      const version = ++revision;
      const prefs = await read().catch(() => null);
      if (prefs && revision === version) callback(prefs);
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && (AUTO in changes || VIDEO_ORIGINS in changes)) refresh();
    });
    refresh();
  }

  globalThis.fbtPreferences = { AUTO, VIDEO_ORIGINS, HOSTS, read, observe };
})();
