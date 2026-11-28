export const MAX_TEXT = 2500;

export function maskContactDetails(text) {
  const originals = [];
  const prefix = `ZXQ${crypto.randomUUID().slice(0, 8).toUpperCase()}X`;
  const contact = /https?:\/\/[^\s<>"'，。！？；、]+|www\.[^\s<>"'，。！？；、]+|[\w.+%-]+@[\w.-]+\.[a-z]{2,}|(?<![\p{L}\p{N}])\+?\d[\d(). \u00a0-]{5,28}\d(?![\p{L}\p{N}])/giu;
  const masked = text.replace(contact, (original) => {
    if (/^\+?\d/.test(original) && original.replace(/\D/g, "").length < 7) {
      return original;
    }
    const token = `${prefix}${originals.length}QXZ`;
    originals.push({ token, original });
    return token;
  });

  return {
    masked,
    restore(translated) {
      let result = translated;
      for (const { token, original } of originals) {
        const pattern = new RegExp(token.split("").join("\\s*"), "gi");
        const matches = result.match(pattern);
        if (matches?.length !== 1) {
          throw new Error("联系方式保护标记未完整保留，未使用该译文。");
        }
        result = result.replace(pattern, () => original);
      }
      return result;
    }
  };
}

export async function translateText(text, source, target, fetcher = fetch) {
  if (typeof text !== "string" || !text.trim() || text.length > MAX_TEXT ||
      typeof source !== "string" || typeof target !== "string" ||
      !/^(?:auto|[a-z]{2,3}(?:-[a-z]{2,8})?)$/i.test(source) ||
      !/^[a-z]{2,3}(?:-[a-z]{2,8})?$/i.test(target) || target === "auto") {
    throw new Error("文本过长或语言设置无效。");
  }

  // The public web translation endpoint may change or throttle requests.
  const redaction = maskContactDetails(text);
  const url = new URL("https://translate.googleapis.com/translate_a/single");
  url.search = new URLSearchParams({
    client: "gtx",
    sl: source,
    tl: target,
    dt: "t",
    q: redaction.masked
  });

  let response;
  try {
    response = await fetcher(url, {
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new Error("无法连接 Google 翻译，请检查网络后重试。");
  }
  if (response.status === 429) throw new Error("Google 翻译暂时限流，请稍后重试。");
  if (!response.ok) throw new Error("Google 翻译暂不可用，请稍后重试。");
  const payload = await response.json().catch(() => null);
  if (!Array.isArray(payload?.[0])) throw new Error("没有收到可用译文。");
  const translated = payload[0]
    .map((part) => typeof part?.[0] === "string" ? part[0] : "")
    .join("")
    .trim();
  if (!translated) throw new Error("没有收到可用译文。");
  return {
    text: redaction.restore(translated),
    detected: typeof payload[2] === "string" ? payload[2] : ""
  };
}
