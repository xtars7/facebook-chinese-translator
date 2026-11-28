const { AUTO, SUITE_COMMENTS, HOSTS, observe } = globalThis.fbtPreferences;
const status = document.getElementById("status");
const enable = document.getElementById("enable");
const disable = document.getElementById("disable");
const video = document.getElementById("video");
const buttons = [enable, disable, video];

observe(({ enabled, suiteCommentsEnabled, videoOrigins }) => {
  const videoEnabled = videoOrigins.length === HOSTS.length;
  enable.hidden = enabled && videoEnabled;
  disable.hidden = !enabled && !suiteCommentsEnabled;
  enable.textContent = enabled ? "授权视频自动翻译" : "开启自动翻译";
  status.textContent = enabled
    ? videoEnabled ? "私信和评论会自动翻译" : "商务套件自动翻译已开启，视频评论待授权"
    : suiteCommentsEnabled ? "商务套件 Facebook 评论会自动翻译" : "自动翻译已关闭";
});

async function update(action) {
  buttons.forEach(button => { button.disabled = true; });
  try {
    await action();
    const result = await chrome.runtime.sendMessage({ type: "sync-automatic-translation" });
    if (!result || result.error) throw new Error();
  } catch {
    status.textContent = "设置未能同步，请关闭扩展窗口后再试。";
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

enable.addEventListener("click", event => {
  if (!event.isTrusted) return;
  update(() => Promise.all([
    chrome.storage.local.set({ [AUTO]: true }),
    chrome.permissions.request({ origins: HOSTS })
  ]));
});

disable.addEventListener("click", event => {
  if (event.isTrusted) update(() => chrome.storage.local.set({ [AUTO]: false, [SUITE_COMMENTS]: false }));
});

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  video.hidden = !globalThis.facebookVideoKey(tab?.url);
}).catch(() => {});

video.addEventListener("click", async event => {
  if (!event.isTrusted) return;
  video.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: "show-video-translator" });
    if (!result?.available) throw new Error();
    window.close();
  } catch {
    status.textContent = "请在 Facebook 视频页重新打开扩展。";
    video.disabled = false;
  }
});
