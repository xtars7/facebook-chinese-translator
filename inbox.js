(() => {
  "use strict";

  const TARGET = "zh-CN";
  const MARK = "[data-mbs-translate-ui]";
  const MAX_TEXT = 2500;
  const WHATSAPP = /^\/latest\/inbox\/wec\/?$/;
  const MESSENGER = /^\/latest\/inbox(?:\/(?:all|messenger))?\/?$/;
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
  const WHATSAPP_EDITOR = '[contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable="false"][role="textbox"], [contenteditable="false"][aria-readonly="true"], textarea';
  const WHATSAPP_REPLY = /\breply\s+(?:on|via|in|using)\s+WhatsApp\b|(?:通过|通過|透過|用|在|使用)\s*WhatsApp\s*[上中内內]?\s*(?:回[复覆復]|回應|发消息|傳送訊息)|(?:responde(?:r)?\s+(?:por|en)|répondre\s+sur|responder\s+(?:no|pelo))\s+WhatsApp\b/i;
  const DIRECTION = '[data-message-direction], [data-is-outgoing]';
  const UNAVAILABLE = '[role="dialog"], dialog, [aria-hidden="true"], [inert]';
  const LOCKED = ':disabled, [readonly], [aria-readonly="true"], [aria-disabled="true"]';
  const EXCLUDED = `a, button, time, svg, [role="button"], [aria-hidden="true"], [contenteditable="true"], ${MARK}`;
  const draftsByThread = new Map();
  let context;
  let manual;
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

  function channelFor(url) {
    if (WHATSAPP.test(url.pathname)) return "WhatsApp";
    const threadType = url.searchParams.get("thread_type");
    if (MESSENGER.test(url.pathname) && (!threadType || threadType === "FB_MESSAGE")) return "Messenger";
  }

  function shown(node) {
    return node.getClientRects().length && getComputedStyle(node).visibility === "visible" &&
      !node.closest(`${UNAVAILABLE}, ${MARK}`);
  }

  function editorLabel(node) {
    return ["aria-placeholder", "placeholder", "data-placeholder", "aria-label"]
      .map(name => node.getAttribute(name) ?? "").join(" ");
  }

  function whatsAppReply(editor) {
    if (WHATSAPP_REPLY.test(editorLabel(editor))) return true;
    // Some composers render the placeholder in a separate sibling of the editor.
    for (let branch = editor, depth = 0; branch.parentElement && depth < 3; branch = branch.parentElement, depth++) {
      const parent = branch.parentElement;
      if (parent.matches('form, [role="main"], body')) break;
      if ([...parent.children].some(node => node !== branch && node.matches('[aria-hidden="true"]') &&
        node.textContent.length < 90 && WHATSAPP_REPLY.test(node.textContent.trim()))) return true;
    }
    return false;
  }

  function immediatelyAbove(history, editor) {
    const list = history.getBoundingClientRect();
    const input = editor.getBoundingClientRect();
    const overlap = Math.min(list.right, input.right) - Math.max(list.left, input.left);
    const panel = context?.panel.getBoundingClientRect();
    const panelHeight = panel && panel.top >= list.bottom - 12 && panel.bottom <= input.top + 12 ? panel.height : 0;
    return list.height >= 64 && overlap >= input.width * 0.6 &&
      list.bottom <= input.top + 12 && input.top - list.bottom - panelHeight < 160;
  }

  function historyAbove(editor) {
    for (let branch = editor; branch.parentElement && !branch.parentElement.matches('body, html');
      branch = branch.parentElement) {
      for (let sibling = branch.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.matches(MARK) || (!immediatelyAbove(sibling, editor) &&
          getComputedStyle(sibling).display !== "contents")) continue;
        const areas = [sibling, ...sibling.querySelectorAll('div, section, article, [role="log"]')];
        const history = areas.find(area => /^(?:auto|scroll)$/.test(getComputedStyle(area).overflowY) &&
          immediatelyAbove(area, editor) && shown(area) && area.querySelector(`[dir], p, [role="listitem"], ${DIRECTION}`));
        if (history) return history;
      }
      if (branch.parentElement.matches('[role="main"], main')) break;
    }
  }

  function whatsAppConversation(roots, selected, key) {
    const histories = roots.filter(node => {
      const label = node.getAttribute("aria-label") ?? "";
      return MESSAGE_NAME.test(label) || (node.matches('[role="log"]') && (selected || /WhatsApp/i.test(label)));
    });
    const editors = [...document.querySelectorAll(WHATSAPP_EDITOR)].filter(shown);
    const reply = editors.find(whatsAppReply);
    const named = histories.find(node => MESSAGE_NAME.test(node.getAttribute("aria-label") ?? "") ||
      /WhatsApp/i.test(node.getAttribute("aria-label") ?? ""));
    // Meta can temporarily remove the composer while keeping the same conversation open.
    const existing = selected && context?.key === key && context.root.isConnected && shown(context.root) ? context.root : null;
    const root = (reply && (histories.find(node => immediatelyAbove(node, reply)) || historyAbove(reply))) ??
      named ?? existing ?? (histories.length === 1 ? histories[0] : undefined);
    if (!root) return {};
    const composer = reply && immediatelyAbove(root, reply) ? reply : editors.find(editor =>
      editor.matches(EDITOR) && immediatelyAbove(root, editor) && !/Instagram|Messenger|Search|搜索|搜尋/i.test(editorLabel(editor)));
    return { root, composer: composer?.matches('[contenteditable="false"]') || composer?.closest(LOCKED) ? undefined : composer };
  }

  function entryPoint(url = new URL(location.href), channel = channelFor(url)) {
    if (!channel) return;
    const whatsapp = channel === "WhatsApp";
    // In the All view the chosen conversation can be reflected in the Messenger filter link.
    const filter = whatsapp ? null : document.querySelector('a[href*="/latest/inbox/messenger"][href*="selected_item_id="]');
    const selected = url.searchParams.get("selected_item_id") ??
      (filter && new URL(filter.href).searchParams.get("selected_item_id")) ?? "";
    const mailbox = whatsapp ? url.searchParams.get("mailbox_id") ?? "" : "";
    const key = `${channel}:${url.searchParams.get("asset_id") ?? ""}:${mailbox}:${selected}`;
    const roots = [...document.querySelectorAll('[aria-label], [role="log"]')].filter(node =>
      (MESSAGE_NAME.test(node.getAttribute("aria-label") ?? "") || (whatsapp && node.matches('[role="log"]'))) && shown(node));
    const { root, composer } = whatsapp ? whatsAppConversation(roots, selected, key) : {
      root: roots[0], composer: roots[0] && [...document.querySelectorAll(EDITOR)].find(node =>
        shown(node) && !node.closest(LOCKED) && !roots[0].contains(node) &&
        (roots[0].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        !/Instagram|WhatsApp/i.test(editorLabel(node)))
    };
    if (!root || (!composer && !whatsapp)) return;
    return { root, composer, channel, key, draftKey: selected ? key : "" };
  }

  function textOf(node) {
    return (node.innerText ?? node.textContent ?? "").replace(/\u200b/g, "").trim();
  }

  function canTranslate(text) {
    return text.length <= MAX_TEXT && /\p{L}/u.test(text);
  }

  function messageBodies({ root, channel }) {
    // Start from rendered text inside the conversation only. Prefer the bubble's
    // directional text container when present so wrapped or formatted text stays together.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const bodies = new Set();
    for (let leaf = walker.nextNode(); leaf; leaf = walker.nextNode()) {
      const parent = leaf.parentElement;
      if (!parent || parent === root || !canTranslate(leaf.data.trim()) || parent.closest(EXCLUDED)) continue;
      if (channel === "WhatsApp" && parent.closest('[role="status"], [role="alert"], [role="separator"], [role="dialog"]')) continue;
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

  function incoming(body, state, rect, bounds) {
    const { root, channel } = state;
    const direction = body.closest(DIRECTION);
    if (direction && root.contains(direction)) {
      const value = direction.getAttribute("data-message-direction") ?? direction.getAttribute("data-is-outgoing");
      if (/^(?:outgoing|sent|true)$/i.test(value)) return false;
      if (/^(?:incoming|received|false)$/i.test(value)) return true;
    }
    // When a sender marker is unavailable, use the alignment of the bubble.
    const leftGap = rect.left - bounds.left;
    const rightGap = bounds.right - rect.right;
    const [leading, trailing] = document.documentElement.dir === "rtl" ? [rightGap, leftGap] : [leftGap, rightGap];
    return channel === "WhatsApp" ? leading < 120 && trailing > leading + 28
      : !(trailing < 80 && leading > trailing + 28);
  }

  async function translate(text, source, target) {
    const response = await chrome.runtime.sendMessage({
      type: "translate-inbox-text", text, source, target, pageUrl: location.href
    });
    if (!response?.result) throw new Error(response?.error ?? "请刷新收件箱后重试。");
    return response.result;
  }

  function live(state, checkComposer = true) {
    const current = entryPoint();
    return context === state && current?.root === state.root &&
      (!checkComposer || current.composer === state.composer) && current.key === state.key;
  }

  function languageName(code) {
    const base = code.split("-")[0].toLowerCase();
    return LANGUAGES.get(code) ?? LANGUAGES.get(base) ?? languageNames.of(code) ?? code;
  }

  const foreignLanguage = code => /^[a-z]{2,3}(?:-[a-z]{2,8})?$/i.test(code ?? "") && !/^zh(?:-|$)/i.test(code);

  function updateAutoLanguage(state) {
    const latest = [...state.entries.values()].reverse().find(entry => foreignLanguage(entry.detected));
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
      if (!enabled || entry.status !== "pending" || !live(state, false) ||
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
      if (enabled && entry.status === "pending" && live(state, false) && state.entries.get(body) === entry) {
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
    if (!composer) return "";
    if (composer instanceof HTMLTextAreaElement) return composer.value.trim();
    const rendered = textOf(composer);
    if (rendered || !composer.matches('[data-lexical-editor="true"]')) return rendered;
    // Meta may update the editor's text runs before its rendered text is ready.
    const paragraphs = [...composer.children];
    if (!paragraphs.every(node => node.matches("p") &&
        [...node.children].every(child => child.matches('br, [data-lexical-text="true"]')))) return "";
    return paragraphs.map(node => node.textContent).join("\n").replace(/\u200b/g, "").trim();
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
    if (!state.composer) {
      state.root.before(state.panel);
      return;
    }
    // Keep the panel outside the editable wrapper and its overlaid placeholder.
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

  function comparableDraft(text) {
    return text.replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n").replace(/\u200b/g, "").trim();
  }

  function finishDraftFill(state) {
    state.draft.value = "";
    rememberDraft(state);
    clearPreview(state);
    state.notice.textContent = "译文已填入发送框，中文草稿已清空。";
  }

  function insertDraft(state, text, before, keepDraftFocus) {
    const { composer, draft } = state;
    try {
      composer.focus();
      if (document.activeElement !== composer || !live(state) || currentDraft(composer) !== before) return false;
      if (composer instanceof HTMLTextAreaElement) {
        composer.select();
      } else {
        const range = document.createRange();
        range.selectNodeContents(composer);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      // The editing command can report failure even if Meta accepted the text.
      document.execCommand("insertText", false, text);
      return true;
    } finally {
      // Keep a held Enter key from reaching Meta's send shortcut.
      if (keepDraftFocus && (document.activeElement === composer || document.activeElement === document.body)) {
        draft.focus({ preventScroll: true });
      }
    }
  }

  async function useDraft(state, keepDraftFocus = false) {
    if (!enabled || !state.composer || !live(state) || !state.draftResult || state.use.disabled) return;
    const result = state.draftResult;
    const { source, text } = result;
    const { composer } = state;
    const current = draftSource(state);
    if (current.text !== source.text || current.field !== source.field) {
      state.notice.textContent = "草稿已更改，请重新翻译。";
      clearPreview(state);
      return;
    }
    const before = currentDraft(composer);
    const expected = comparableDraft(text);
    if (source.field === state.draft && before) {
      if (comparableDraft(before) === expected) {
        finishDraftFill(state);
        return;
      }
      state.notice.textContent = "下方发送框已有内容。可复制译文，或清空下方发送框后再填入。";
      return;
    }
    state.use.disabled = true;
    try {
      if (!insertDraft(state, text, before, keepDraftFocus)) {
        state.notice.textContent = "发送框已变更，可复制译文并手动粘贴。";
        return;
      }
      for (let attempt = 0; attempt < 12; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        if (!enabled || context !== state || state.draftResult !== result) return;
        const conversation = entryPoint();
        if (!conversation) continue;
        if (conversation.root !== state.root || conversation.key !== state.key) return;
        const editor = conversation.composer;
        if (editor && (editor === composer || state.draftKey) && comparableDraft(currentDraft(editor)) === expected) {
          finishDraftFill(state);
          return;
        }
      }
      state.notice.textContent = "无法确认已填入。草稿已保留，可检查下方发送框或复制译文。";
    } catch {
      state.notice.textContent = "无法自动填入，可复制译文并手动粘贴。";
    } finally {
      state.use.disabled = false;
    }
  }

  function mount(next) {
    const whatsapp = next.channel === "WhatsApp";
    const panel = element("section", "", "mbs-translate-panel");
    panel.dataset.mbsTranslateUi = "";
    panel.lang = "zh-CN";
    panel.setAttribute("aria-label", "商务收件箱翻译");
    const header = element("div", "", "mbs-translate-header");
    const title = element("strong", whatsapp ? "WhatsApp 回复翻译" : "回复翻译");
    const toggle = panelButton("", "mbs-translate-toggle");
    header.append(title, toggle);
    const draftLabel = element("label", "中文草稿", "mbs-translate-draft-label");
    const draft = element("textarea", "", "mbs-translate-draft");
    draft.rows = 2;
    draft.maxLength = MAX_TEXT;
    draft.placeholder = "在这里写中文回复…";
    draft.value = draftsByThread.get(next.draftKey) ?? "";
    draftLabel.append(draft);
    const shortcuts = element("small", "回车翻译，再按回车填入。Shift+回车换行。", "mbs-translate-shortcuts");
    shortcuts.id = "mbs-draft-shortcuts";
    draft.setAttribute("aria-describedby", shortcuts.id);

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
    const readOnly = element("div", "发送框暂不可用，译文可复制。", "mbs-translate-notice");
    readOnly.hidden = !!next.composer;
    const preview = element("div", "", "mbs-translate-preview");
    preview.hidden = true;
    const previewTitle = element("strong", "", "mbs-translate-preview-title");
    const previewText = element("div", "", "mbs-translate-preview-text");
    previewText.dir = "auto";
    const previewControls = element("div", "", "mbs-translate-controls");
    const use = panelButton("填入下方发送框", "mbs-translate-primary");
    use.hidden = !next.composer;
    const copy = panelButton("复制译文");
    const close = panelButton("关闭预览");
    previewControls.append(use, copy, close);
    preview.append(previewTitle, previewText, previewControls);
    const replyFields = element("div", "", "mbs-translate-fields");
    replyFields.append(draftLabel, shortcuts, controls, readOnly, preview);
    panel.append(header, replyFields, notice);
    if (whatsapp) {
      panel.classList.add("mbs-whatsapp-reply");
      const open = panelButton("写中文回复");
      const headerActions = element("div", "", "mbs-translate-controls");
      headerActions.append(open, toggle);
      header.append(headerActions);
      replyFields.hidden = !draft.value;
      open.setAttribute("aria-expanded", String(!replyFields.hidden));
      open.addEventListener("click", event => {
        if (!event.isTrusted) return;
        replyFields.hidden = !replyFields.hidden;
        open.setAttribute("aria-expanded", String(!replyFields.hidden));
        open.textContent = replyFields.hidden ? "写中文回复" : "收起草稿";
        if (!replyFields.hidden) draft.focus();
      });
      if (!replyFields.hidden) open.textContent = "收起草稿";
    }

    const state = {
      ...next, panel, draft, notice, preview, previewTitle, previewText, autoOption, language, translateButton, retry, use, readOnly,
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
      if (event.key !== "Enter") return;
      event.stopPropagation();
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.shiftKey ||
          event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (!event.isTrusted || event.repeat || !enabled || state.translateButton.disabled || state.use.disabled) return;
      if (state.draftResult) {
        if (state.composer) useDraft(state, true);
      } else if (state.draft.value.trim()) {
        translateDraft(state);
      }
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

  function mountManual(key) {
    const panel = element("details", "", "mbs-translate-panel mbs-whatsapp-manual");
    panel.dataset.mbsTranslateUi = "";
    panel.lang = "zh-CN";
    const summary = element("summary", "WhatsApp 手动翻译");
    const body = element("div", "", "mbs-whatsapp-manual-body");
    const label = element("label", "要翻译的文字", "mbs-translate-draft-label");
    const input = element("textarea", "", "mbs-translate-draft");
    input.rows = 2;
    input.dir = "auto";
    input.maxLength = MAX_TEXT;
    input.placeholder = "粘贴外语消息，或写一段中文回复…";
    label.append(input);

    const controls = element("div", "", "mbs-translate-controls mbs-translate-actions");
    const languageLabel = element("label", "译成", "mbs-translate-language");
    const language = element("select");
    language.setAttribute("aria-label", "目标语言");
    const follow = new Option("跟随上次来信", "follow");
    follow.disabled = true;
    language.append(new Option("简体中文", TARGET), follow);
    for (const [code, name] of LANGUAGES) language.append(new Option(name, code));
    languageLabel.append(language);
    const run = panelButton("翻译", "mbs-translate-primary");
    controls.append(languageLabel, run);
    const disclosure = element("div", "点「翻译」后，文字会由 Google 处理。", "mbs-translate-notice");
    const status = element("div", "", "mbs-translate-notice");
    status.setAttribute("role", "status");
    const preview = element("div", "", "mbs-translate-preview");
    preview.hidden = true;
    const result = element("div", "", "mbs-translate-preview-text");
    result.dir = "auto";
    const copy = panelButton("复制译文");
    preview.append(result, copy);
    body.append(label, controls, disclosure, status, preview);
    panel.append(summary, body);

    let detected = "";
    let revision = 0;
    const current = () => {
      const url = new URL(location.href);
      return manual?.panel === panel && panel.isConnected && channelFor(url) === "WhatsApp" &&
        (url.searchParams.get("asset_id") ?? "") === key;
    };
    function clear() {
      revision++;
      status.textContent = "";
      result.textContent = "";
      preview.hidden = true;
      run.disabled = false;
    }
    input.addEventListener("input", clear);
    language.addEventListener("change", clear);
    run.addEventListener("click", async e => {
      if (!e.isTrusted || !current()) return;
      clear();
      const text = input.value.trim();
      if (!canTranslate(text)) {
        status.textContent = "请先粘贴消息或输入回复。";
        input.focus();
        return;
      }
      const target = language.value === "follow" ? detected : language.value;
      const version = revision;
      run.disabled = true;
      status.textContent = "正在翻译…";
      try {
        const translated = await translate(text, "auto", target);
        if (!current() || version !== revision) return;
        if (target === TARGET && foreignLanguage(translated.detected)) {
          detected = translated.detected;
          follow.textContent = `跟随上次来信 · ${languageName(detected)}`;
          follow.disabled = false;
        }
        result.textContent = translated.text;
        result.lang = target;
        preview.hidden = false;
        status.textContent = "";
      } catch (error) {
        if (current() && version === revision) status.textContent = error.message;
      } finally {
        if (version === revision) run.disabled = false;
      }
    });
    copy.addEventListener("click", async e => {
      if (!e.isTrusted || !current() || preview.hidden) return;
      try {
        await navigator.clipboard.writeText(result.textContent);
        if (current()) status.textContent = "译文已复制。";
      } catch {
        if (current()) status.textContent = "请选中并手动复制译文。";
      }
    });
    return { panel, key };
  }

  function syncManual(url, channel, hasConversation) {
    const heading = channel === "WhatsApp" && !hasConversation &&
      [...document.querySelectorAll('h1, h2, h3, [role="heading"]')].find(node =>
        node.getClientRects().length && /WhatsApp\s+Business/i.test(node.innerText));
    const host = heading ? heading.parentElement : null;
    const key = url.searchParams.get("asset_id") ?? "";
    if (manual && (!host || manual.key !== key)) {
      manual.panel.remove();
      manual = undefined;
    }
    if (!host) return;
    manual ??= mountManual(key);
    if (manual.panel.parentElement !== host) host.append(manual.panel);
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
    const url = new URL(location.href);
    const channel = channelFor(url);
    const next = entryPoint(url, channel);
    syncManual(url, channel, !!next);
    if (context && (!next || context.root !== next.root || context.key !== next.key ||
      (channel !== "WhatsApp" && !next.draftKey && context.composer !== next.composer))) {
      context.panel.remove();
      for (const entry of context.entries.values()) discardTranslation(entry);
      context = undefined;
    }
    if (!next) return;
    context ??= mount(next);
    const state = context;
    if (state.composer !== next.composer) {
      state.composer = next.composer;
      state.use.hidden = !state.composer;
      state.readOnly.hidden = !!state.composer;
      placePanel(state);
    }
    if (!state.panel.isConnected) placePanel(state);
    if (!enabled || document.hidden) return;
    const bodies = messageBodies(state);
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
      if (!visible(rect, bounds) || !incoming(body, state, rect, bounds)) continue;
      const entry = { text: textOf(body) };
      state.entries.set(body, entry);
      translateIncoming(state, body, entry);
    }
  }

  function schedule() {
    if (context || manual || channelFor(new URL(location.href))) timer ??= setTimeout(scan, 120);
  }

  const observer = new MutationObserver((records) => {
    if (records.some(({ target }) => !(target.nodeType === 1 ? target : target.parentElement)?.closest(MARK))) schedule();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["href", "aria-label", "aria-hidden", "aria-placeholder", "aria-disabled", "aria-readonly",
      "contenteditable", "data-placeholder", "disabled", "hidden", "inert", "placeholder", "readonly", "role"] });
  document.addEventListener("scroll", schedule, { capture: true, passive: true });
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("pageshow", schedule);
  window.navigation?.addEventListener("currententrychange", schedule);
  let savedDefault;
  globalThis.fbtPreferences?.observe(({ enabled: next }) => {
    if (next === savedDefault) return;
    savedDefault = next;
    setEnabled(next);
  });
  schedule();
})();
