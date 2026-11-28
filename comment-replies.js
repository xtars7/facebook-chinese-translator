(() => {
  const ROW = 'article[aria-label], [role="article"][aria-label], [data-comment-id], [data-commentid]';
  const EDITOR = '[role="textbox"][contenteditable="true"], textarea';
  const REPLY_BUTTON = /^(?:回复|回覆|回復|reply|responder|répondre)$/i;
  const REPLY_EDITOR = /回复|回覆|回復|reply|respond|répond/i;
  const LANGUAGE = /^[a-z]{2,3}(?:-[a-z]{2,8})?$/i;
  const LANGUAGES = [
    "en", "fr", "ar", "pt", "es", "sw", "ha", "yo", "ig", "wo", "ln", "am", "so", "om",
    "ti", "rw", "zu", "xh", "af", "ak", "bm", "ff", "de", "it", "ru", "fa", "sq", "ur", "bn"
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
    return [...row.querySelectorAll('button, [role="button"], a')].find(e =>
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
      toggleCard ??= mountCard({ ui, open, row, detected, translate, isCurrent });
      toggleCard();
    });
    return ui;
  }

  function mountCard({ ui, open, row, detected, translate, isCurrent }) {
    const card = make("section", "", "fbt-reply-card");
    card.setAttribute("aria-label", "翻译这条评论的回复");
    card.hidden = true;
    const label = make("label", "中文回复", "fbt-reply-label");
    const draft = make("textarea");
    draft.placeholder = "在这里写给这条评论的中文回复…";
    draft.maxLength = 2500;
    draft.rows = 2;
    label.append(draft);
    const controls = make("div", "", "fbt-comment-actions");
    const languageLabel = make("label", "译成", "fbt-reply-language");
    const language = make("select");
    language.setAttribute("aria-label", "这条评论的回复语言");
    for (const code of new Set([detected, ...LANGUAGES])) {
      language.append(new Option(languageName(code), code));
    }
    languageLabel.append(language);
    const run = button("翻译回复", "fbt-comment-primary");
    const close = button("关闭");
    controls.append(languageLabel, run, close);
    const preview = make("div", "", "fbt-reply-preview");
    preview.hidden = true;
    const result = make("div", "", "fbt-comment-result");
    result.dir = "auto";
    const fill = button("填入这条评论的回复框", "fbt-comment-primary");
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
    close.addEventListener("click", e => {
      if (e.isTrusted) show(false);
    });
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
        status.textContent = "请先写中文回复。";
        draft.focus();
        return;
      }
      const version = revision;
      run.disabled = true;
      status.textContent = "正在翻译回复…";
      try {
        const translated = await translate(text, language.value);
        if (!active() || revision !== version) return;
        readyText = translated.text;
        result.textContent = readyText;
        result.lang = language.value;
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
        const editor = await openEditor(row, () => active() && version === revision);
        if (!active() || version !== revision) return;
        if (editor && editorText(editor)) {
          status.textContent = "这条评论的回复框已有内容，可以复制译文后手动粘贴。";
        } else if (editor && fillEditor(editor, readyText)) {
          draft.value = "";
          clear();
          show(false);
        } else {
          status.textContent = "无法定位这条评论的回复框，可以复制译文后手动粘贴。";
        }
      } catch {
        if (active()) status.textContent = "无法填入回复框，可以复制译文后手动粘贴。";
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
    return () => show(card.hidden);
  }

  globalThis.fbtCommentReply = { attach };
})();
