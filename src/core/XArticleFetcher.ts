export type XTextFetcher = (
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
) => Promise<{ status: number; text: string }>;

export interface XFetchedArticle {
  url: string;
  title: string;
  description: string;
  authorName: string;
  authorHandle: string;
  publishedAt?: string;
  markdown: string;
  imageUrls: string[];
  isArticle: boolean;
  provider: "fxtwitter" | "vxtwitter" | "jina";
}

export interface FetchXContentOptions {
  timeoutMs?: number;
  imageTokenMode?: "markdown" | "wxlink";
  maxImages?: number;
}

export interface ParsedXUrl {
  canonicalUrl: string;
  kind: "status" | "article";
  screenName: string;
  id: string;
}

const X_HOSTNAMES = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
  "fxtwitter.com",
  "www.fxtwitter.com",
  "vxtwitter.com",
  "www.vxtwitter.com",
  "fixupx.com",
  "www.fixupx.com",
]);

interface DraftInlineRange {
  offset: number;
  length: number;
  style: string;
}

interface DraftEntityRange {
  offset: number;
  length: number;
  key: number | string;
}

interface DraftBlock {
  type?: string;
  text?: string;
  depth?: number;
  inlineStyleRanges?: DraftInlineRange[];
  entityRanges?: DraftEntityRange[];
  data?: Record<string, unknown>;
}

interface DraftEntityEntry {
  type?: string;
  data?: Record<string, unknown>;
}

interface FxVideoVariant {
  bit_rate?: number;
  bitrate?: number;
  content_type?: string;
  url?: string;
}

interface FxMediaItem {
  url?: string;
  thumbnail_url?: string;
  altText?: string;
  type?: string;
  variants?: FxVideoVariant[];
}

interface ArticleMediaEntity {
  media_id?: string;
  media_url_https?: string;
  original_img_url?: string;
  media_info?: {
    original_img_url?: string;
    __typename?: string;
    preview_image?: { original_img_url?: string };
    variants?: FxVideoVariant[];
  };
  video_info?: {
    variants?: FxVideoVariant[];
  };
}

interface FxTweet {
  id?: string;
  url?: string;
  text?: string;
  raw_text?: {
    text?: string;
    facets?: Array<{
      type?: string;
      indices?: [number, number];
      original?: string;
      replacement?: string;
      display?: string;
    }>;
  };
  created_at?: string;
  author?: {
    name?: string;
    screen_name?: string;
  };
  media?: {
    photos?: FxMediaItem[];
    videos?: FxMediaItem[];
    mosaic?: { formats?: { jpeg?: string; webp?: string } };
  };
  quote?: FxTweet;
  article?: {
    id?: string;
    title?: string;
    preview_text?: string;
    cover_media?: {
      media_info?: { original_img_url?: string };
      url?: string;
    };
    media_entities?: ArticleMediaEntity[] | Record<string, ArticleMediaEntity>;
    content?: {
      blocks?: DraftBlock[];
      entityMap?:
        | Record<string, { value?: DraftEntityEntry } | DraftEntityEntry>
        | Array<{ key?: string | number; value?: DraftEntityEntry }>;
    };
  };
}

export function isXUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && X_HOSTNAMES.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function buildXImageDownloadCandidates(rawUrl: string): string[] {
  const clean = rawUrl.trim();
  if (!clean) return [];
  if (/^https?:\/\/([a-z0-9-]+\.)*twimg\.com\//i.test(clean)) {
    return [clean, `https://wsrv.nl/?url=${encodeURIComponent(clean)}`];
  }
  return [clean];
}

export function parseXUrl(rawUrl: string): ParsedXUrl | null {
  try {
    const u = new URL(rawUrl.trim());
    if (!X_HOSTNAMES.has(u.hostname.toLowerCase())) return null;
    const parts = u.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
    if (parts.length < 3) return null;

    if (
      parts[0] === "i" &&
      parts[1] === "web" &&
      (parts[2] === "status" || parts[2] === "statuses") &&
      /^\d+$/.test(parts[3] ?? "")
    ) {
      return {
        canonicalUrl: `https://x.com/i/status/${parts[3]}`,
        kind: "status",
        screenName: "i",
        id: parts[3],
      };
    }

    if (parts[1] === "article" && /^\d+$/.test(parts[2] ?? "")) {
      const screenName = parts[0] || "i";
      return {
        canonicalUrl: `https://x.com/${screenName}/article/${parts[2]}`,
        kind: "article",
        screenName,
        id: parts[2],
      };
    }

    if ((parts[1] === "status" || parts[1] === "statuses") && /^\d+$/.test(parts[2] ?? "")) {
      const screenName = parts[0] || "i";
      return {
        canonicalUrl: `https://x.com/${screenName}/status/${parts[2]}`,
        kind: "status",
        screenName,
        id: parts[2],
      };
    }

    return null;
  } catch {
    return null;
  }
}

class ImageCollector {
  readonly urls: string[] = [];
  private indexByUrl = new Map<string, number>();

  constructor(private mode: "markdown" | "wxlink", private maxImages = Infinity) {}

  embed(rawUrl: string, alt = ""): string {
    const clean = rawUrl.trim();
    if (!clean) return "";
    const safeAlt = alt.replace(/[\r\n\[\]]+/g, " ").trim();
    let idx = this.indexByUrl.get(clean);
    if (idx === undefined) {
      if (this.mode === "wxlink" && this.urls.length >= this.maxImages) {
        return `![${safeAlt}](${clean})`;
      }
      idx = this.urls.length;
      this.urls.push(clean);
      this.indexByUrl.set(clean, idx);
    }
    if (this.mode === "wxlink") {
      return `![[img:${idx}]]`;
    }
    return `![${safeAlt}](${clean})`;
  }
}

function normalizeEntityMap(
  rawMap: NonNullable<NonNullable<FxTweet["article"]>["content"]>["entityMap"]
): Map<string, DraftEntityEntry> {
  const map = new Map<string, DraftEntityEntry>();
  if (!rawMap) return map;
  if (Array.isArray(rawMap)) {
    for (const item of rawMap) {
      if (item && item.key !== undefined && item.value) {
        map.set(String(item.key), item.value);
      }
    }
    return map;
  }
  for (const [k, v] of Object.entries(rawMap)) {
    if (!v) continue;
    const entry = "value" in v && v.value ? v.value : (v as DraftEntityEntry);
    map.set(k, entry);
  }
  return map;
}

function applyDraftInlineFormatting(
  text: string,
  inlineRanges: DraftInlineRange[] | undefined,
  entityRanges: DraftEntityRange[] | undefined,
  entityMap: Map<string, DraftEntityEntry>
): string {
  if (!text) return "";
  const hasStyles = Array.isArray(inlineRanges) && inlineRanges.length > 0;
  const hasEntities = Array.isArray(entityRanges) && entityRanges.length > 0;
  if (!hasStyles && !hasEntities) return text;

  const prefixAt = new Map<number, string[]>();
  const suffixAt = new Map<number, string[]>();
  const pushPrefix = (pos: number, token: string) => {
    const arr = prefixAt.get(pos) ?? [];
    arr.push(token);
    prefixAt.set(pos, arr);
  };
  const pushSuffix = (pos: number, token: string) => {
    const arr = suffixAt.get(pos) ?? [];
    arr.unshift(token);
    suffixAt.set(pos, arr);
  };

  const clampPos = (n: number) => Math.max(0, Math.min(text.length, n));

  if (inlineRanges) {
    for (const r of inlineRanges) {
      const start = clampPos(r.offset);
      const end = clampPos(r.offset + r.length);
      if (end <= start) continue;
      const st = (r.style || "").toUpperCase();
      if (st === "BOLD") {
        pushPrefix(start, "**");
        pushSuffix(end, "**");
      } else if (st === "ITALIC") {
        pushPrefix(start, "*");
        pushSuffix(end, "*");
      } else if (st === "CODE") {
        pushPrefix(start, "`");
        pushSuffix(end, "`");
      } else if (st === "STRIKETHROUGH") {
        pushPrefix(start, "~~");
        pushSuffix(end, "~~");
      }
    }
  }

  if (entityRanges) {
    for (const r of entityRanges) {
      const start = clampPos(r.offset);
      const end = clampPos(r.offset + r.length);
      if (end <= start) continue;
      const entity = entityMap.get(String(r.key));
      const eType = (entity?.type || "").toUpperCase();
      if (eType === "LINK") {
        const href = String(entity?.data?.url || entity?.data?.href || "").trim();
        if (href) {
          pushPrefix(start, "[");
          pushSuffix(end, `](${href})`);
        }
      }
    }
  }

  let out = "";
  for (let i = 0; i <= text.length; i++) {
    const closeTokens = suffixAt.get(i);
    if (closeTokens) out += closeTokens.join("");
    const openTokens = prefixAt.get(i);
    if (openTokens) out += openTokens.join("");
    if (i < text.length) out += text[i];
  }
  return out;
}

function pickBestMp4Variant(variants: FxVideoVariant[] | undefined): string {
  if (!Array.isArray(variants) || variants.length === 0) return "";
  const mp4s = variants.filter(
    (v) => Boolean(v.url) && (!v.content_type || v.content_type.toLowerCase().includes("mp4"))
  );
  const pool = mp4s.length > 0 ? mp4s : variants.filter((v) => Boolean(v.url));
  if (pool.length === 0) return "";
  pool.sort((a, b) => (b.bit_rate ?? b.bitrate ?? 0) - (a.bit_rate ?? a.bitrate ?? 0));
  return String(pool[0].url || "").trim();
}

function buildMediaEntityMap(
  raw: NonNullable<FxTweet["article"]>["media_entities"]
): Map<string, ArticleMediaEntity> {
  const map = new Map<string, ArticleMediaEntity>();
  if (!raw) return map;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item?.media_id) {
        map.set(String(item.media_id), item);
      }
    }
    return map;
  }
  for (const [k, v] of Object.entries(raw)) {
    if (!v) continue;
    const key = String(v.media_id || k);
    map.set(key, v);
  }
  return map;
}

function resolveArticleMedia(
  mediaId: string | undefined,
  mediaById: Map<string, ArticleMediaEntity>
): { imageUrl: string; videoUrl: string } {
  if (!mediaId) return { imageUrl: "", videoUrl: "" };
  const match = mediaById.get(String(mediaId));
  if (!match) return { imageUrl: "", videoUrl: "" };
  const imageUrl = (
    match.media_info?.original_img_url ||
    match.media_info?.preview_image?.original_img_url ||
    match.media_url_https ||
    match.original_img_url ||
    ""
  ).trim();
  const videoUrl = pickBestMp4Variant(match.media_info?.variants ?? match.video_info?.variants);
  return { imageUrl, videoUrl };
}

export function renderXArticleDraftBlocks(
  article: NonNullable<FxTweet["article"]>,
  options?: { imageTokenMode?: "markdown" | "wxlink"; maxImages?: number }
): { markdown: string; imageUrls: string[] } {
  const collector = new ImageCollector(options?.imageTokenMode ?? "markdown", options?.maxImages ?? Infinity);
  const lines: string[] = [];

  const coverUrl =
    article.cover_media?.media_info?.original_img_url ||
    article.cover_media?.url ||
    "";
  if (coverUrl) {
    lines.push(collector.embed(coverUrl, article.title || "cover"), "");
  }

  const blocks = article.content?.blocks ?? [];
  const entityMap = normalizeEntityMap(article.content?.entityMap);
  const mediaById = buildMediaEntityMap(article.media_entities);

  if (blocks.length === 0) {
    if (article.preview_text?.trim()) {
      lines.push(article.preview_text.trim());
    }
    return {
      markdown: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
      imageUrls: collector.urls,
    };
  }

  let orderedCounter = 0;
  let inCodeFence = false;
  let inListBlock = false;

  const flushCodeFence = () => {
    if (inCodeFence) {
      lines.push("```", "");
      inCodeFence = false;
    }
  };

  const flushListBreak = () => {
    if (inListBlock) {
      lines.push("");
      inListBlock = false;
    }
  };

  for (const block of blocks) {
    const type = (block.type || "unstyled").toLowerCase();

    if (type !== "ordered-list-item") {
      orderedCounter = 0;
    }
    if (type !== "code-block" && inCodeFence) {
      flushCodeFence();
    }
    if (type !== "unordered-list-item" && type !== "ordered-list-item") {
      flushListBreak();
    }

    if (type === "atomic") {
      const entityKey = block.entityRanges?.[0]?.key;
      const entity = entityKey !== undefined ? entityMap.get(String(entityKey)) : undefined;
      const eType = (entity?.type || "").toUpperCase();
      const data = entity?.data ?? {};

      if (eType === "DIVIDER") {
        lines.push("---", "");
      } else if (eType === "MARKDOWN") {
        const mdText = String(data.markdown || "").trim();
        if (mdText) lines.push(mdText, "");
      } else if (eType === "MEDIA" || eType === "IMAGE") {
        const caption = String(data.caption || "").trim();
        const rawItems = Array.isArray(data.mediaItems)
          ? data.mediaItems
          : Array.isArray(data.media_items)
          ? data.media_items
          : [];
        const mediaIds = (rawItems as Array<{ mediaId?: string; media_id?: string }>)
          .map((item) => String(item?.mediaId || item?.media_id || "").trim())
          .filter(Boolean);
        const fallbackSingleId = String(data.mediaId || data.media_id || "").trim();
        if (mediaIds.length === 0 && fallbackSingleId) {
          mediaIds.push(fallbackSingleId);
        }

        const directUrl = String(data.url || data.src || "").trim();
        let emittedAny = false;

        if (mediaIds.length > 0) {
          for (const mid of mediaIds) {
            const resolved = resolveArticleMedia(mid, mediaById);
            const img = resolved.imageUrl || (mediaIds.length === 1 ? directUrl : "");
            if (img) {
              lines.push(collector.embed(img, caption), "");
              emittedAny = true;
            }
            if (resolved.videoUrl) {
              lines.push(`[▶ 查看动图/视频](${resolved.videoUrl})`, "");
              emittedAny = true;
            }
          }
        } else if (directUrl) {
          lines.push(collector.embed(directUrl, caption), "");
          emittedAny = true;
        }

        if (emittedAny && caption) {
          lines.push(`*${caption}*`, "");
        }
      } else if (eType === "TWEET") {
        const tweetId = String(data.tweetId || data.id || "").trim();
        if (tweetId) {
          lines.push(`> 引用推文：https://x.com/i/status/${tweetId}`, "");
        }
      }
      continue;
    }

    const rawText = block.text ?? "";
    const formatted = applyDraftInlineFormatting(
      rawText,
      block.inlineStyleRanges,
      block.entityRanges,
      entityMap
    );

    if (type === "code-block") {
      if (!inCodeFence) {
        const lang = typeof block.data?.language === "string" ? block.data.language : "";
        lines.push(`\`\`\`${lang}`);
        inCodeFence = true;
      }
      lines.push(rawText);
      continue;
    }

    if (!formatted.trim()) {
      continue;
    }

    const indent = "  ".repeat(Math.max(0, Math.min(4, block.depth ?? 0)));
    if (type === "header-one") {
      lines.push(`# ${formatted.trim()}`, "");
    } else if (type === "header-two") {
      lines.push(`## ${formatted.trim()}`, "");
    } else if (type === "header-three") {
      lines.push(`### ${formatted.trim()}`, "");
    } else if (type === "blockquote") {
      lines.push(
        ...formatted
          .split(/\r?\n/)
          .map((l) => `> ${l}`),
        ""
      );
    } else if (type === "unordered-list-item") {
      lines.push(`${indent}- ${formatted.trim()}`);
      inListBlock = true;
    } else if (type === "ordered-list-item") {
      orderedCounter++;
      lines.push(`${indent}${orderedCounter}. ${formatted.trim()}`);
      inListBlock = true;
    } else {
      lines.push(formatted.trim(), "");
    }
  }

  flushCodeFence();

  return {
    markdown: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    imageUrls: collector.urls,
  };
}

function expandFxTweetText(tweet: FxTweet): string {
  const base = tweet.raw_text?.text || tweet.text || "";
  const facets = tweet.raw_text?.facets;
  if (!base || !Array.isArray(facets) || facets.length === 0) {
    return base.trim();
  }
  const urlFacets = facets
    .filter(
      (f) =>
        f.type === "url" &&
        Array.isArray(f.indices) &&
        f.indices.length === 2 &&
        typeof f.replacement === "string" &&
        f.replacement.length > 0
    )
    .sort((a, b) => (b.indices![0] ?? 0) - (a.indices![0] ?? 0));

  let out = base;
  for (const f of urlFacets) {
    const [start, end] = f.indices!;
    if (start >= 0 && end <= out.length && start < end) {
      out = out.slice(0, start) + f.replacement! + out.slice(end);
    }
  }
  return out.trim();
}

export function convertFxTwitterPayload(
  tweet: FxTweet,
  canonicalUrl: string,
  options?: { imageTokenMode?: "markdown" | "wxlink"; maxImages?: number }
): XFetchedArticle | null {
  if (!tweet) return null;
  const authorName = (tweet.author?.name || "").trim();
  const authorHandle = (tweet.author?.screen_name || "").trim();
  const authorLabel = authorHandle ? `${authorName || authorHandle} (@${authorHandle})` : authorName || "X Post";

  // Long-form X Article
  if (tweet.article) {
    const rendered = renderXArticleDraftBlocks(tweet.article, options);
    const title = (tweet.article.title || "").trim() || `${authorName || "X"} 的长文章`;
    const metaLines: string[] = [];
    metaLines.push(`> 作者：${authorLabel}${tweet.created_at ? ` · ${tweet.created_at}` : ""}`);
    const markdown = [metaLines.join("\n"), "", rendered.markdown].join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!markdown) return null;
    return {
      url: canonicalUrl,
      title,
      description: (tweet.article.preview_text || "").trim(),
      authorName,
      authorHandle,
      publishedAt: tweet.created_at,
      markdown,
      imageUrls: rendered.imageUrls,
      isArticle: true,
      provider: "fxtwitter",
    };
  }

  // Standard Tweet or Note Tweet
  const body = expandFxTweetText(tweet);
  const collector = new ImageCollector(options?.imageTokenMode ?? "markdown", options?.maxImages ?? Infinity);
  const blocks: string[] = [];
  blocks.push(`> 作者：${authorLabel}${tweet.created_at ? ` · ${tweet.created_at}` : ""}`);
  if (body) blocks.push(body);

  for (const photo of tweet.media?.photos ?? []) {
    if (photo.url) blocks.push(collector.embed(photo.url, photo.altText || "image"));
  }
  for (const video of tweet.media?.videos ?? []) {
    if (video.thumbnail_url) blocks.push(collector.embed(video.thumbnail_url, "video thumbnail"));
    const mp4 = video.url || pickBestMp4Variant(video.variants);
    if (mp4) blocks.push(`[▶ 查看动图/视频](${mp4})`);
  }
  if (tweet.quote) {
    const qAuthor = tweet.quote.author?.screen_name
      ? `@${tweet.quote.author.screen_name}`
      : tweet.quote.author?.name || "引用推文";
    const qText = expandFxTweetText(tweet.quote);
    if (qText) {
      blocks.push(
        [
          `> **引用 ${qAuthor}**：`,
          ...qText.split(/\r?\n/).map((line) => `> ${line}`),
        ].join("\n")
      );
    }
    for (const qp of tweet.quote.media?.photos ?? []) {
      if (qp.url) blocks.push(collector.embed(qp.url, qp.altText || "quoted image"));
    }
  }

  const markdown = blocks.filter(Boolean).join("\n\n").trim();
  if (!body && collector.urls.length === 0 && !tweet.quote) return null;

  const firstSentence = body.split(/\r?\n/).find((l) => l.trim())?.trim() || "";
  const shortSnippet = firstSentence.length > 48 ? `${firstSentence.slice(0, 48)}…` : firstSentence;
  const title = shortSnippet ? `${authorHandle ? `@${authorHandle}: ` : ""}${shortSnippet}` : authorLabel;

  return {
    url: canonicalUrl,
    title,
    description: body.slice(0, 180),
    authorName,
    authorHandle,
    publishedAt: tweet.created_at,
    markdown,
    imageUrls: collector.urls,
    isArticle: false,
    provider: "fxtwitter",
  };
}

interface VxTweetPayload {
  user_name?: string;
  user_screen_name?: string;
  date?: string;
  text?: string;
  media_extended?: Array<{ type?: string; url?: string; thumbnail_url?: string; altText?: string }>;
  qrt?: VxTweetPayload;
}

export function convertVxTwitterPayload(
  payload: VxTweetPayload,
  canonicalUrl: string,
  options?: { imageTokenMode?: "markdown" | "wxlink"; maxImages?: number }
): XFetchedArticle | null {
  if (!payload) return null;
  const authorName = (payload.user_name || "").trim();
  const authorHandle = (payload.user_screen_name || "").trim();
  const authorLabel = authorHandle ? `${authorName || authorHandle} (@${authorHandle})` : authorName || "X Post";
  const body = (payload.text || "").trim();
  const collector = new ImageCollector(options?.imageTokenMode ?? "markdown", options?.maxImages ?? Infinity);

  const blocks: string[] = [];
  blocks.push(`> 作者：${authorLabel}${payload.date ? ` · ${payload.date}` : ""}`);
  if (body) blocks.push(body);

  for (const m of payload.media_extended ?? []) {
    if (m.type === "image" && m.url) {
      blocks.push(collector.embed(m.url, m.altText || "image"));
    } else if ((m.type === "video" || m.type === "gif") && (m.thumbnail_url || m.url)) {
      if (m.thumbnail_url) blocks.push(collector.embed(m.thumbnail_url, "video thumbnail"));
      if (m.url) blocks.push(`[▶ 查看动图/视频](${m.url})`);
    }
  }

  if (payload.qrt?.text) {
    const qAuthor = payload.qrt.user_screen_name ? `@${payload.qrt.user_screen_name}` : "引用推文";
    blocks.push(
      [
        `> **引用 ${qAuthor}**：`,
        ...payload.qrt.text.trim().split(/\r?\n/).map((line) => `> ${line}`),
      ].join("\n")
    );
  }

  const markdown = blocks.filter(Boolean).join("\n\n").trim();
  if (!body && collector.urls.length === 0) return null;

  const firstSentence = body.split(/\r?\n/).find((l) => l.trim())?.trim() || "";
  const shortSnippet = firstSentence.length > 48 ? `${firstSentence.slice(0, 48)}…` : firstSentence;
  const title = shortSnippet ? `${authorHandle ? `@${authorHandle}: ` : ""}${shortSnippet}` : authorLabel;

  return {
    url: canonicalUrl,
    title,
    description: body.slice(0, 180),
    authorName,
    authorHandle,
    publishedAt: payload.date,
    markdown,
    imageUrls: collector.urls,
    isArticle: false,
    provider: "vxtwitter",
  };
}

export function parseJinaReaderMarkdown(
  rawText: string,
  canonicalUrl: string,
  options?: { imageTokenMode?: "markdown" | "wxlink"; maxImages?: number }
): XFetchedArticle | null {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return null;

  let title = "";
  let body = trimmed;

  const titleMatch = /^Title:\s*(.+)$/m.exec(trimmed);
  if (titleMatch) {
    title = titleMatch[1].trim();
  }

  const markerIdx = trimmed.indexOf("Markdown Content:");
  if (markerIdx >= 0) {
    body = trimmed.slice(markerIdx + "Markdown Content:".length).trim();
  }

  const lowered = body.toLowerCase();
  const isBlockedShell =
    (lowered.includes("log in to x") ||
      lowered.includes("sign in to x") ||
      lowered.includes("javascript is not available") ||
      lowered.includes("something went wrong, but don’t fret") ||
      lowered.includes("something went wrong, but don't fret")) &&
    body.length < 900;

  if (!body || isBlockedShell) return null;

  const collector = new ImageCollector(options?.imageTokenMode ?? "markdown", options?.maxImages ?? Infinity);
  const normalizedBody = body.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (_m, alt: string, imgUrl: string) =>
    collector.embed(imgUrl, alt)
  );

  const cleanTitle =
    title.replace(/\s*\/\s*X$/i, "").trim() ||
    normalizedBody.split(/\r?\n/).find((l) => l.trim())?.replace(/^#+\s*/, "").slice(0, 60) ||
    "X 推文与文章";

  return {
    url: canonicalUrl,
    title: cleanTitle,
    description: normalizedBody.slice(0, 180),
    authorName: "",
    authorHandle: "",
    markdown: normalizedBody.trim(),
    imageUrls: collector.urls,
    isArticle: normalizedBody.length > 600,
    provider: "jina",
  };
}

export async function fetchJinaMarkdown(
  url: string,
  fetcher: XTextFetcher,
  options?: FetchXContentOptions
): Promise<XFetchedArticle | null> {
  const timeoutMs = options?.timeoutMs ?? 12_000;
  try {
    const resp = await fetcher(
      `https://r.jina.ai/${url}`,
      {
        Accept: "text/markdown, text/plain;q=0.9",
        "X-Return-Format": "markdown",
      },
      timeoutMs
    );
    if (resp.status < 200 || resp.status >= 300) return null;
    return parseJinaReaderMarkdown(resp.text, url, options);
  } catch {
    return null;
  }
}

/**
 * Fetches an X / Twitter post or long-form X Article through a 3-tier fallback pipeline:
 * 1) api.fxtwitter.com -> 2) api.vxtwitter.com -> 3) r.jina.ai
 */
export async function fetchXContent(
  rawUrl: string,
  fetcher: XTextFetcher,
  options?: FetchXContentOptions
): Promise<XFetchedArticle> {
  const parsed = parseXUrl(rawUrl);
  if (!parsed) {
    throw new Error("未识别到有效的 x.com / twitter.com 推文或文章链接");
  }

  const timeoutMs = Math.min(18_000, Math.max(4_000, options?.timeoutMs ?? 12_000));
  const perStepTimeout = Math.max(4_000, Math.floor(timeoutMs * 0.65));
  const jsonHeaders = {
    Accept: "application/json",
    "User-Agent": "VaultPilot/1.0 (+https://obsidian.md)",
  };
  const reasons: string[] = [];

  if (parsed.kind === "status") {
    // Tier 1: FxTwitter (handles standard tweets, Note Tweets, media, quotes, and X Articles)
    try {
      const apiUrl = `https://api.fxtwitter.com/${encodeURIComponent(parsed.screenName)}/status/${parsed.id}`;
      const resp = await fetcher(apiUrl, jsonHeaders, perStepTimeout);
      if (resp.status >= 200 && resp.status < 300 && resp.text.trim()) {
        const data = JSON.parse(resp.text) as { code?: number; message?: string; tweet?: FxTweet };
        const converted = data.tweet ? convertFxTwitterPayload(data.tweet, parsed.canonicalUrl, options) : null;
        if (converted) return converted;
        reasons.push(`fxtwitter: ${data.message || "未返回有效内容"}`);
      } else {
        reasons.push(`fxtwitter: HTTP ${resp.status}`);
      }
    } catch (err) {
      reasons.push(`fxtwitter: ${err instanceof Error ? err.message : "请求失败"}`);
    }

    // Tier 2: VxTwitter fallback
    try {
      const apiUrl = `https://api.vxtwitter.com/${encodeURIComponent(parsed.screenName)}/status/${parsed.id}`;
      const resp = await fetcher(apiUrl, jsonHeaders, perStepTimeout);
      if (resp.status >= 200 && resp.status < 300 && resp.text.trim()) {
        const data = JSON.parse(resp.text) as VxTweetPayload;
        const converted = convertVxTwitterPayload(data, parsed.canonicalUrl, options);
        if (converted) return converted;
        reasons.push("vxtwitter: 未返回有效内容");
      } else {
        reasons.push(`vxtwitter: HTTP ${resp.status}`);
      }
    } catch (err) {
      reasons.push(`vxtwitter: ${err instanceof Error ? err.message : "请求失败"}`);
    }
  }

  // Tier 3: Jina Reader fallback (also handles /i/article/<id> when public)
  const jina = await fetchJinaMarkdown(parsed.canonicalUrl, fetcher, {
    ...options,
    timeoutMs: perStepTimeout,
  });
  if (jina) return jina;
  reasons.push("jina: 需要登录或未返回正文");

  throw new Error(
    `无法获取 X 内容（可能为私密/仅订阅可见帖子，或需要登录才能访问；${reasons.join("；")}）`
  );
}
