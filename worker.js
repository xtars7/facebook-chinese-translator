import { translateText } from "./translate.js";
import "./video-page.js";
import "./preferences.js";

const { AUTO, VIDEO_ORIGINS, HOSTS, read } = globalThis.fbtPreferences;
const VIDEO_SCRIPTS = ["preferences.js", "video-page.js", "comments.js"];
const SCRIPT_ID = "facebook-video-automatic";
const SUITE_URL = /^https:\/\/business\.facebook\.com\/latest\//;
const MESSAGES_PATH = /^\/latest\/inbox(?:\/(?:all|messenger|wec))?\/?$/;
let syncQueue = Promise.resolve();

async function attachVideo(tabId, show = false) {
  const target = { tabId };
  const [run] = await chrome.scripting.executeScript({ target, files: VIDEO_SCRIPTS });
  if (run?.result) await chrome.scripting.insertCSS({ target, files: ["comments.css"] });
  if (show) await chrome.scripting.executeScript({ target, func: () => globalThis.facebookCommentTools?.() });
}

async function configureVideoScripts() {
  const prefs = await read();
  const matches = [];
  if (prefs.enabled) {
    for (const host of HOSTS) {
      if (await chrome.permissions.contains({ origins: [host] })) matches.push(host);
    }
  }
  const [registered] = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (!matches.length) {
    if (registered) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  } else {
    const script = { id: SCRIPT_ID, matches, js: VIDEO_SCRIPTS, css: ["comments.css"], runAt: "document_idle" };
    if (!registered) await chrome.scripting.registerContentScripts([script]);
    else if (registered.matches.join() !== matches.join() ||
             registered.js?.join() !== VIDEO_SCRIPTS.join() ||
             registered.css?.join() !== script.css.join()) {
      await chrome.scripting.updateContentScripts([script]);
    }
  }
  const origins = matches.map(pattern => new URL(pattern).origin);
  if (origins.join() === prefs.videoOrigins.join()) return origins;

  await chrome.storage.local.set({ [VIDEO_ORIGINS]: origins });
  if (matches.length) {
    const tabs = await chrome.tabs.query({ url: matches });
    await Promise.allSettled(tabs.filter(tab => tab.id != null).map(tab => attachVideo(tab.id)));
  }
  return origins;
}

function syncVideoScripts() {
  syncQueue = syncQueue.catch(() => {}).then(configureVideoScripts);
  return syncQueue;
}

function refreshVideoScripts() {
  syncVideoScripts().catch(() => {});
}

chrome.runtime.onInstalled.addListener(refreshVideoScripts);
chrome.runtime.onStartup.addListener(refreshVideoScripts);
chrome.permissions.onAdded.addListener(refreshVideoScripts);
chrome.permissions.onRemoved.addListener(refreshVideoScripts);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && AUTO in changes) refreshVideoScripts();
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.url) return false;
  if (sender.url === chrome.runtime.getURL("popup.html")) {
    if (message?.type === "sync-automatic-translation") {
      syncVideoScripts().then(origins => respond({ origins })).catch(() => respond({ error: true }));
      return true;
    }
    if (message?.type === "show-video-translator") {
      chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
        if (!tab?.id || !globalThis.facebookVideoKey(tab.url)) return respond({ available: false });
        await attachVideo(tab.id, true);
        return respond({ available: true });
      }).catch(() => respond({ error: true }));
      return true;
    }
    return false;
  }
  if (sender.frameId !== 0) return false;
  // In-page navigation can change the route without reinjecting a content script.
  // Keep the frame origin check and use the live route for comment requests.
  let page;
  try {
    const source = new URL(sender.url);
    page = typeof message?.pageUrl === "string" ? new URL(message.pageUrl) : source;
    if (page.origin !== source.origin) return false;
  } catch {
    return false;
  }
  const suite = SUITE_URL.test(sender.url);
  const inbox = message?.type === "translate-inbox-text" && suite && MESSAGES_PATH.test(page.pathname);
  const suiteComments = suite && globalThis.facebookSuiteCommentsKey(page);
  const comment = message?.type === "translate-facebook-comment" &&
    (globalThis.facebookVideoKey(page) || suiteComments);
  const reply = message?.type === "translate-facebook-comment-reply" && suiteComments;
  if (!inbox && !comment && !reply) return false;

  const source = comment ? "auto" : reply ? "zh-CN" : message.source;
  translateText(message.text, source, comment ? "zh-CN" : message.target)
    .then((result) => respond({ result }))
    .catch((error) => respond({ error: error.message }));
  return true;
});
