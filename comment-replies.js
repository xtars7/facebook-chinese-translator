(() => {
  const ROW = 'article[aria-label], [role="article"][aria-label], [data-comment-id], [data-commentid]';
  const EDITOR = '[role="textbox"][contenteditable="true"], textarea';
  const DIALOG = '[role="dialog"][aria-modal="true"], dialog[open]';
  const ACTION = 'button, [role="button"], a';
  const MENTION = '[data-lexical-text="true"][spellcheck="false"], [data-lexical-decorator="true"][contenteditable="false"]';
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
      REPLY_BUTTON.test((e.getAttribute("aria-label") || e.innerText || "").trim()));
  }

  function cleanText(text) {
    return text.replace(/\u200b/g, "").trim();
  }

  function editorText(editor) {
    return cleanText(editor.value ?? editor.innerText ?? editor.textContent ?? "");
  }

  function leadingMention(editor) {
    if (!editor.matches('[data-lexical-editor="true"]')) return null;
    const block = editor.firstElementChild;
    const mention = block?.matches(MENTION) ? block : block?.firstElementChild;
    if (!mention?.matches(MENTION) || !editorText(mention)) return null;
    const before = document.createRange();
    before.setStart(editor, 0);
    before.setEndBefore(mention);
    return cleanText(before.toString()) ? null : mention;
  }

  function authorMatches(row, mention) {
    const normalize = text => cleanText(text).replace(/^@\s*/, "").replace(/\s+/g, " ");
    const name = normalize(editorText(mention));
    const label = normalize(row.getAttribute("aria-label") ?? "");
    return !!name && label.includes(name) && [...row.querySelectorAll(ACTION)].some(node =>
      node.closest(ROW) === row && normalize(node.innerText ?? node.textContent ?? "") === name);
  }

  function remainingText(editor, mention) {
    const text = editorText(editor);
    const prefix = mention && editorText(mention);
    return prefix && text.startsWith(prefix) ? cleanText(text.slice(prefix.length)) : text;
  }

  function nativeEditorFor(row) {
    for (let area = row, depth = 0; area && depth < 5; area = area.parentElement, depth++) {
      const otherRows = [...area.querySelectorAll(ROW)].filter(other => other !== row);
      const editors = [...area.querySelectorAll(EDITOR)].filter(e =>
        !e.closest("[data-fbt-comment-ui]") && shown(e) &&
        REPLY_EDITOR.test([e.getAttribute("aria-label"), e.getAttribute("aria-placeholder"),
          e.getAttribute("data-placeholder"), e.getAttribute("placeholder")].join(" ")));
      if (!editors.length && !otherRows.length) continue;

      // Meta can share one composer between the parent comment and its replies.
      // A shared composer is ours only when its mention identifies this row.
      const candidates = editors.map(editor => ({ editor, mention: leadingMention(editor) }));
      const matched = candidates.filter(({ mention }) =>
        mention && authorMatches(row, mention) && !otherRows.some(other => authorMatches(other, mention)));
      if (matched.length === 1) return matched[0];
      if (candidates.length === 1 && !otherRows.length) return { editor: candidates[0].editor };

      // Leave other people's unsent drafts in place when a composer has to switch.
      return { blocked: candidates.some(({ editor, mention }) => remainingText(editor, mention)) };
    }
    return {};
  }

  async function openEditor(row, current) {
    const existing = nativeEditorFor(row);
    if (existing.editor || existing.blocked) return existing;
    nativeReplyButton(row)?.click();
    for (let attempt = 0; attempt < 12 && current(); attempt++) {
      const available = nativeEditorFor(row);
      if (available.editor || available.blocked) return available;
      await new Promise(resolve => setTimeout(resolve, 90));
    }
    return {};
  }

  function fillEditor(editor, text, mention) {
    editor.focus();
    if (document.activeElement !== editor || !editor.isConnected ||
        (mention && leadingMention(editor) !== mention) || remainingText(editor, mention)) {
      return false;
    }
    const prefix = mention && editorText(mention);
    let insertion = text;
    let originalEditability;
    let locked = false;
    try {
      if (editor instanceof HTMLTextAreaElement) {
        editor.select();
      } else {
        const range = document.createRange();
        if (mention) {
          const tail = mention.parentElement.lastChild;
          const trailingText = tail === mention ? null : tail instanceof Element &&
            tail.matches('[data-lexical-text="true"]:not([contenteditable="false"])') ? tail.lastChild : tail;
          const hasTrailingText = trailingText?.nodeType === Node.TEXT_NODE;
          if (hasTrailingText) {
            range.setStart(trailingText, trailingText.length);
          } else {
            // Make Chrome keep a caret after the mention if there's no editable text after it.
            originalEditability = mention.getAttribute("contenteditable");
            mention.setAttribute("contenteditable", "false");
            locked = true;
            range.setStartAfter(mention);
          }
          range.collapse(true);
          const beforeCaret = (hasTrailingText ? trailingText : mention).textContent.replace(/\u200b/g, "");
          if (!/\s$/u.test(beforeCaret)) insertion = " " + text;
        } else {
          range.selectNodeContents(editor);
        }
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      document.execCommand("insertText", false, insertion);
    } finally {
      if (locked) {
        if (originalEditability === null) mention.removeAttribute("contenteditable");
        else mention.setAttribute("contenteditable", originalEditability);
      }
    }
    if (!mention) return editorText(editor) === text.trim();
    const preserved = leadingMention(editor);
    return !!preserved && editorText(preserved) === prefix && remainingText(editor, preserved) === text.trim();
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
          mountCard({ ...context, ui, isCurrent, resolveEditor: () => ({ editor: messageEditor(dialog) }) });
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
        const { editor, mention, blocked } = await resolveEditor(() => active() && version === revision);
        if (!active() || version !== revision) return;
        if (blocked || (editor && remainingText(editor, mention))) {
          status.textContent = reply ? "这条评论的回复框已有内容，可以复制译文后手动粘贴。"
            : "发送框已有内容，可以复制译文后手动粘贴。";
        } else if (editor && fillEditor(editor, readyText, mention)) {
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
