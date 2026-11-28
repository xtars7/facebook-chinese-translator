globalThis.facebookVideoKey = function facebookVideoKey(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return "";
  }
  if (!url || url.protocol !== "https:" || !["www.facebook.com", "facebook.com"].includes(url.hostname)) {
    return "";
  }
  const reel = url.pathname.match(/^\/reel\/(\d+)\/?$/);
  if (reel) return `reel:${reel[1]}`;
  const video = url.pathname.match(/^\/(?:[^/]+\/)?videos\/(?:[^/]+\/)?(\d+)\/?$/);
  if (video) return `video:${video[1]}`;
  const watch = /^\/watch\/?$/.test(url.pathname) ? url.searchParams.get("v") : "";
  return /^\d+$/.test(watch ?? "") ? `video:${watch}` : "";
};

globalThis.facebookSuiteCommentsKey = function facebookSuiteCommentsKey(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return "";
  }
  if (url.origin !== "https://business.facebook.com" || !/^\/latest\/inbox\/facebook\/?$/.test(url.pathname)) {
    return "";
  }
  return `suite:${url.searchParams.get("asset_id") ?? ""}:${url.searchParams.get("selected_item_id") ?? ""}`;
};
