import { htmlToMarkdown } from "obsidian";
import { RssFeedConfig, RssGroupConfig } from "../settings/types";

export interface RssItem {
  id: string;
  feedUrl: string;
  channelName: string;
  channelUrl: string;
  title: string;
  titleZh?: string;
  link: string;
  summary: string;
  summaryZh?: string;
  contentHtml: string;
  imageUrl: string;
  audioUrl?: string;
  categories: string[];
  author: string;
  publishedAt: number;
  domain?: string;
  points?: number;
  commentsCount?: number;
  commentsUrl?: string;
  remoteEntryId?: string;
  remoteOrigin?: string;
  rewriteReady?: boolean;
  isVaultClip?: boolean;
  vaultFilePath?: string;
}

export function extractDomain(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function parseHnMeta(rawText: string): {
  isHnDump: boolean;
  points?: number;
  commentsCount?: number;
  commentsUrl?: string;
  cleanedSummary?: string;
} {
  if (!rawText) return { isHnDump: false };
  const plain = rawText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const hasHnMarkers =
    /Comments URL:\s*https?:\/\//i.test(plain) &&
    (/Points:\s*\d+/i.test(plain) || /#\s*Comments:\s*\d+/i.test(plain));
  if (!hasHnMarkers) return { isHnDump: false };

  const pointsMatch = plain.match(/Points:\s*(\d+)/i);
  const commentsMatch = plain.match(/#\s*Comments:\s*(\d+)/i);
  const commentsUrlMatch = plain.match(/Comments URL:\s*(https?:\/\/\S+)/i);
  return {
    isHnDump: true,
    points: pointsMatch ? parseInt(pointsMatch[1], 10) : undefined,
    commentsCount: commentsMatch ? parseInt(commentsMatch[1], 10) : undefined,
    commentsUrl: commentsUrlMatch ? commentsUrlMatch[1] : undefined,
    cleanedSummary: "",
  };
}

export function cleanChineseSummary(text: string): string {
  if (!text) return "";
  let s = text
    // Strip zero-width & BOM characters
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Strip WeChat-to-RSS boilerplate header e.g. "原创 晚点团队 2026-11-25 13:36 北京 ..."
  const wechatHeaderRe =
    /^(?:原创\s+)?[^\s]{1,24}\s+20\d{2}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2})?(?:\s+[\u4e00-\u9fa5]{2,8})?\s+/;
  const afterHeader = s.replace(wechatHeaderRe, "").trim();
  if (afterHeader.length >= 12) {
    s = afterHeader;
  }

  // Strip opening boilerplate phrases only if substantial body remains
  const leadRe =
    /^(?:点击(?:上方?)?蓝字关注我们|关注公众号(?:获取更多)?|文\s*[丨|｜/]\s*[^。\n]{1,30}|作者\s*[:：丨|]\s*[^。\n]{1,30})[：:\s]*/;
  const afterLead = s.replace(leadRe, "").trim();
  if (afterLead.length >= 12) {
    s = afterLead;
  }

  // Strip trailing "阅读原文"
  s = s.replace(/\s*(?:点击)?阅读原文\s*$/g, "").trim();
  return s;
}

export function normalizeRssItemMeta(item: RssItem): RssItem {
  const domain = item.domain || extractDomain(item.link);
  const imageUrl = item.imageUrl ? unwrapWechatImageProxyUrl(item.imageUrl) : "";
  if (item.summary && item.points === undefined) {
    const hn = parseHnMeta(item.summary);
    if (hn.isHnDump) {
      return {
        ...item,
        domain,
        imageUrl,
        points: hn.points,
        commentsCount: hn.commentsCount,
        commentsUrl: hn.commentsUrl,
        summary: "",
      };
    }
  }
  const cleanedSummary = item.summary ? cleanChineseSummary(item.summary) : "";
  const cleanedSummaryZh = item.summaryZh ? cleanChineseSummary(item.summaryZh) : item.summaryZh;
  if (
    domain !== item.domain ||
    imageUrl !== item.imageUrl ||
    cleanedSummary !== item.summary ||
    cleanedSummaryZh !== item.summaryZh
  ) {
    return {
      ...item,
      domain,
      imageUrl,
      summary: cleanedSummary,
      summaryZh: cleanedSummaryZh,
    };
  }
  return item;
}

export interface ParsedFeedResult {
  channelTitle: string;
  channelUrl: string;
  items: RssItem[];
  nextPageUrl?: string;
  isWordPress?: boolean;
}

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function decodeHtmlEntities(text: string): string {
  if (!text || !text.includes("&")) return text;
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${text}`, "text/html");
  return doc.body.textContent || text;
}

function limitLength(text: string, maxLen: number): { value: string; truncated: boolean } {
  const chars = Array.from(text);
  if (chars.length <= maxLen) return { value: text, truncated: false };
  return { value: chars.slice(0, maxLen).join(""), truncated: true };
}

export function cleanFeedText(raw: string, maxLen = 200): string {
  if (!raw) return "";
  const pre = raw.slice(0, 4000).replace(/<[^>]*>/g, " ");
  const decoded = cleanChineseSummary(
    decodeHtmlEntities(pre)
      .replace(/\r?\n|\t/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
  const { value, truncated } = limitLength(decoded, maxLen);
  return truncated ? `${value.trimEnd()}…` : value;
}

export function resolveUrl(rawUrl: string, baseUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) {
    const proto = baseUrl.startsWith("http://") ? "http:" : "https:";
    return `${proto}${trimmed}`;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

function getOriginUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}

export function unwrapWechatProxyUrl(rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  try {
    const proxy = new URL(trimmed);
    if (
      proxy.origin !== "https://wechat2rss.bestblogs.dev" ||
      !/^\/link-proxy\/?$/i.test(proxy.pathname)
    ) {
      return trimmed;
    }
    const inner = proxy.searchParams.get("u");
    if (!inner) return trimmed;
    const target = new URL(inner);
    if (
      target.origin !== "https://mp.weixin.qq.com" ||
      target.username ||
      target.password ||
      !/^\/s(?:\/|$)/.test(target.pathname)
    ) {
      return trimmed;
    }
    return target.toString();
  } catch {
    return trimmed;
  }
}

export function unwrapWechatImageProxyUrl(rawUrl: string): string {
  const trimmed = decodeHtmlEntities((rawUrl || "").trim());
  if (!trimmed) return "";
  try {
    const proxy = new URL(trimmed);
    if (
      proxy.origin !== "https://wechat2rss.bestblogs.dev" ||
      !/^\/img-proxy\/?$/i.test(proxy.pathname)
    ) {
      return trimmed;
    }
    const inner = proxy.searchParams.get("u");
    if (!inner) return trimmed;
    const target = new URL(inner);
    const host = target.hostname.toLowerCase();
    if (
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      !(
        host === "mmbiz.qpic.cn" ||
        host.endsWith(".qpic.cn") ||
        host.endsWith(".qlogo.cn")
      )
    ) {
      return trimmed;
    }
    return target.toString();
  } catch {
    return trimmed;
  }
}

export function getRssItemDedupKey(item: { id: string; link: string }): string {
  const link = unwrapWechatProxyUrl(item.link || "");
  if (!link) return item.id;
  try {
    const u = new URL(link);
    if (u.hostname.toLowerCase() === "mp.weixin.qq.com") {
      const biz = u.searchParams.get("__biz");
      const mid = u.searchParams.get("mid");
      if (biz && mid) {
        const idx = u.searchParams.get("idx") || "1";
        return `wechat:${biz}:${mid}:${idx}`;
      }
      const shortMatch = u.pathname.match(/^\/s\/([^/?#]+)/);
      if (shortMatch?.[1]) {
        return `wechat:s:${shortMatch[1]}`;
      }
    }
  } catch {
    // ignore invalid URL
  }
  return link || item.id;
}

function firstSrcsetUrl(raw: string | null): string {
  if (!raw) return "";
  const first = raw.split(",")[0]?.trim().split(/\s+/)[0] || "";
  return first.trim();
}

export function resolveBestImageSrc(img: Element, baseUrl: string): string {
  const candidates = [
    img.getAttribute("data-original"),
    img.getAttribute("data-src"),
    img.getAttribute("data-lazy-src"),
    img.getAttribute("data-actualsrc"),
    img.getAttribute("data-url"),
    firstSrcsetUrl(img.getAttribute("data-srcset")),
    img.getAttribute("src"),
    firstSrcsetUrl(img.getAttribute("srcset")),
  ];

  for (const raw of candidates) {
    const val = (raw || "").trim();
    if (!val) continue;
    if (/^data:/i.test(val)) continue;
    if (/(?:^|[/._-])(?:1x1|spacer|pixel|tracking|loading|placeholder|blank\.(?:gif|png))(?:\?|$|\.)/i.test(val)) {
      continue;
    }
    const resolved = resolveUrl(val, baseUrl);
    if (/^https?:\/\//i.test(resolved)) {
      return unwrapWechatImageProxyUrl(resolved);
    }
  }
  return "";
}

function extractCodeElementText(el: Element, doc: Document): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("br").forEach((br) => {
    br.replaceWith(doc.createTextNode("\n"));
  });
  clone.querySelectorAll("div, p, li, tr").forEach((blk) => {
    const txt = blk.textContent || "";
    if (!txt.endsWith("\n")) {
      blk.appendChild(doc.createTextNode("\n"));
    }
  });
  return (clone.textContent || "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
}

function normalizeCodeBlocksInDom(root: ParentNode, doc: Document): void {
  root
    .querySelectorAll(
      "ul.code-snippet__line-index, .hljs-ln-numbers, .line-numbers-rows, .gutter"
    )
    .forEach((el) => el.remove());

  root.querySelectorAll("pre").forEach((pre) => {
    const codeChildren = Array.from(pre.children).filter((c) => c.tagName === "CODE");
    const firstCode = codeChildren[0];
    const classSource = `${pre.className || ""} ${firstCode?.className || ""}`;
    const classMatch = classSource.match(/(?:^|\s)(?:language|lang)-([a-z0-9+#_-]+)/i);
    const dataLang = (
      pre.getAttribute("data-lang") ||
      firstCode?.getAttribute("data-lang") ||
      ""
    ).trim();
    const lang = classMatch
      ? classMatch[1]
      : /^[a-z0-9+#_-]+$/i.test(dataLang)
      ? dataLang
      : "";

    const rawText =
      codeChildren.length > 1
        ? codeChildren.map((c) => extractCodeElementText(c, doc)).join("\n")
        : extractCodeElementText(pre, doc);
    const cleanedText = rawText.replace(/^\n+|\n+$/g, "");

    pre.textContent = "";
    const singleCode = doc.createElement("code");
    if (lang) singleCode.className = `language-${lang}`;
    singleCode.textContent = cleanedText;
    pre.appendChild(singleCode);
  });
}

export function htmlToCleanMarkdown(rawHtml: string): string {
  if (!rawHtml || !rawHtml.trim()) return "";
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  normalizeCodeBlocksInDom(doc.body, doc);
  return htmlToMarkdown(doc.body).trim();
}

export function compactHtmlForStorage(html: string): string {
  if (!html) return "";
  return html
    .replace(/\s+style\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\s+data-[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/>\s+</g, "><")
    .trim();
}

export function sanitizeFeedHtml(rawHtml: string, baseUrl: string): string {
  if (!rawHtml) return "";
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  const blocked = doc.querySelectorAll("script, style, iframe, object, embed, form, noscript");
  blocked.forEach((el) => el.remove());
  normalizeCodeBlocksInDom(doc.body, doc);

  const all = doc.body.querySelectorAll("*");
  all.forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
      } else if ((name === "href" || name === "src") && /^javascript:/i.test(val)) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.tagName === "A") {
      const href = el.getAttribute("href");
      if (href) {
        const resolved = resolveUrl(href, baseUrl);
        const unwrapped = unwrapWechatProxyUrl(resolved);
        el.setAttribute("href", unwrapped);
        if (unwrapped !== resolved && /^(?:跳转(?:到)?微信打开|阅读原文)$/i.test((el.textContent || "").trim())) {
          el.textContent = "查看公众号原文";
        }
      }
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    } else if (el.tagName === "IMG") {
      const best = resolveBestImageSrc(el, baseUrl);
      if (best) {
        el.setAttribute("src", best);
      } else {
        el.remove();
      }
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name === "style" || name.startsWith("data-")) {
        el.removeAttribute(attr.name);
      }
    }
  });

  return doc.body.innerHTML;
}

function parseTimestamp(raw: string | null | undefined): number {
  if (!raw) return Date.now();
  const parsed = Date.parse(raw.trim());
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function findFirstImgSrc(html: string, baseUrl: string): string {
  if (!html) return "";
  const attrRe = /<img\b[^>]*?\b(?:data-original|data-src|data-lazy-src|src)\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(html)) !== null) {
    const url = decodeHtmlEntities((m[1] || "").trim());
    if (!url || /^data:/i.test(url)) continue;
    if (/(?:^|[/._-])(?:1x1|spacer|pixel|tracking|loading|placeholder|blank\.(?:gif|png))(?:\?|$|\.)/i.test(url)) {
      continue;
    }
    return unwrapWechatImageProxyUrl(resolveUrl(url, baseUrl));
  }
  return "";
}

function directChildrenByLocalName(parent: Element, localNames: string[]): Element[] {
  const wanted = new Set(localNames.map((n) => n.toLowerCase()));
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    const local = (child.localName || child.tagName.split(":").pop() || "").toLowerCase();
    if (wanted.has(local)) out.push(child);
  }
  return out;
}

function firstChildText(parent: Element, localNames: string[]): string {
  const hits = directChildrenByLocalName(parent, localNames);
  return hits[0]?.textContent?.trim() || "";
}

function extractCategories(el: Element): string[] {
  const seen = new Set<string>();
  const cats: string[] = [];
  for (const catEl of directChildrenByLocalName(el, ["category"])) {
    const raw = (catEl.getAttribute("term") || catEl.getAttribute("label") || catEl.textContent || "").trim();
    if (!raw || raw.length > 30 || seen.has(raw)) continue;
    seen.add(raw);
    cats.push(raw);
    if (cats.length >= 6) break;
  }
  return cats;
}

function extractPaginationLink(links: Element[], baseUrl: string): string | undefined {
  let fallback: string | undefined;
  for (const link of links) {
    const href = (link.getAttribute("href") || "").trim();
    if (!href) continue;
    const relTokens = (link.getAttribute("rel") || "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const resolved = resolveUrl(href, baseUrl);
    if (!resolved || resolved === baseUrl || !/^https?:\/\//i.test(resolved)) continue;
    if (relTokens.includes("next")) return resolved;
    if (!fallback && relTokens.includes("prev-archive")) fallback = resolved;
  }
  return fallback;
}

function extractMediaImage(el: Element, baseUrl: string): string {
  // Check media:thumbnail / media:content / enclosure / itunes:image anywhere inside item
  const all = el.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    const tag = node.tagName.toLowerCase();
    const local = (node.localName || tag.split(":").pop() || "").toLowerCase();
    if (tag === "media:thumbnail" || local === "thumbnail") {
      const u = node.getAttribute("url");
      if (u) return resolveUrl(u, baseUrl);
    }
  }
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    const tag = node.tagName.toLowerCase();
    const local = (node.localName || tag.split(":").pop() || "").toLowerCase();
    if (tag === "media:content" || (local === "content" && node.getAttribute("url"))) {
      const medium = (node.getAttribute("medium") || "").toLowerCase();
      const type = (node.getAttribute("type") || "").toLowerCase();
      const u = node.getAttribute("url") || "";
      if (u && (!medium || medium === "image") && (!type || type.startsWith("image/"))) {
        return resolveUrl(u, baseUrl);
      }
    }
    if (local === "enclosure") {
      const type = (node.getAttribute("type") || "").toLowerCase();
      const u = node.getAttribute("url") || "";
      if (u && (!type || type.startsWith("image/"))) {
        return resolveUrl(u, baseUrl);
      }
    }
    if (tag === "itunes:image" || (local === "image" && node.getAttribute("href"))) {
      const href = node.getAttribute("href");
      if (href) return resolveUrl(href, baseUrl);
    }
  }
  return "";
}

function extractMediaAudio(el: Element, baseUrl: string): string {
  const all = el.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    const tag = node.tagName.toLowerCase();
    const local = (node.localName || tag.split(":").pop() || "").toLowerCase();
    if (local === "enclosure") {
      const type = (node.getAttribute("type") || "").toLowerCase();
      const u = node.getAttribute("url") || "";
      if (u && (type.startsWith("audio/") || /\.(?:mp3|m4a|ogg|aac|wav|opus)(?:\?|$)/i.test(u))) {
        return resolveUrl(u, baseUrl);
      }
    }
    if (tag === "media:content" || (local === "content" && node.getAttribute("url"))) {
      const medium = (node.getAttribute("medium") || "").toLowerCase();
      const type = (node.getAttribute("type") || "").toLowerCase();
      const u = node.getAttribute("url") || "";
      if (u && (medium === "audio" || type.startsWith("audio/"))) {
        return resolveUrl(u, baseUrl);
      }
    }
  }
  return "";
}

function normalizeItemLink(rawLink: string, feed: RssFeedConfig, fallbackBase: string): string {
  const link = (rawLink || "").trim();
  if (!link) return fallbackBase || feed.url;
  if (feed.itemLinkPrefix) {
    return unwrapWechatProxyUrl(`${feed.itemLinkPrefix}${link}`);
  }
  if (/^https?:\/\//i.test(link)) return unwrapWechatProxyUrl(link);
  return unwrapWechatProxyUrl(resolveUrl(link, fallbackBase || feed.url));
}

function normalizeImageUrl(rawImg: string, feed: RssFeedConfig, fallbackBase: string): string {
  const img = (rawImg || "").trim();
  if (!img) return "";
  if (/^https?:\/\//i.test(img)) return unwrapWechatImageProxyUrl(img);
  if (img.startsWith("//")) return unwrapWechatImageProxyUrl(`https:${img}`);
  const prefix = (feed.thumbnailLinkPrefix || "").trim();
  if (prefix) {
    return unwrapWechatImageProxyUrl(`${prefix.replace(/\/+$/, "")}/${img.replace(/^\/+/, "")}`);
  }
  return unwrapWechatImageProxyUrl(resolveUrl(img, fallbackBase || feed.url));
}

function parseXmlDocument(raw: string): Document {
  const stripped = raw
    .replace(/^\uFEFF/, "")
    // Strip illegal XML 1.0 control characters
    // eslint-disable-next-line no-control-regex -- RSS 清洗需移除 XML 不允许的控制字符，同时保留正常文本。
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .trim();

  const parser = new DOMParser();
  let doc = parser.parseFromString(stripped, "text/xml");
  if (!doc.querySelector("parsererror")) {
    return doc;
  }

  // Fallback for feeds with unescaped bare ampersands
  const escapedAmp = stripped.replace(
    /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g,
    "&amp;"
  );
  doc = parser.parseFromString(escapedAmp, "text/xml");
  const parseErr = doc.querySelector("parsererror");
  if (parseErr) {
    const errSnippet = (parseErr.textContent || "XML 解析失败").replace(/\s+/g, " ").slice(0, 140);
    throw new Error(errSnippet);
  }
  return doc;
}

function parseJsonFeed(raw: string, feed: RssFeedConfig): ParsedFeedResult {
  const data = JSON.parse(raw) as {
    title?: string;
    home_page_url?: string;
    icon?: string;
    next_url?: string;
    items?: Array<{
      id?: string;
      url?: string;
      external_url?: string;
      title?: string;
      content_html?: string;
      content_text?: string;
      summary?: string;
      image?: string;
      banner_image?: string;
      date_published?: string;
      date_modified?: string;
      tags?: string[];
      authors?: Array<{ name?: string }>;
      author?: { name?: string };
      attachments?: Array<{ url?: string; mime_type?: string }>;
    }>;
  };

  const channelTitle = feed.title?.trim() || (data.title || "").trim() || getOriginUrl(feed.url) || feed.url;
  const channelUrl = (data.home_page_url || "").trim().replace(/\/+$/, "") || getOriginUrl(feed.url) || feed.url;
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const sliced = feed.limit && feed.limit > 0 ? rawItems.slice(0, feed.limit) : rawItems;

  const items: RssItem[] = sliced.map((entry) => {
    const rawHtml = entry.content_html || (entry.content_text ? `<p>${entry.content_text}</p>` : "") || entry.summary || "";
    const link = normalizeItemLink(entry.url || entry.external_url || "", feed, channelUrl);
    const titleRaw = (entry.title || "").trim();
    const title = titleRaw ? decodeHtmlEntities(titleRaw) : cleanFeedText(rawHtml, 100) || "(无标题)";
    const summary =
      feed.hideDescription || !titleRaw
        ? ""
        : cleanFeedText(entry.summary || entry.content_text || entry.content_html || "", 200);
    const publishedAt = parseTimestamp(entry.date_published || entry.date_modified);
    const imgCandidate =
      entry.banner_image || entry.image || findFirstImgSrc(rawHtml, channelUrl) || data.icon || "";
    const imageUrl = normalizeImageUrl(imgCandidate, feed, channelUrl);
    const audioAttachment = (entry.attachments || []).find(
      (att) => att.url && (att.mime_type || "").toLowerCase().startsWith("audio/")
    );
    const audioUrl = audioAttachment?.url ? resolveUrl(audioAttachment.url, channelUrl) : undefined;
    const categories = feed.hideCategories
      ? []
      : (entry.tags || []).map((t) => String(t).trim()).filter((t) => t.length > 0 && t.length <= 30).slice(0, 6);
    const author = entry.authors?.[0]?.name || entry.author?.name || "";
    const stableKey = entry.id || link || `${feed.url}::${title}::${publishedAt}`;
    const hn = parseHnMeta(entry.summary || entry.content_text || entry.content_html || "");

    return {
      id: `rss_${fnv1aHash(stableKey)}`,
      feedUrl: feed.url,
      channelName: channelTitle,
      channelUrl,
      title,
      link,
      summary: hn.isHnDump ? "" : summary,
      contentHtml: sanitizeFeedHtml(rawHtml, channelUrl),
      imageUrl,
      audioUrl,
      categories,
      author,
      publishedAt,
      domain: extractDomain(link),
      points: hn.points,
      commentsCount: hn.commentsCount,
      commentsUrl: hn.commentsUrl,
    };
  });

  const rawNextUrl = typeof data.next_url === "string" ? data.next_url.trim() : "";
  const resolvedNext = rawNextUrl ? resolveUrl(rawNextUrl, feed.url) : "";
  const nextPageUrl =
    resolvedNext && resolvedNext !== feed.url && /^https?:\/\//i.test(resolvedNext)
      ? resolvedNext
      : undefined;

  return { channelTitle, channelUrl, items, nextPageUrl };
}

function parseAtomFeed(doc: Document, feed: RssFeedConfig, rawXml?: string): ParsedFeedResult {
  const root = doc.documentElement;
  const feedTitle = firstChildText(root, ["title"]);
  const channelTitle = feed.title?.trim() || decodeHtmlEntities(feedTitle) || getOriginUrl(feed.url) || feed.url;

  const rootLinks = directChildrenByLocalName(root, ["link"]);
  const altLink =
    rootLinks.find((l) => (l.getAttribute("rel") || "alternate") === "alternate")?.getAttribute("href") ||
    rootLinks[0]?.getAttribute("href") ||
    "";
  const channelUrl = resolveUrl(altLink, feed.url).replace(/\/+$/, "") || getOriginUrl(feed.url) || feed.url;
  const feedIcon = firstChildText(root, ["icon", "logo"]);

  const rawEntries = directChildrenByLocalName(root, ["entry"]);
  const entries = feed.limit && feed.limit > 0 ? rawEntries.slice(0, feed.limit) : rawEntries;

  const items: RssItem[] = entries.map((entry) => {
    const entryLinks = directChildrenByLocalName(entry, ["link"]);
    const rawLink =
      entryLinks.find((l) => (l.getAttribute("rel") || "alternate") === "alternate")?.getAttribute("href") ||
      entryLinks[0]?.getAttribute("href") ||
      "";
    const link = normalizeItemLink(rawLink, feed, channelUrl);

    const rawTitle = firstChildText(entry, ["title"]);
    const rawContent = firstChildText(entry, ["content"]) || firstChildText(entry, ["summary"]);
    const rawSummary = firstChildText(entry, ["summary"]) || rawContent;
    const title = rawTitle ? decodeHtmlEntities(rawTitle) : cleanFeedText(rawSummary, 100) || "(无标题)";
    const summary = feed.hideDescription || !rawTitle ? "" : cleanFeedText(rawSummary, 200);
    const publishedAt = parseTimestamp(
      firstChildText(entry, ["published"]) || firstChildText(entry, ["updated"])
    );

    const authorEl = directChildrenByLocalName(entry, ["author"])[0];
    const author = authorEl ? firstChildText(authorEl, ["name"]) : "";
    const categories = feed.hideCategories ? [] : extractCategories(entry);

    const imgCandidate =
      extractMediaImage(entry, channelUrl) ||
      findFirstImgSrc(rawContent, channelUrl) ||
      feedIcon ||
      "";
    const imageUrl = normalizeImageUrl(imgCandidate, feed, channelUrl);
    const audioUrl = extractMediaAudio(entry, channelUrl) || undefined;

    const guid = firstChildText(entry, ["id"]);
    const stableKey = guid || link || `${feed.url}::${title}::${publishedAt}`;
    const hn = parseHnMeta(rawSummary);

    return {
      id: `rss_${fnv1aHash(stableKey)}`,
      feedUrl: feed.url,
      channelName: channelTitle,
      channelUrl,
      title,
      link,
      summary: hn.isHnDump ? "" : summary,
      contentHtml: sanitizeFeedHtml(rawContent, channelUrl),
      imageUrl,
      audioUrl,
      categories,
      author,
      publishedAt,
      domain: extractDomain(link),
      points: hn.points,
      commentsCount: hn.commentsCount,
      commentsUrl: hn.commentsUrl,
    };
  });

  const nextPageUrl = extractPaginationLink(rootLinks, feed.url);
  const isWordPress =
    /wordpress/i.test(firstChildText(root, ["generator"])) ||
    /wordpress\.org\/\?v=|xmlns:wfw|wfw:commentRss/i.test(rawXml || "");

  return { channelTitle, channelUrl, items, nextPageUrl, isWordPress };
}

function parseRssXmlFeed(doc: Document, feed: RssFeedConfig, rawXml?: string): ParsedFeedResult {
  const root = doc.documentElement;
  const channel = directChildrenByLocalName(root, ["channel"])[0] || root;
  const rawChannelTitle = firstChildText(channel, ["title"]);
  const channelTitle = feed.title?.trim() || decodeHtmlEntities(rawChannelTitle) || getOriginUrl(feed.url) || feed.url;
  const rawChannelLink = firstChildText(channel, ["link"]);
  const channelUrl =
    resolveUrl(rawChannelLink, feed.url).replace(/\/+$/, "") || getOriginUrl(feed.url) || feed.url;

  const channelImgEl = directChildrenByLocalName(channel, ["image"])[0];
  const channelImage = channelImgEl ? firstChildText(channelImgEl, ["url"]) : "";

  let rawItems = directChildrenByLocalName(channel, ["item"]);
  if (rawItems.length === 0) {
    // RDF / RSS 1.0 places <item> directly under <rdf:RDF>
    rawItems = directChildrenByLocalName(root, ["item"]);
  }
  const sliced = feed.limit && feed.limit > 0 ? rawItems.slice(0, feed.limit) : rawItems;

  const items: RssItem[] = sliced.map((item) => {
    const rawLink = firstChildText(item, ["link"]);
    const guid = firstChildText(item, ["guid"]);
    const linkCandidate =
      rawLink || (/^https?:\/\//i.test(guid) ? guid : "");
    const link = normalizeItemLink(linkCandidate, feed, channelUrl);

    const rawTitle = firstChildText(item, ["title"]);
    const rawEncoded = firstChildText(item, ["encoded"]);
    const rawDesc = firstChildText(item, ["description"]);
    const contentSource = rawEncoded || rawDesc;
    const summarySource = rawDesc || rawEncoded;

    const title = rawTitle ? decodeHtmlEntities(rawTitle) : cleanFeedText(summarySource, 100) || "(无标题)";
    const summary = feed.hideDescription || !rawTitle ? "" : cleanFeedText(summarySource, 200);
    const publishedAt = parseTimestamp(
      firstChildText(item, ["pubDate", "date", "published", "updated"])
    );
    const author = firstChildText(item, ["creator", "author"]);
    const categories = feed.hideCategories ? [] : extractCategories(item);

    const imgCandidate =
      extractMediaImage(item, channelUrl) ||
      findFirstImgSrc(contentSource, channelUrl) ||
      channelImage ||
      "";
    const imageUrl = normalizeImageUrl(imgCandidate, feed, channelUrl);
    const audioUrl = extractMediaAudio(item, channelUrl) || undefined;

    const stableKey = guid || link || `${feed.url}::${title}::${publishedAt}`;
    const hn = parseHnMeta(summarySource);

    return {
      id: `rss_${fnv1aHash(stableKey)}`,
      feedUrl: feed.url,
      channelName: channelTitle,
      channelUrl,
      title,
      link,
      summary: hn.isHnDump ? "" : summary,
      contentHtml: sanitizeFeedHtml(contentSource, channelUrl),
      imageUrl,
      audioUrl,
      categories,
      author,
      publishedAt,
      domain: extractDomain(link),
      points: hn.points,
      commentsCount: hn.commentsCount,
      commentsUrl: hn.commentsUrl,
    };
  });

  const channelLinks = directChildrenByLocalName(channel, ["link"]);
  const nextPageUrl = extractPaginationLink(channelLinks, feed.url);
  const isWordPress =
    /wordpress/i.test(firstChildText(channel, ["generator"])) ||
    /wordpress\.org\/\?v=|xmlns:wfw|wfw:commentRss/i.test(rawXml || "");

  return { channelTitle, channelUrl, items, nextPageUrl, isWordPress };
}

export function parseFeedContent(raw: string, feed: RssFeedConfig): ParsedFeedResult {
  const trimmed = (raw || "").replace(/^\uFEFF/, "").trim();
  if (!trimmed) {
    throw new Error("订阅源返回为空");
  }

  if (trimmed.startsWith("{")) {
    return parseJsonFeed(trimmed, feed);
  }

  const doc = parseXmlDocument(trimmed);
  const rootName = (doc.documentElement.localName || doc.documentElement.tagName).toLowerCase();
  if (rootName === "feed") {
    return parseAtomFeed(doc, feed, trimmed);
  }
  return parseRssXmlFeed(doc, feed, trimmed);
}

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "刚刚";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d`;
  const d = new Date(timestampMs);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  if (d.getFullYear() === new Date(nowMs).getFullYear()) {
    return `${mm}-${dd}`;
  }
  return `${d.getFullYear()}-${mm}-${dd}`;
}

const ARTICLE_NOISE_SELECTORS = [
  "script",
  "style",
  "template",
  "svg",
  "canvas",
  "noscript",
  "iframe",
  "form",
  "button",
  "input",
  "select",
  "textarea",
  "nav",
  "header",
  "footer",
  "aside",
  "dialog",
  "[hidden]",
  "[aria-hidden='true']",
  "[role='navigation']",
  "[role='banner']",
  "[role='complementary']",
  "[role='contentinfo']",
  ".sidebar",
  ".comments",
  "#comments",
  ".comment-list",
  ".advertisement",
  ".ads",
  ".share",
  ".social-share",
  ".author-card",
  ".author-box",
  ".article-author",
  ".article__header",
  ".article__author",
  ".article-meta",
  ".post-meta",
  ".related-posts",
  ".recommend",
  ".toc",
  ".breadcrumb",
  ".copyright",
  ".reward",
  ".popover",
].join(", ");

const SPECIFIC_CONTENT_SELECTORS = [
  ".wangEditor-txt",
  "#js_content",
  ".rich_media_content",
  "[itemprop='articleBody']",
  ".article-body",
  ".article-content",
  ".post-content",
  ".entry-content",
  ".markdown-body",
  ".prose",
  ".RichText",
  ".article__content",
  "#content",
];

function nonWhitespaceLength(el: Element): number {
  return (el.textContent || "").replace(/\s+/g, "").length;
}

function unwrapDomElement(el: Element): void {
  const parent = el.parentNode;
  if (!parent) {
    el.remove();
    return;
  }
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
}

export function extractArticleMarkdownFromHtml(html: string, pageUrl: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(ARTICLE_NOISE_SELECTORS).forEach((el) => el.remove());

  let mainEl: Element | null = null;

  // Priority 1: specific article body containers
  for (const sel of SPECIFIC_CONTENT_SELECTORS) {
    const candidate = doc.querySelector(sel);
    if (candidate && nonWhitespaceLength(candidate) >= 120) {
      mainEl = candidate;
      break;
    }
  }

  // Priority 2: Readability-style paragraph & link-density scoring
  if (!mainEl) {
    const scope = doc.body || doc.documentElement;
    const scored: Array<{ node: Element; score: number; len: number }> = [];
    scope.querySelectorAll("article, main, section, div").forEach((node) => {
      const totalChars = nonWhitespaceLength(node);
      if (totalChars < 120) return;

      let linkChars = 0;
      node.querySelectorAll("a").forEach((a) => {
        linkChars += nonWhitespaceLength(a);
      });
      if (linkChars / totalChars > 0.45) return;

      let proseChars = 0;
      const blocks = node.querySelectorAll("p, li, pre, blockquote");
      blocks.forEach((b) => {
        proseChars += nonWhitespaceLength(b);
      });
      const score = proseChars + blocks.length * 80 - linkChars * 0.5;
      if (score > 0) {
        scored.push({ node, score, len: totalChars });
      }
    });

    if (scored.length > 0) {
      scored.sort((a, b) => b.score - a.score);
      const top = scored[0];
      let chosen = top;
      for (const cand of scored) {
        if (
          cand.node !== chosen.node &&
          chosen.node.contains(cand.node) &&
          cand.score >= top.score * 0.8 &&
          cand.len < chosen.len * 0.92
        ) {
          chosen = cand;
        }
      }
      mainEl = chosen.node;
    }
  }

  // Priority 3: generic landmarks
  if (!mainEl) {
    mainEl =
      doc.querySelector("article") ||
      doc.querySelector("main") ||
      doc.querySelector("[role='main']") ||
      doc.body;
  }

  const target = mainEl || doc.body;

  // Clean images (resolve lazy-load attrs like data-original / data-src, drop avatars/broken)
  target.querySelectorAll("img").forEach((img) => {
    const w = parseInt(img.getAttribute("width") || "0", 10);
    const h = parseInt(img.getAttribute("height") || "0", 10);
    const isSmallIcon = (w > 0 && w <= 32) || (h > 0 && h <= 32);
    const isAvatar = /\b(?:avatar|user-head|author-pic|badge)\b/i.test(img.className || "");
    if (isSmallIcon && isAvatar) {
      img.remove();
      return;
    }
    const best = resolveBestImageSrc(img, pageUrl);
    if (!best || (isAvatar && isSmallIcon)) {
      img.remove();
      return;
    }
    img.setAttribute("src", best);
    img.removeAttribute("srcset");
    img.removeAttribute("data-srcset");
    img.removeAttribute("data-original");
    img.removeAttribute("data-src");
  });

  // Convert <figcaption> into italic caption paragraphs and unwrap <figure> cleanly
  target.querySelectorAll("figcaption").forEach((cap) => {
    const capText = (cap.textContent || "").replace(/\s+/g, " ").trim();
    if (!capText) {
      cap.remove();
      return;
    }
    const p = doc.createElement("p");
    const em = doc.createElement("em");
    em.textContent = capText;
    p.appendChild(em);
    cap.replaceWith(p);
  });
  target.querySelectorAll("figure").forEach((fig) => {
    unwrapDomElement(fig);
  });

  // Clean anchors (unwrap proxy links, drop empty icon links, flatten block-wrapping links)
  target.querySelectorAll("a").forEach((a) => {
    const rawHref = (a.getAttribute("href") || "").trim();
    const hasImg = Boolean(a.querySelector("img"));
    const flatText = (a.textContent || "").replace(/\s+/g, " ").trim();

    if (!hasImg && !flatText) {
      a.remove();
      return;
    }

    if (!rawHref || rawHref === "#" || /^javascript:/i.test(rawHref)) {
      unwrapDomElement(a);
      return;
    }

    const resolved = unwrapWechatProxyUrl(resolveUrl(rawHref, pageUrl));
    a.setAttribute("href", resolved);

    if (hasImg && (a.querySelector("div, p, h1, h2, h3, h4, h5, h6, section, figure") || !flatText)) {
      unwrapDomElement(a);
      return;
    }

    if (
      a.querySelector("div, p, h1, h2, h3, h4, h5, h6, section, figure, br") ||
      /[\r\n]/.test(a.textContent || "")
    ) {
      a.textContent = flatText;
    }
  });

  normalizeCodeBlocksInDom(target, doc);

  let md = htmlToMarkdown(target as HTMLElement).trim();
  md = md
    .replace(/(^|[^!])\[\s*\]\([^)]*\)/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return md || (target.textContent || "").replace(/\s+/g, " ").trim();
}

export function parseOpml(xml: string): RssGroupConfig[] {
  const doc = parseXmlDocument(xml);
  const body = doc.querySelector("opml > body") || doc.querySelector("body");
  if (!body) {
    throw new Error("无效的 OPML 文件：缺少 <body> 节点");
  }

  const groups: RssGroupConfig[] = [];
  const ungroupedFeeds: RssFeedConfig[] = [];

  const toFeed = (el: Element): RssFeedConfig | null => {
    const xmlUrl = (el.getAttribute("xmlUrl") || el.getAttribute("xmlurl") || "").trim();
    if (!xmlUrl) return null;
    const title = (el.getAttribute("title") || el.getAttribute("text") || "").trim();
    return {
      id: `feed_${fnv1aHash(xmlUrl)}`,
      url: xmlUrl,
      title: title || undefined,
      enabled: true,
    };
  };

  for (const child of Array.from(body.children)) {
    if (child.tagName.toLowerCase() !== "outline") continue;
    const directUrl = child.getAttribute("xmlUrl") || child.getAttribute("xmlurl");
    if (directUrl) {
      const f = toFeed(child);
      if (f) ungroupedFeeds.push(f);
      continue;
    }

    const groupName = (child.getAttribute("title") || child.getAttribute("text") || "导入分组").trim();
    const childFeeds: RssFeedConfig[] = [];
    const nested = child.querySelectorAll("outline[xmlUrl], outline[xmlurl]");
    nested.forEach((n) => {
      const f = toFeed(n);
      if (f) childFeeds.push(f);
    });
    if (childFeeds.length > 0) {
      groups.push({
        id: `grp_${fnv1aHash(groupName + childFeeds.length)}`,
        name: groupName,
        style: "list",
        collapseAfter: 5,
        limit: 20,
        cacheMinutes: 120,
        feeds: childFeeds,
      });
    }
  }

  if (ungroupedFeeds.length > 0) {
    groups.unshift({
      id: `grp_imported_${Date.now().toString(36)}`,
      name: "OPML 导入",
      style: "list",
      collapseAfter: 5,
      limit: 20,
      cacheMinutes: 120,
      feeds: ungroupedFeeds,
    });
  }

  return groups;
}

function escapeXmlAttr(value: string): string {
  return (value || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function exportOpml(groups: RssGroupConfig[]): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    "    <title>VaultPilot RSS Subscriptions</title>",
    `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
    "  </head>",
    "  <body>",
  ];

  for (const g of groups) {
    const gTitle = escapeXmlAttr(g.name);
    lines.push(`    <outline text="${gTitle}" title="${gTitle}">`);
    for (const f of g.feeds) {
      const fTitle = escapeXmlAttr(f.title || f.url);
      const fUrl = escapeXmlAttr(f.url);
      lines.push(`      <outline type="rss" text="${fTitle}" title="${fTitle}" xmlUrl="${fUrl}" />`);
    }
    lines.push("    </outline>");
  }

  lines.push("  </body>", "</opml>", "");
  return lines.join("\n");
}

export function extractFeedLinksFromHtml(
  html: string,
  pageUrl: string
): Array<{ url: string; title: string }> {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const links = doc.querySelectorAll('link[rel*="alternate" i][href]');
  const seen = new Set<string>();
  const out: Array<{ url: string; title: string }> = [];

  links.forEach((el) => {
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (
      !type.includes("rss") &&
      !type.includes("atom") &&
      !type.includes("feed+json") &&
      !type.includes("xml")
    ) {
      return;
    }
    const href = (el.getAttribute("href") || "").trim();
    if (!href) return;
    const absUrl = resolveUrl(href, pageUrl);
    if (!/^https?:\/\//i.test(absUrl) || seen.has(absUrl)) return;
    seen.add(absUrl);
    const title = (el.getAttribute("title") || "").trim() || absUrl;
    out.push({ url: absUrl, title });
  });

  return out;
}

export function extractVideoEmbedUrl(
  link: string
): { kind: "youtube" | "bilibili"; embedUrl: string; label: string } | null {
  if (!link) return null;
  try {
    const u = new URL(link);
    const host = u.hostname.toLowerCase();
    if (host.includes("youtube.com")) {
      const v = u.searchParams.get("v");
      if (v && /^[a-zA-Z0-9_-]{6,}$/.test(v)) {
        return {
          kind: "youtube",
          embedUrl: `https://www.youtube.com/embed/${v}`,
          label: "YouTube 视频",
        };
      }
      const shortsMatch = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{6,})/);
      if (shortsMatch) {
        return {
          kind: "youtube",
          embedUrl: `https://www.youtube.com/embed/${shortsMatch[1]}`,
          label: "YouTube Shorts",
        };
      }
    }
    if (host === "youtu.be") {
      const id = u.pathname.replace(/^\/+/, "").split("/")[0];
      if (id && /^[a-zA-Z0-9_-]{6,}$/.test(id)) {
        return {
          kind: "youtube",
          embedUrl: `https://www.youtube.com/embed/${id}`,
          label: "YouTube 视频",
        };
      }
    }
    if (host.includes("bilibili.com")) {
      const bvMatch = u.pathname.match(/\/video\/(BV[a-zA-Z0-9]+)/i);
      if (bvMatch) {
        return {
          kind: "bilibili",
          embedUrl: `https://player.bilibili.com/player.html?bvid=${bvMatch[1]}&autoplay=0`,
          label: "Bilibili 视频",
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}
