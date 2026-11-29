(() => {
  const ROW = 'article[aria-label], [role="article"][aria-label], [data-comment-id], [data-commentid]';
  const EDITOR = '[role="textbox"][contenteditable="true"], textarea';
  const DIALOG = '[role="dialog"][aria-modal="true"], dialog[open]';
  const ACTION = 'button, [role="button"], a';
  const REPLY_BUTTON = /^(?:回复|回覆|回復|reply|responder|répondre)$/i;
  const REPLY_EDITOR = /回复|回覆|回復|reply|respond|répond/i;
  const MESSAGE_BUTTON = /^(?:发消息|发送消息|發訊息|傳送訊息|發送訊息|私信|私訊|message|send(?: a)? message|enviar mensaje|enviar mensagem|envoyer un message|nachricht senden|kirim pesan)$/i;
  const MESSAGE_EDITOR = /消息|訊息|私信|私訊|message|mensaje|mensagem|nachricht|pesan/i;
  const LANGUAGE = /^[a-z]{2,3}(?:-[a-z]{2,8})?$/i;
  const LANGUAGES = [
    "en", "fr", "ar", "pt", "es", "sw", "ha", "yo", "ig", "wo", "ln", "am", "so", "om",
    "ti", "rw", "zu", "xh", "af", "ak", "bm", "ff", "de", "it", "ru", "fa", "sq", "ur", "bn",
    "id", "ms", "km", "vi", "th", "hi", "tr", "uk", "zh-CN"
  ];
  const displayNames = new Intl.DisplayNames(["zh-CN"], { type: "language", fallback: "none" });

  function languageName(code) {
    return displayNames.of(code) ?? code;
  }

  function make(tag, text, style) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (style) el.className = style;
    return el;
  }

  function button(text, style) {
    const el = make("button", text, style);
    el.type = "button";
    return el;
  }

  function nativeReplyButton(row) {
    return [...row.querySelectorAll(ACTION)].find(e =>
      e.closest(ROW) === row && e.getClientRects().length &&
      REPLY_BUTTON.test((e.getAttribute("aria-label") || e.innerText).trim()));
  }

  function nativeEditorFor(row) {
    for (let area = row, depth = 0; area && depth < 5; area = area.parentElement, depth++) {
      // Stop at the first branch that also contains another comment. Its editor
      // could be for that comment instead of the one the user selected.
      if ([...area.querySelectorAll(ROW)].some(other => other !== row)) return null;
      const editors = [...area.querySelectorAll(EDITOR)].filter(e =>
        !e.closest("[data-fbt-comment-ui]") && e.getClientRects().length &&
        REPLY_EDITOR.test([e.getAttribute("aria-label"), e.getAttribute("aria-placeholder"),
          e.getAttribute("data-placeholder"), e.getAttribute("placeholder")].join(" ")));
      if (editors.length) return editors.length === 1 ? editors[0] : null;
    }
    return null;
  }

  async function openEditor(row, current) {
    const existing = nativeEditorFor(row);
    if (existing) return existing;
    nativeReplyButton(row)?.click();
    for (let attempt = 0; attempt < 12 && current(); attempt++) {
      const editor = nativeEditorFor(row);
      if (editor) return editor;
      await new Promise(resolve => setTimeout(resolve, 90));
    }
    return null;
  }

  function editorText(editor) {
    return (editor.value ?? editor.innerText).replace(/\u200b/g, "").trim();
  }

  function fillEditor(editor, text) {
    editor.focus();
    if (editor instanceof HTMLTextAreaElement) {
      editor.select();
    } else {
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    document.execCommand("insertText", false, text);
    return editorText(editor) === text.trim();
  }

  function shown(element) {
    return element.isConnected && element.getClientRects().length &&
      !element.closest('[hidden], [aria-hidden="true"]') && getComputedStyle(element).visibility === "visible";
  }

  function messageButton(element) {
    return MESSAGE_BUTTON.test((element.getAttribute("aria-label") || element.innerText || "").trim());
  }

  function messageEditor(dialog) {
    const editors = [...dialog.querySelectorAll(EDITOR)].filter(e =>
      shown(e) && !e.closest("[data-fbt-comment-ui]") && e.closest(DIALOG) === dialog &&
      MESSAGE_EDITOR.test([e.getAttribute("aria-label"), e.getAttribute("aria-placeholder"),
        e.getAttribute("data-placeholder"), e.getAttribute("placeholder")].join(" ")));
    return editors.length === 1 ? editors[0] : null;
  }

  function placeMessageDraft(editor, ui) {
    const anchor = editor.parentElement?.matches("span") ? editor.parentElement : editor;
    anchor.before(ui);
  }

  function watchMessages(getContext) {
    let version = 0;
    let closeDraft;
    document.addEventListener("click", async e => {
      if (!e.isTrusted || !(e.target instanceof Element)) return;
      const button = e.target.closest(ACTION);
      if (!button || button.closest(DIALOG) || !messageButton(button)) return;
      const context = getContext(button);
      if (!context) return;

      const request = ++version;
      closeDraft?.();
      const previouslyOpen = new Set([...document.querySelectorAll(DIALOG)].filter(shown));
      const current = () => request === version && context.isCurrent();
      for (let attempt = 0; attempt < 60 && current(); attempt++) {
        const candidates = [...document.querySelectorAll(DIALOG)]
          .filter(dialog => !previouslyOpen.has(dialog) && shown(dialog));
        const dialog = candidates.length === 1 ? candidates[0] : null;
        const editor = dialog && messageEditor(dialog);
        if (editor && [...dialog.querySelectorAll(ACTION)].some(messageButton)) {
          const title = () => dialog.querySelector('h1,h2,h3,[role="heading"]')?.textContent.trim();
          const originalTitle = title();
          const isCurrent = () => current() && dialog.matches(DIALOG) && shown(dialog) && title() === originalTitle;
          const ui = make("div", "", "fbt-comment-reply fbt-message-draft");
          ui.dataset.fbtCommentUi = "";
          placeMessageDraft(editor, ui);
          mountCard({ ...context, ui, isCurrent, resolveEditor: () => messageEditor(dialog) });
          const observer = new MutationObserver(() => {
            if (!isCurrent()) {
              dispose();
            } else if (!ui.isConnected) {
              const next = messageEditor(dialog);
              if (next) placeMessageDraft(next, ui);
            }
          });
          function dispose() {
            observer.disconnect();
            ui.remove();
            if (closeDraft === dispose) closeDraft = undefined;
          }
          closeDraft = dispose;
          observer.observe(document.body, {
            childList: true, subtree: true, attributes: true,
            attributeFilter: ["hidden", "aria-hidden", "aria-modal", "style"]
          });
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }, true);
  }

  function attach({ row, detected, translate, isCurrent }) {
    if (!row.matches(ROW) || !LANGUAGE.test(detected ?? "") ||
        /^zh(?:-|$)/i.test(detected) || !nativeReplyButton(row)) return null;

    const ui = make("div", "", "fbt-comment-reply");
    ui.dataset.fbtCommentUi = "";
    const open = button(`用${languageName(detected)}回复`, "fbt-reply-open");
    open.setAttribute("aria-expanded", "false");
    ui.append(open);
    row.after(ui);

    let toggleCard;
    open.addEventListener("click", e => {
      if (!e.isTrusted || !isCurrent()) return;
      toggleCard ??= mountCard({
        ui, open, detected, translate, isCurrent,
        resolveEditor: current => openEditor(row, current)
      });
      toggleCard();
    });
    return ui;
  }

  function mountCard({ ui, open, detected, detectLanguage, translate, isCurrent, resolveEditor }) {
    const reply = !!open;
    const card = make("section", "", "fbt-reply-card");
    card.setAttribute("aria-label", reply ? "翻译这条评论的回复" : "私信草稿翻译");
    card.hidden = reply;
    const label = make("label", reply ? "中文回复" : "中文草稿", "fbt-reply-label");
    const draft = make("textarea");
    draft.placeholder = reply ? "在这里写给这条评论的中文回复…" : "在这里写中文私信…";
    draft.maxLength = 2500;
    draft.rows = 2;
    label.append(draft);
    const controls = make("div", "", "fbt-comment-actions");
    const languageLabel = make("label", "译成", "fbt-reply-language");
    const language = make("select");
    language.setAttribute("aria-label", reply ? "这条评论的回复语言" : "私信翻译语言");
    const auto = reply ? null : new Option("跟随评论 · 识别中", "");
    if (auto) language.append(auto);
    for (const code of new Set(detected ? [detected, ...LANGUAGES] : LANGUAGES)) {
      language.append(new Option(languageName(code), code));
    }
    languageLabel.append(language);
    const run = button(reply ? "翻译回复" : "翻译草稿", "fbt-comment-primary");
    controls.append(languageLabel, run);
    const preview = make("div", "", "fbt-reply-preview");
    preview.hidden = true;
    const result = make("div", "", "fbt-comment-result");
    result.dir = "auto";
    const fill = button(reply ? "填入这条评论的回复框" : "填入发送框", "fbt-comment-primary");
    const copy = button("复制译文");
    const previewControls = make("div", "", "fbt-comment-actions");
    previewControls.append(fill, copy);
    preview.append(result, previewControls);
    const status = make("p", "", "fbt-reply-status");
    status.setAttribute("role", "status");
    card.append(label, controls, preview, status);
    ui.append(card);

    let revision = 0;
    let readyText = "";
    let automaticLanguage = "";
    const active = () => ui.isConnected && isCurrent() && !card.hidden;
    function clear() {
      revision++;
      readyText = "";
      result.textContent = "";
      status.textContent = "";
      preview.hidden = true;
    }
    function show(opened) {
      card.hidden = !opened;
      open.setAttribute("aria-expanded", String(opened));
      if (opened) draft.focus();
    }
    if (reply) {
      const close = button("关闭");
      close.addEventListener("click", e => { if (e.isTrusted) show(false); });
      controls.append(close);
    } else {
      const updateDetected = code => {
        if (!active()) return;
        if (LANGUAGE.test(code ?? "")) automaticLanguage = code;
        auto.textContent = automaticLanguage ? `跟随评论 · ${languageName(automaticLanguage)}` : "请选择目标语言";
        if (!language.value) clear();
      };
      detectLanguage().then(updateDetected).catch(() => updateDetected(""));
    }
    draft.addEventListener("input", clear);
    language.addEventListener("change", clear);
    draft.addEventListener("keydown", e => {
      if (e.key === "Enter") e.stopPropagation();
    });
    run.addEventListener("click", async e => {
      if (!e.isTrusted || !active()) return;
      clear();
      const text = draft.value.trim();
      if (!text) {
        status.textContent = reply ? "请先写中文回复。" : "请先写中文草稿。";
        draft.focus();
        return;
      }
      const target = language.value || automaticLanguage;
      if (!target) {
        status.textContent = "请选择目标语言。";
        language.focus();
        return;
      }
      const version = revision;
      run.disabled = true;
      status.textContent = reply ? "正在翻译回复…" : "正在翻译草稿…";
      try {
        const translated = await translate(text, target);
        if (!active() || revision !== version) return;
        readyText = translated.text;
        result.textContent = readyText;
        result.lang = target;
        status.textContent = "";
        preview.hidden = false;
      } catch (error) {
        if (active() && revision === version) status.textContent = error.message;
      } finally {
        run.disabled = false;
      }
    });
    fill.addEventListener("click", async e => {
      if (!e.isTrusted || !active() || !readyText) return;
      const version = revision;
      fill.disabled = true;
      try {
        const editor = await resolveEditor(() => active() && version === revision);
        if (!active() || version !== revision) return;
        if (editor && editorText(editor)) {
          status.textContent = reply ? "这条评论的回复框已有内容，可以复制译文后手动粘贴。"
            : "发送框已有内容，可以复制译文后手动粘贴。";
        } else if (editor && fillEditor(editor, readyText)) {
          draft.value = "";
          clear();
          if (reply) show(false);
          else status.textContent = "已填入发送框。";
        } else {
          status.textContent = "无法填入，可以复制译文后手动粘贴。";
        }
      } catch {
        if (active()) status.textContent = "无法填入，可以复制译文后手动粘贴。";
      } finally {
        fill.disabled = false;
      }
    });
    copy.addEventListener("click", async e => {
      if (!e.isTrusted || !active() || !readyText) return;
      try {
        await navigator.clipboard.writeText(readyText);
        status.textContent = "已复制译文。";
      } catch {
        status.textContent = "可以选中译文手动复制。";
      }
    });
    return reply ? () => show(card.hidden) : undefined;
  }

  globalThis.fbtCommentReply = { attach, watchMessages };
})();
