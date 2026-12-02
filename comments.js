(() => {
  "use strict";

  if (globalThis.facebookCommentTools) {
    return false;
  }
  const origin = new URL(location.href).origin;
  const suite = origin === "https://business.facebook.com";
  const pageKey = suite ? globalThis.facebookSuiteCommentsKey : globalThis.facebookVideoKey;
  if (!suite && !["https://www.facebook.com", "https://facebook.com"].includes(origin)) return false;

  const ARTICLE = 'article, [role="article"], [data-commentid], [data-comment-id]';
  const PERMALINK = 'a[href*="comment_id="], a[href*="/comment/"]';
  const TRANSLATED = "[data-fbt-comment-ui]";
  const EXCLUDED = `button, [role="button"], input, textarea, [contenteditable="true"], [aria-hidden="true"], ${TRANSLATED}`;
  const BODY = 'div[dir], [data-testid="comment-body"], [data-testid="comment-text"], p[dir]';
  const EDITOR = '[contenteditable="true"], textarea';
  const DIALOG = '[role="dialog"], dialog';
  const SCROLLABLE = /^(auto|scroll)$/;
  const COMMENT_LABEL = /^(?:commenter|replier|评论者|評論者|留言者|回复者|回覆者)[:：]|^(?:comment|reply) (?:by|from)\b|(?:的评论|的評論|的留言|的回复|的回覆)$|^(?:comentario de|respuesta de|commentaire de|réponse de|comentário de|resposta de)\b/i;
  const PANEL_LABEL = /^(?:评论|評論|留言|评论区|留言區|comments?|comentarios?|commentaires?|comentários?)$/i;
  const EDITOR_LABEL = /评论|評論|留言|回覆|写回复|write a reply|comment|comentario|comentário/i;
  const entries = new Map();
  let currentKey = pageKey(location.href);
  let manualOpened = false;
  let automatic = false;
  let paused = false;
  let manualRunning = false;
  let running = false;
  let timer;
  let requests = 0;
  let selectionVersion = 0;

  function make(tag, text, className) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (className) e.className = className;
    return e;
  }

  function button(text, className) {
    const e = make("button", text, className);
    e.type = "button";
    return e;
  }

  function visible(e, bounds) {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 &&
      r.bottom > Math.max(0, bounds?.top ?? 0) && r.top < Math.min(innerHeight, bounds?.bottom ?? innerHeight) &&
      r.right > Math.max(0, bounds?.left ?? 0) && r.left < Math.min(innerWidth, bounds?.right ?? innerWidth) &&
      getComputedStyle(e).visibility === "visible";
  }

  function rendered(e) {
    return e.getClientRects().length && getComputedStyle(e).visibility === "visible";
  }

  function visibleComment(e, panel) {
    if (!visible(e, panel.getBoundingClientRect())) return false;
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/^(auto|scroll|hidden|clip)$/.test(getComputedStyle(p).overflowY) &&
          !visible(e, p.getBoundingClientRect())) return false;
    }
    return true;
  }

  function isEditor(e) {
    return EDITOR_LABEL.test([e.getAttribute("aria-label"), e.getAttribute("aria-placeholder"),
      e.getAttribute("data-placeholder"), e.getAttribute("placeholder")].join(" ")) && !e.closest(TRANSLATED);
  }

  function declaredComment(e) {
    return e.hasAttribute("data-commentid") || e.hasAttribute("data-comment-id") ||
      COMMENT_LABEL.test(e.getAttribute("aria-label") ?? "");
  }

  function commentPanel() {
    const editors = [...document.querySelectorAll('[role="textbox"], [contenteditable="true"]')]
      .filter(e => isEditor(e) && rendered(e));
    for (const title of document.querySelectorAll('h1, h2, h3, [role="heading"], [role="region"][aria-label]')) {
      if (!rendered(title) || !PANEL_LABEL.test((title.getAttribute("aria-label") ?? title.innerText).trim())) continue;
      for (let p = title, level = 0; p && level < 5; p = p.parentElement, level++) {
        if (editors.some(e => p.contains(e)) && visible(p)) return p;
      }
    }
    for (const editor of editors) {
      for (let p = editor.parentElement, level = 0; p && level < 11; p = p.parentElement, level++) {
        if (p.matches('body, [role="main"], [role="feed"], [role="banner"]')) break;
        if (visible(p) && ([...p.querySelectorAll(ARTICLE)].some(declaredComment) || p.querySelector(PERMALINK))) return p;
      }
    }
    return null;
  }

  function suiteCommentLayout() {
    const markers = [...document.querySelectorAll(`${ARTICLE}, ${PERMALINK}`)].filter(e =>
      (declaredComment(e) || e.matches(PERMALINK)) && rendered(e) &&
      !e.closest(`${DIALOG}, [aria-hidden="true"], ${TRANSLATED}`));
    if (!markers.length) return null;

    const editors = [...document.querySelectorAll(EDITOR)].filter(e =>
      isEditor(e) && rendered(e) && !e.closest(`${ARTICLE}, ${DIALOG}, [aria-hidden="true"]`));
    for (const editor of editors) {
      // Find where the comment list and the separate composer meet. Prefer the
      // top of the post's column when this view has one.
      for (let composer = editor; composer.parentElement && composer.parentElement !== document.body;
        composer = composer.parentElement) {
        const panel = composer.parentElement;
        const list = [...panel.children].find(child => child !== composer && markers.some(row => child.contains(row)));
        if (!list || !visible(panel)) continue;
        for (let anchor = panel, depth = 0; anchor.parentElement && depth < 4;
          anchor = anchor.parentElement, depth++) {
          const column = anchor.parentElement;
          const style = getComputedStyle(column);
          if (style.display === "flex" && style.flexDirection === "column" && visible(column)) {
            return { anchor, panel };
          }
        }
        return { anchor: list, panel };
      }
    }

    // A read-only post or a composer that is still loading can still show comments.
    let post;
    const seen = new Set();
    for (const marker of markers) {
      const row = marker.closest(ARTICLE) ?? marker;
      for (let node = row.parentElement; node && !node.matches('body, [role="main"]') && !seen.has(node);
        node = node.parentElement) {
        seen.add(node);
        if (!visible(node)) continue;
        if (SCROLLABLE.test(getComputedStyle(node).overflowY)) return { anchor: node, panel: node };
        if (!post && ((node.matches(ARTICLE) && !declaredComment(node)) || node.matches('section, [role="region"]'))) {
          post = node;
        }
      }
    }
    return post ? { anchor: post, panel: post } : null;
  }

  function bodyText(e) {
    return e.innerText.trim().replace(/\s*(?:See more|Ver más|Voir plus|Ver mais|查看全文|查看更多|顯示更多|显示更多)\s*$/i, "");
  }

  function hasLanguageText(text) {
    return text.length <= 2500 && /\p{L}/u.test(text) &&
      !/^https?:\/\/\S+$/i.test(text);
  }

  function eligible(text) {
    return hasLanguageText(text) &&
      !(/\p{Script=Han}/u.test(text) && !/\p{L}/u.test(text.replace(/\p{Script=Han}/gu, "")));
  }

  function commentBody(row, ownLink, accepts = eligible) {
    const candidates = [...row.querySelectorAll(BODY)].filter(e =>
      !e.closest(`a, ${EXCLUDED}`) && !e.querySelector(`[contenteditable], ${ARTICLE}, ${PERMALINK}`) &&
      (ownLink ? !e.contains(ownLink) : e.closest(ARTICLE) === row) && accepts(bodyText(e)));
    const leaf = candidates.find(e => !candidates.some(n => n !== e && e.contains(n)));
    if (leaf || ownLink) return leaf;
    // Some comment body variants put directionality on a span instead of a block.
    return [...row.querySelectorAll('span[dir="auto"]')].find(e =>
      !e.closest(`a, ${EXCLUDED}`) && e.closest(ARTICLE) === row && accepts(bodyText(e)));
  }

  function candidates(panel) {
    const result = new Set();
    for (const row of panel.querySelectorAll(ARTICLE)) {
      if (!declaredComment(row)) continue;
      const body = commentBody(row);
      if (body) result.add(body);
    }
    for (const link of panel.querySelectorAll(PERMALINK)) {
      for (let row = link.parentElement, level = 0; row && row !== panel && level < 7; row = row.parentElement, level++) {
        if (row.querySelectorAll(PERMALINK).length !== 1) break;
        const body = commentBody(row, link);
        if (body) {
          if (![...result].some(e => e.contains(body) || body.contains(e))) result.add(body);
          break;
        }
      }
    }
    return result;
  }

  async function translate(text, target) {
    const result = await chrome.runtime.sendMessage({
      type: target ? "translate-facebook-comment-reply" : "translate-facebook-comment",
      text, target, pageUrl: location.href
    });
    if (!result?.result) throw new Error(result?.error || "请重新打开评论翻译后重试。");
    return result.result;
  }

  function removeEntry(entry) {
    entry.label?.remove();
    entry.reply?.remove();
  }

  const panelRequested = () => suite || manualOpened || automatic;

  function setRunning(next) {
    const stopped = running && !next;
    running = next;
    const label = running ? "暂停评论翻译"
      : paused ? "继续评论翻译"
      : suite ? "开启评论自动翻译" : "翻译可见评论";
    if (toggle.textContent !== label) toggle.textContent = label;
    toggle.setAttribute("aria-pressed", String(running));
    if (stopped) {
      for (const [body, entry] of entries) {
        if (!entry.label && !entry.reply) entries.delete(body);
      }
      retry.hidden = true;
    }
  }

  function reset() {
    setRunning(false);
    manualRunning = false;
    selectionVersion++;
    for (const entry of entries.values()) removeEntry(entry);
    entries.clear();
    manual.hidden = true;
    manual.textContent = "";
    retry.hidden = true;
  }

  async function translateBody(body, entry) {
    requests++;
    try {
      entry.translation ??= translate(entry.text);
      const { text: translated, detected } = await entry.translation;
      if (!panelRequested() || !running || currentKey !== pageKey(location.href) ||
          entries.get(body) !== entry || !body.isConnected || bodyText(body) !== entry.text) return;
      if (translated !== entry.text) {
        entry.label = make(body.tagName === "SPAN" ? "span" : "div", translated, "fbt-comment-result");
        entry.label.dataset.fbtCommentUi = "";
        entry.label.lang = "zh-CN";
        body.after(entry.label);
      }
      const row = body.closest(ARTICLE);
      if (suite && row && declaredComment(row)) {
        entry.reply = globalThis.fbtCommentReply.attach({
          row,
          detected,
          translate,
          isCurrent: () => panelRequested() && currentKey === pageKey(location.href) && body.isConnected &&
            entries.get(body) === entry && bodyText(body) === entry.text
        });
      }
    } catch (error) {
      if (entries.get(body) === entry) entry.error = error.message;
    } finally {
      requests--;
      schedule();
    }
  }

  function setStatus(text) {
    if (status.textContent !== text) status.textContent = text;
  }

  function scan() {
    timer = undefined;
    const key = pageKey(location.href);
    if (key !== currentKey) {
      reset();
      currentKey = key;
    }
    if (!key || !panelRequested()) {
      reset();
      ui.remove();
      return;
    }
    const layout = suite ? suiteCommentLayout() : null;
    const panel = suite ? layout?.panel : commentPanel();
    if (suite) {
      if (!layout) {
        ui.remove();
        return;
      }
      if (ui.nextElementSibling !== layout.anchor) layout.anchor.before(ui);
    } else {
      if (!panel && !manualOpened) {
        ui.remove();
        return;
      }
      const host = panel ?? document.body;
      if (ui.parentElement !== host) host.prepend(ui);
      ui.classList.toggle("fbt-comment-floating", !panel);
    }
    selectButton.disabled = toggle.disabled = !panel;
    if (!panel) {
      setStatus("请先展开视频的评论区。");
      return;
    }
    setRunning(automatic ? !paused : manualRunning);
    if (!running) {
      setStatus(paused ? "此标签页已暂停自动翻译。" : suite
        ? "开启一次，刷新或切换帖子后会继续翻译。待翻译的评论会由 Google 处理。"
        : "所翻译的评论文字会由 Google 处理。");
      return;
    }
    if (document.hidden) return;
    const found = candidates(panel);
    for (const [body, entry] of entries) {
      if (!found.has(body) || entry.text !== bodyText(body)) {
        removeEntry(entry);
        entries.delete(body);
      }
    }
    const displayed = [...found].filter(body => visibleComment(body, panel));
    for (const body of displayed) {
      if (requests >= 2) break;
      if (entries.has(body)) continue;
      const entry = { text: bodyText(body) };
      entries.set(body, entry);
      translateBody(body, entry);
    }
    const error = [...entries.values()].find(entry => entry.error)?.error;
    retry.hidden = !error;
    const emptyMessage = found.size
      ? "滚动到评论处，屏幕里出现的外语评论会自动翻译。"
      : "当前没有可见的外语文字评论。也可以选中评论文字单独翻译。";
    setStatus(error ?? (requests ? "正在翻译可见评论…" : displayed.length
      ? "继续滚动或展开回复，新的可见评论会接着翻译。"
      : emptyMessage));
  }

  function schedule() {
    if (currentKey || (panelRequested() && pageKey(location.href))) timer ??= setTimeout(scan, suite ? 80 : 160);
  }

  const ui = make("section", "", suite ? "fbt-comment-tools fbt-comment-suite" : "fbt-comment-tools");
  ui.dataset.fbtCommentUi = "";
  ui.lang = "zh-CN";
  const title = suite ? "Facebook 评论翻译" : "视频评论翻译";
  ui.setAttribute("aria-label", title);
  const header = make("div", "", "fbt-comment-header");
  const close = button("关闭");
  header.append(make("strong", title));
  if (!suite) header.append(close);
  const controls = make("div", "", "fbt-comment-actions");
  const toggle = button(suite ? "开启评论自动翻译" : "翻译可见评论", "fbt-comment-primary");
  toggle.setAttribute("aria-pressed", "false");
  const selectButton = button("翻译选中文本");
  const retry = button("重试");
  retry.hidden = true;
  controls.append(toggle, selectButton, retry);
  const status = make("p");
  status.setAttribute("role", "status");
  const manual = make("div", "", "fbt-comment-result");
  manual.hidden = true;
  manual.setAttribute("aria-live", "polite");
  ui.append(header, controls, status, manual);

  close.addEventListener("click", e => {
    if (!e.isTrusted) return;
    manualOpened = false;
    retry.hidden = true;
    reset();
    ui.remove();
  });
  toggle.addEventListener("click", async e => {
    if (!e.isTrusted) return;
    if (suite && !automatic) {
      try {
        await chrome.storage.local.set({ [globalThis.fbtPreferences.SUITE_COMMENTS]: true });
      } catch {
        setStatus("未能保存自动翻译设置，请再试一次。");
      }
      return;
    }
    if (automatic) paused = running;
    else manualRunning = !running;
    setRunning(!running);
    schedule();
  });
  retry.addEventListener("click", e => {
    if (!e.isTrusted) return;
    for (const [body, entry] of entries) if (entry.error) entries.delete(body);
    schedule();
  });
  selectButton.addEventListener("mousedown", e => e.preventDefault());
  selectButton.addEventListener("click", async e => {
    if (!e.isTrusted) return;
    const version = ++selectionVersion;
    const selected = window.getSelection();
    const panel = suite ? suiteCommentLayout()?.panel : commentPanel();
    const text = selected?.toString().trim() ?? "";
    manual.hidden = false;
    if (!eligible(text) || !panel || !panel.contains(selected?.anchorNode) || !panel.contains(selected?.focusNode) ||
        [selected.anchorNode, selected.focusNode].some(n => (n.nodeType === 1 ? n : n.parentElement).closest(EXCLUDED))) {
      manual.textContent = "请先选中评论区里的一段外语文字。";
      return;
    }
    manual.textContent = "正在翻译选中文字…";
    try {
      const result = await translate(text);
      if (version === selectionVersion && currentKey === pageKey(location.href)) manual.textContent = result.text;
    } catch (error) {
      if (version === selectionVersion) manual.textContent = error.message;
    }
  });

  const observer = new MutationObserver(records => {
    if (!currentKey && !(panelRequested() && pageKey(location.href))) return;
    if (records.some(r => !(r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest(TRANSLATED))) schedule();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: suite ? ["aria-label", "aria-expanded", "aria-hidden", "aria-placeholder", "class",
      "contenteditable", "data-comment-id", "data-commentid", "data-placeholder", "dir", "hidden", "href",
      "placeholder", "role", "style"] : ["aria-label", "aria-expanded", "dir", "href"] });
  document.addEventListener("scroll", schedule, { capture: true, passive: true });
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("focus", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("pageshow", schedule);
  window.navigation?.addEventListener("currententrychange", schedule);

  globalThis.facebookCommentTools = () => {
    manualOpened = true;
    schedule();
  };
  if (suite) {
    globalThis.fbtCommentReply.watchMessages(button => {
      const key = pageKey(location.href);
      const row = button.closest(ARTICLE);
      if (!key || !row || !declaredComment(row)) return null;

      const body = commentBody(row, undefined, hasLanguageText);
      const text = body ? bodyText(body) : "";
      const entry = entries.get(body);
      return {
        isCurrent: () => key === pageKey(location.href),
        async detectLanguage() {
          if (!text) return "";
          const existing = entry?.text === text && !entry.error ? entry.translation : null;
          return (await (existing ?? translate(text))).detected;
        },
        translate
      };
    });
  }
  globalThis.fbtPreferences.observe(({ enabled, suiteCommentsEnabled, videoOrigins }) => {
    const next = suite ? enabled || suiteCommentsEnabled : enabled && videoOrigins.includes(origin);
    if (next === automatic) return;
    automatic = next;
    paused = false;
    close.hidden = automatic;
    if (!automatic && !manualRunning) setRunning(false);
    schedule();
  });
  schedule();
  return true;
})();
