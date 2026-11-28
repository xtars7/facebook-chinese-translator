(() => {
  "use strict";

  const TARGET = "zh-CN";
  const MARK = "[data-mbs-translate-ui]";
  const MAX_TEXT = 2500;
  const LANGUAGES = new Map([
    ["en", "英语"], ["fr", "法语"], ["ar", "阿拉伯语"], ["pt", "葡萄牙语"], ["es", "西班牙语"],
    ["sw", "斯瓦希里语"], ["ha", "豪萨语"], ["yo", "约鲁巴语"], ["ig", "伊博语"], ["wo", "沃洛夫语"],
    ["ln", "林加拉语"], ["am", "阿姆哈拉语"], ["so", "索马里语"], ["om", "奥罗莫语"],
    ["ti", "提格里尼亚语"], ["rw", "卢旺达语"], ["zu", "祖鲁语"], ["xh", "科萨语"], ["af", "南非荷兰语"],
    ["mg", "马达加斯加语"], ["sn", "绍纳语"], ["st", "塞索托语"], ["tn", "茨瓦纳语"],
    ["ak", "阿坎语"], ["bm", "班巴拉语"], ["ff", "富拉语"], ["ht", "海地克里奥尔语"],
    ["de", "德语"], ["it", "意大利语"], ["tr", "土耳其语"], ["ru", "俄语"],
    ["ur", "乌尔都语"], ["fa", "波斯语"], ["hi", "印地语"], ["bn", "孟加拉语"], ["id", "印尼语"]
  ]);
  const languageNames = new Intl.DisplayNames(["zh-CN"], { type: "language", fallback: "none" });
  const MESSAGE_NAME = /消息列表容器|訊息清單容器|(?:messages?|messaging).{0,45}suggestions?.{0,45}typing|(?:messages?|conseils).{0,50}saisie|mensajes.{0,55}escribiendo|mensagens.{0,55}digita/i;
  const EDITOR = '[contenteditable="true"][data-lexical-editor="true"], [contenteditable="true"][role="textbox"], textarea';
  const EXCLUDED = `a, button, time, svg, [role="button"], [aria-hidden="true"], [contenteditable="true"], ${MARK}`;
  const draftsByThread = new Map();
  let context;
  let enabled = false;
  let inFlight = 0;
  let timer;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function panelButton(text, className) {
    const button = element("button", text, className);
    button.type = "button";
    return button;
  }

  function entryPoint() {
    const url = new URL(location.href);
    if (!/^\/latest\/inbox\/?(?:all\/?|messenger\/?)?$/.test(url.pathname)) return;
    const threadType = url.searchParams.get("thread_type");
    if (threadType && threadType !== "FB_MESSAGE") return;

    const root = [...document.querySelectorAll("[aria-label]")].find((node) =>
      MESSAGE_NAME.test(node.getAttribute("aria-label")) && node.getClientRects().length);
    if (!root) return;
    const composer = [...document.querySelectorAll(EDITOR)].find((node) => {
      if (node.closest(`[role="dialog"], ${MARK}`) || !node.getClientRects().length) return false;
      return (root.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) && !root.contains(node);
    });
    if (!composer) return;
    const placeholder = [composer.getAttribute("aria-placeholder"), composer.getAttribute("placeholder"),
      composer.getAttribute("data-placeholder"), composer.getAttribute("aria-label")].join(" ");
    if (/Instagram|WhatsApp/i.test(placeholder)) return;

    // In the All view the chosen conversation can be reflected in the Messenger filter link.
    const filter = document.querySelector('a[href*="/latest/inbox/messenger"][href*="selected_item_id="]');
    const selected = url.searchParams.get("selected_item_id") ??
      (filter && new URL(filter.href).searchParams.get("selected_item_id")) ?? "";
    const key = `${url.searchParams.get("asset_id") ?? ""}:${selected}`;
    return { root, composer, key, draftKey: selected ? key : "" };
  }

  function textOf(node) {
    return (node.innerText ?? node.textContent ?? "").replace(/\u200b/g, "").trim();
  }

  function canTranslate(text) {
    return text.length <= MAX_TEXT && /\p{L}/u.test(text);
  }

  function messageBodies(root) {
    // Start from rendered text inside the conversation only. Prefer the bubble's
    // directional text container when present so wrapped or formatted text stays together.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const bodies = new Set();
    for (let leaf = walker.nextNode(); leaf; leaf = walker.nextNode()) {
      const parent = leaf.parentElement;
      if (!parent || parent === root || !canTranslate(leaf.data.trim()) || parent.closest(EXCLUDED)) continue;
      const directional = parent.closest('[dir="auto"], [dir="ltr"], [dir="rtl"]');
      const body = directional && directional !== root && root.contains(directional) &&
        !directional.querySelector('button, [role="button"], time, svg, img') ? directional : parent;
      const text = textOf(body);
      if (!canTranslate(text) || /^https?:\/\/\S+$/i.test(text) ||
          /^\s*\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?\s*$/i.test(text) ||
          /^(?:today|yesterday|seen|delivered|typing[.…]*|loading[.…]*|正在输入[.…]*|正在加载[.…]*)$/i.test(text) ||
          (/\p{Script=Han}/u.test(text) && !/\p{L}/u.test(text.replace(/\p{Script=Han}/gu, "")))) continue;
      bodies.add(body);
    }
    return bodies;
  }

  function visible(rect, bounds) {
    return rect.width > 0 && rect.height > 0 && rect.bottom > Math.max(0, bounds.top) &&
      rect.top < Math.min(innerHeight, bounds.bottom) && rect.right > Math.max(0, bounds.left) &&
      rect.left < Math.min(innerWidth, bounds.right);
  }

  function outgoing(body, root, rect, bounds) {
    const direction = body.closest("[data-message-direction], [data-is-outgoing]");
    if (direction && root.contains(direction)) {
      const value = direction.getAttribute("data-message-direction") ?? direction.getAttribute("data-is-outgoing");
      if (/^(?:outgoing|sent|true)$/i.test(value)) return true;
      if (/^(?:incoming|received|false)$/i.test(value)) return false;
    }
    // Messenger normally anchors sent bubbles at the trailing edge of the conversation.
    const leftGap = rect.left - bounds.left;
    const rightGap = bounds.right - rect.right;
    return document.documentElement.dir === "rtl"
      ? leftGap < 80 && rightGap > leftGap + 28
      : rightGap < 80 && leftGap > rightGap + 28;
  }

  async function translate(text, source, target) {
    const response = await chrome.runtime.sendMessage({
      type: "translate-inbox-text", text, source, target
    });
    if (!response?.result) throw new Error(response?.error ?? "请刷新收件箱后重试。");
    return response.result;
  }

  function live(state) {
    const current = entryPoint();
    return context === state && current?.root === state.root &&
      current.composer === state.composer && current.key === state.key;
  }

  function languageName(code) {
    const base = code.split("-")[0].toLowerCase();
    return LANGUAGES.get(code) ?? LANGUAGES.get(base) ?? languageNames.of(code) ?? code;
  }

  function updateAutoLanguage(state) {
    const latest = [...state.entries.values()].reverse().find((entry) =>
      entry.detected && !/^zh(?:-|$)/i.test(entry.detected) && /^[a-z]{2,3}(?:-[a-z]{2,8})?$/i.test(entry.detected));
    state.autoLanguage = latest?.detected ?? "";
    state.autoOption.textContent = state.autoLanguage
      ? `跟随来信 · ${languageName(state.autoLanguage)}`
      : "跟随来信（等待识别）";
  }

  function discardTranslation(entry) {
    entry.label?.remove();
    entry.label = undefined;
  }

  async function translateIncoming(state, body, entry) {
    inFlight += 1;
    entry.status = "pending";
    try {
      const result = await translate(entry.text, "auto", TARGET);
      if (!enabled || entry.status !== "pending" || !live(state) ||
          !state.root.contains(body) || textOf(body) !== entry.text || state.entries.get(body) !== entry) return;
      entry.detected = result.detected;
      entry.status = "done";
      if (result.text !== entry.text && !/^zh(?:-|$)/i.test(result.detected)) {
        entry.label = element("span", result.text, "mbs-translate-result");
        entry.label.dataset.mbsTranslateUi = "";
        entry.label.lang = "zh-CN";
        entry.label.title = "Google 翻译";
        body.after(entry.label);
      }
      updateAutoLanguage(state);
    } catch (error) {
      if (enabled && entry.status === "pending" && live(state) && state.entries.get(body) === entry) {
        entry.status = "error";
        state.notice.textContent = error.message;
        state.retry.hidden = false;
      }
    } finally {
      inFlight -= 1;
      schedule();
    }
  }

  function currentDraft(composer) {
    return composer instanceof HTMLTextAreaElement ? composer.value.trim() : textOf(composer);
  }

  function draftSource(state) {
    const text = state.draft.value.trim();
    return text
      ? { text, field: state.draft }
      : { text: currentDraft(state.composer), field: state.composer };
  }

  function rememberDraft(state) {
    if (!state.draftKey) return;
    draftsByThread.delete(state.draftKey);
    if (state.draft.value) draftsByThread.set(state.draftKey, state.draft.value);
    if (draftsByThread.size > 30) draftsByThread.delete(draftsByThread.keys().next().value);
  }

  function placePanel(state) {
    // Keep the panel outside Messenger's editable wrapper and its overlaid placeholder.
    let branch = state.composer;
    while (branch.parentElement && !branch.parentElement.contains(state.root)) {
      branch = branch.parentElement;
    }
    branch.before(state.panel);
  }

  function clearPreview(state) {
    state.preview.hidden = true;
    state.previewText.textContent = "";
    state.draftResult = null;
  }

  async function translateDraft(state) {
    if (!enabled || !live(state)) return;
    const source = draftSource(state);
    const target = state.language.value || state.autoLanguage;
    state.notice.textContent = "";
    clearPreview(state);
    if (!canTranslate(source.text)) {
      state.notice.textContent = "请先在「中文草稿」框里输入要翻译的回复。";
      state.draft.focus();
      return;
    }
    if (!target) {
      state.notice.textContent = "还没识别出来信语言，请手动选择回复语言。";
      return;
    }
    state.translateButton.disabled = true;
    state.notice.textContent = "正在翻译草稿…";
    const generation = state.generation;
    const selection = state.language.value;
    try {
      const result = await translate(source.text, "auto", target);
      if (!enabled || !live(state) || state.generation !== generation) return;
      const current = draftSource(state);
      if (current.text !== source.text || current.field !== source.field || state.language.value !== selection) {
        state.notice.textContent = "草稿或语言已更改，请重新翻译。";
        return;
      }
      state.draftResult = { source, text: result.text };
      state.previewTitle.textContent = `${languageName(target)}译文`;
      state.previewText.textContent = result.text;
      state.preview.hidden = false;
      state.notice.textContent = "";
    } catch (error) {
      if (live(state) && state.generation === generation) state.notice.textContent = error.message;
    } finally {
      if (live(state)) state.translateButton.disabled = !enabled;
    }
  }

  function useDraft(state) {
    if (!enabled || !live(state) || !state.draftResult) return;
    const { source, text } = state.draftResult;
    const { composer } = state;
    const current = draftSource(state);
    if (current.text !== source.text || current.field !== source.field) {
      state.notice.textContent = "草稿已更改，请重新翻译。";
      clearPreview(state);
      return;
    }
    if (source.field === state.draft && currentDraft(composer)) {
      state.notice.textContent = "下方发送框已有内容。可复制译文，或清空下方发送框后再填入。";
      return;
    }
    composer.focus();
    if (composer instanceof HTMLTextAreaElement) {
      composer.select();
    } else {
      const range = document.createRange();
      range.selectNodeContents(composer);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    // insertText uses Chrome's normal editing pipeline and preserves undo.
    const inserted = document.execCommand("insertText", false, text);
    if (!inserted || currentDraft(composer) !== text.trim()) {
      state.notice.textContent = "无法自动填入，可复制译文并手动粘贴。";
      return;
    }
    state.draft.value = "";
    rememberDraft(state);
    clearPreview(state);
    state.notice.textContent = "译文已填到下方。确认后点击 Messenger 的发送按钮。";
  }

  function mount(next) {
    const panel = element("section", "", "mbs-translate-panel");
    panel.dataset.mbsTranslateUi = "";
    panel.lang = "zh-CN";
    panel.setAttribute("aria-label", "商务收件箱翻译");
    const header = element("div", "", "mbs-translate-header");
    const title = element("strong", "回复翻译");
    const toggle = panelButton("", "mbs-translate-toggle");
    header.append(title, toggle);
    const draftLabel = element("label", "中文草稿", "mbs-translate-draft-label");
    const draft = element("textarea", "", "mbs-translate-draft");
    draft.rows = 2;
    draft.maxLength = MAX_TEXT;
    draft.placeholder = "在这里写中文回复…";
    draft.value = draftsByThread.get(next.draftKey) ?? "";
    draftLabel.append(draft);

    const controls = element("div", "", "mbs-translate-controls mbs-translate-actions");
    const languageLabel = element("label", "译成", "mbs-translate-language");
    const language = element("select");
    language.setAttribute("aria-label", "回复语言");
    const autoOption = new Option("跟随来信（等待识别）", "");
    language.append(autoOption);
    for (const [code, name] of LANGUAGES) language.append(new Option(name, code));
    languageLabel.append(language);
    const translateButton = panelButton("翻译草稿", "mbs-translate-primary");
    const retry = panelButton("重试来信");
    retry.hidden = true;
    controls.append(languageLabel, retry, translateButton);
    const notice = element("div", "", "mbs-translate-notice");
    notice.setAttribute("role", "status");
    const preview = element("div", "", "mbs-translate-preview");
    preview.hidden = true;
    const previewTitle = element("strong", "", "mbs-translate-preview-title");
    const previewText = element("div", "", "mbs-translate-preview-text");
    previewText.dir = "auto";
    const previewControls = element("div", "", "mbs-translate-controls");
    const use = panelButton("填入下方发送框", "mbs-translate-primary");
    const copy = panelButton("复制译文");
    const close = panelButton("关闭预览");
    previewControls.append(use, copy, close);
    preview.append(previewTitle, previewText, previewControls);
    panel.append(header, draftLabel, controls, notice, preview);

    const state = {
      ...next, panel, draft, notice, preview, previewTitle, previewText, autoOption, language, translateButton, retry,
      autoLanguage: "", entries: new Map(), generation: 0
    };
    function renderEnabled() {
      toggle.textContent = enabled ? "暂停翻译" : "开启翻译";
      toggle.setAttribute("aria-pressed", String(enabled));
      translateButton.disabled = !enabled;
      language.disabled = !enabled;
      notice.textContent = enabled
        ? ""
        : "开启后，可见来信和你选择翻译的草稿会交由 Google 处理。";
    }
    state.renderEnabled = renderEnabled;
    renderEnabled();
    toggle.addEventListener("click", (event) => {
      if (!event.isTrusted || !live(state)) return;
      setEnabled(!enabled);
    });
    draft.addEventListener("input", () => {
      rememberDraft(state);
      if (state.draftResult) clearPreview(state);
    });
    draft.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.stopPropagation();
    });
    retry.addEventListener("click", (event) => {
      if (!event.isTrusted || !enabled || !live(state)) return;
      for (const [body, entry] of state.entries) {
        if (entry.status === "error") state.entries.delete(body);
      }
      retry.hidden = true;
      notice.textContent = "正在重试来信…";
      schedule();
    });
    language.addEventListener("change", () => clearPreview(state));
    translateButton.addEventListener("click", (event) => {
      if (event.isTrusted) translateDraft(state);
    });
    use.addEventListener("click", (event) => {
      if (event.isTrusted) useDraft(state);
    });
    copy.addEventListener("click", async (event) => {
      if (!event.isTrusted || !enabled || !live(state) || !state.draftResult) return;
      try {
        await navigator.clipboard.writeText(state.draftResult.text);
        notice.textContent = "译文已复制。";
      } catch {
        notice.textContent = "请选中并手动复制译文。";
      }
    });
    close.addEventListener("click", () => clearPreview(state));
    placePanel(state);
    return state;
  }

  function setEnabled(next) {
    if (next === enabled) return;
    enabled = next;
    if (context) {
      const state = context;
      state.generation++;
      state.renderEnabled();
      if (!enabled) {
        for (const entry of state.entries.values()) discardTranslation(entry);
        state.entries.clear();
        clearPreview(state);
        updateAutoLanguage(state);
        state.retry.hidden = true;
      }
    }
    schedule();
  }

  function scan() {
    timer = undefined;
    const next = entryPoint();
    if (context && (!next || context.root !== next.root || context.composer !== next.composer || context.key !== next.key)) {
      context.panel.remove();
      for (const entry of context.entries.values()) discardTranslation(entry);
      context = undefined;
    }
    if (!next) return;
    context ??= mount(next);
    const state = context;
    if (!state.panel.isConnected) placePanel(state);
    if (!enabled || document.hidden) return;
    const bodies = messageBodies(state.root);
    for (const [body, entry] of state.entries) {
      if (!bodies.has(body) || entry.text !== textOf(body)) {
        discardTranslation(entry);
        state.entries.delete(body);
      }
    }
    updateAutoLanguage(state);
    const bounds = state.root.getBoundingClientRect();
    for (const body of bodies) {
      if (inFlight >= 2) break;
      if (state.entries.has(body)) continue;
      const rect = body.getBoundingClientRect();
      if (!visible(rect, bounds) || outgoing(body, state.root, rect, bounds)) continue;
      const entry = { text: textOf(body) };
      state.entries.set(body, entry);
      translateIncoming(state, body, entry);
    }
  }

  function schedule() {
    timer ??= setTimeout(scan, 160);
  }

  const observer = new MutationObserver((records) => {
    if (records.some(({ target }) => !(target.nodeType === 1 ? target : target.parentElement)?.closest(MARK))) schedule();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["href", "aria-label", "contenteditable"] });
  document.addEventListener("scroll", schedule, { capture: true, passive: true });
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("popstate", schedule);
  let savedDefault;
  globalThis.fbtPreferences?.observe(({ enabled: next }) => {
    if (next === savedDefault) return;
    savedDefault = next;
    setEnabled(next);
  });
  schedule();
})();
