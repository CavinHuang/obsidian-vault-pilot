import { uiAction } from "../utils/uiAction";
import { isIP } from "node:net";
import {
  htmlToMarkdown,
  normalizePath,
  Notice,
  parseYaml,
  requestUrl,
  stringifyYaml,
  TFile,
} from "obsidian";
import type VaultPilotPlugin from "../main";
import { RssColumnSlot, RssFeedConfig, RssGroupConfig, RssGroupStyle } from "../settings/types";
import { ensureFolderExists } from "../utils/paths";
import {
  cleanChineseSummary,
  compactHtmlForStorage,
  extractArticleMarkdownFromHtml,
  extractDomain,
  extractFeedLinksFromHtml,
  getRssItemDedupKey,
  htmlToCleanMarkdown,
  normalizeRssItemMeta,
  parseFeedContent,
  RssItem,
  sanitizeFeedHtml,
  unwrapWechatImageProxyUrl,
  unwrapWechatProxyUrl,
} from "./RssParser";
import {
  buildXImageDownloadCandidates,
  fetchJinaMarkdown,
  fetchXContent,
  isXUrl,
  XTextFetcher,
} from "./XArticleFetcher";

export interface RssFeedFetchState {
  etag?: string;
  lastModified?: string;
  lastFetchedAt: number;
  nextRetryAt: number;
  retryCount: number;
  lastError?: string;
  channelTitle?: string;
  channelUrl?: string;
  nextCursor?: string | null;
  nextPageUrl?: string | null;
  pagedCursor?: number;
  hasMore?: boolean;
}

export interface RemoteRewriteContent {
  title?: string;
  body: string;
}

export interface CuratedCatalogSource {
  id: string;
  name: string;
  category: string;
  siteUrl: string;
  isChinese: boolean;
  isWechat: boolean;
  isPodcast: boolean;
}

export interface DiscoveredFeedCandidate {
  url: string;
  title: string;
  itemCount?: number;
}

export interface WechatCatalogAccount {
  id: string;
  name: string;
  feedUrl: string;
}

interface RssCacheData {
  version: number;
  feedStates: Record<string, RssFeedFetchState>;
  itemsByFeed: Record<string, RssItem[]>;
  readIds: string[];
  starredIds: string[];
  remoteBodies: Record<string, string>;
  remoteRewrites: Record<string, RemoteRewriteContent>;
  aiSummaries: Record<string, string>;
  aiTranslations: Record<string, string>;
}

export interface RssSnapshot {
  groups: RssGroupConfig[];
  itemsByGroup: Record<string, RssItem[]>;
  itemsByGroupAll: Record<string, RssItem[]>;
  itemsByFeed: Record<string, RssItem[]>;
  allItems: RssItem[];
  feedStates: Record<string, RssFeedFetchState>;
  readSet: Set<string>;
  starredSet: Set<string>;
  refreshingUrls: Set<string>;
  loadingMoreUrls: Set<string>;
  isRefreshing: boolean;
  lastUpdatedAt: number;
  configSource: "vault-file" | "settings";
  configError?: string;
}

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_READ_HISTORY = 2500;
const MAX_PAGINATED_ITEMS_PER_FEED = 400;
const MAX_LOCAL_BODIES = 1500;
const MAX_REMOTE_BODIES = 120;
const MAX_REMOTE_REWRITES = 120;
const MAX_AI_SUMMARIES = 150;
const MAX_AI_TRANSLATIONS = 100;
const MAX_IMAGE_BLOB_CACHE = 150;
const USER_AGENT = "VaultPilot-RSS/1.0 (+https://obsidian.md)";

function trimRecord<T>(rec: Record<string, T>, max: number): Record<string, T> {
  const keys = Object.keys(rec);
  if (keys.length <= max) return rec;
  const keep = keys.slice(keys.length - max);
  const out: Record<string, T> = {};
  for (const k of keep) {
    out[k] = rec[k];
  }
  return out;
}

function isCacheRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteCacheNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readCacheMap<T>(
  value: unknown,
  parse: (entry: unknown) => T | undefined,
  invalid: () => void,
): Record<string, T> {
  if (value === undefined) return {};
  if (!isCacheRecord(value)) {
    invalid();
    return {};
  }
  const entries: [string, T][] = [];
  for (const [key, entry] of Object.entries(value)) {
    const result = parse(entry);
    if (result === undefined) invalid();
    else entries.push([key, result]);
  }
  return Object.fromEntries(entries);
}

function readCacheStrings(value: unknown, invalid: () => void): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    invalid();
    return [];
  }
  return value.filter((entry: unknown): entry is string => {
    if (typeof entry === "string") return true;
    invalid();
    return false;
  });
}

function readCacheItem(value: unknown, invalid: () => void): RssItem | undefined {
  if (!isCacheRecord(value)) return undefined;
  const { id, feedUrl, channelName, channelUrl, title, link, summary, contentHtml, imageUrl, author, publishedAt } = value;
  if (
    typeof id !== "string" || typeof feedUrl !== "string" || typeof channelName !== "string" ||
    typeof channelUrl !== "string" || typeof title !== "string" || typeof link !== "string" ||
    typeof summary !== "string" || typeof contentHtml !== "string" || typeof imageUrl !== "string" ||
    typeof author !== "string" || !isFiniteCacheNumber(publishedAt) || Math.abs(publishedAt) > 8.64e15
  ) return undefined;
  const item: RssItem = {
    ...value, id, feedUrl, channelName, channelUrl, title, link, summary, contentHtml, imageUrl, author, publishedAt,
    categories: readCacheStrings(value.categories, invalid),
  };
  // 可选元信息损坏只移除该字段，不能连带丢掉有效文章与其已读/收藏身份。
  for (const key of ["titleZh", "summaryZh", "audioUrl", "domain", "commentsUrl", "remoteEntryId", "remoteOrigin", "vaultFilePath"] as const) {
    const entry = value[key];
    if (entry === undefined || typeof entry === "string") item[key] = entry;
    else { delete item[key]; invalid(); }
  }
  for (const key of ["points", "commentsCount"] as const) {
    const entry = value[key];
    if (entry === undefined || isFiniteCacheNumber(entry)) item[key] = entry;
    else { delete item[key]; invalid(); }
  }
  for (const key of ["rewriteReady", "isVaultClip"] as const) {
    const entry = value[key];
    if (entry === undefined || typeof entry === "boolean") item[key] = entry;
    else { delete item[key]; invalid(); }
  }
  return item;
}

function readFeedState(value: unknown, invalid: () => void): RssFeedFetchState | undefined {
  if (!isCacheRecord(value)) return undefined;
  const readNonnegative = (key: string): number => {
    const entry = value[key];
    if (entry === undefined) return 0;
    if (isFiniteCacheNumber(entry) && entry >= 0 && entry <= 8.64e15) return entry;
    invalid();
    return 0;
  };
  const state: RssFeedFetchState = {
    ...value,
    lastFetchedAt: readNonnegative("lastFetchedAt"),
    nextRetryAt: readNonnegative("nextRetryAt"),
    retryCount: readNonnegative("retryCount"),
  };
  for (const key of ["etag", "lastModified", "lastError", "channelTitle", "channelUrl"] as const) {
    const entry = value[key];
    if (entry === undefined || typeof entry === "string") state[key] = entry;
    else { delete state[key]; invalid(); }
  }
  for (const key of ["nextCursor", "nextPageUrl"] as const) {
    const entry = value[key];
    if (entry === undefined || entry === null || typeof entry === "string") state[key] = entry;
    else { delete state[key]; invalid(); }
  }
  if (value.hasMore !== undefined && typeof value.hasMore !== "boolean") {
    delete state.hasMore;
    invalid();
  }
  if (value.pagedCursor !== undefined && (!isFiniteCacheNumber(value.pagedCursor) || !Number.isInteger(value.pagedCursor) || value.pagedCursor < 1)) {
    delete state.pagedCursor;
    invalid();
  }
  return state;
}

const SENSITIVE_QUERY_KEY_RE =
  /^(?:access_token|id_token|refresh_token|auth_token|api_key|apikey|token|secret|password|passwd|pwd|auth|authorization|sig|signature|jwt|session|session_id|x-amz-signature|x-amz-credential)$/i;

/**
 * Validates whether a URL can be safely routed through the Jina Reader fallback.
 * Blocks local/private hosts, credentials, and sensitive query parameters, while
 * allowing normal public query params and stripping URL hash fragments.
 */
export function buildSafeJinaFallbackUrl(parsedUrl: URL): string | null {
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") return null;
  const hostname = parsedUrl.hostname.replace(/\.$/, "").toLowerCase();
  if (!hostname.includes(".") || isIP(hostname)) return null;
  if (/\.(?:local|localhost|internal|lan|home\.arpa)$/i.test(hostname)) return null;
  if (parsedUrl.username || parsedUrl.password) return null;
  for (const key of parsedUrl.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEY_RE.test(key)) return null;
  }
  const sanitized = new URL(parsedUrl.toString());
  sanitized.hash = "";
  return sanitized.toString();
}

export function parseQiaomuSourceUrl(url: string): string | null {
  const m = (url || "").trim().match(/^qiaomu:\/\/source\/([a-zA-Z0-9._-]+)\/?$/i);
  return m ? m[1] : null;
}

function buildPagedFeedUrl(baseFeedUrl: string, page: number): string | null {
  try {
    const u = new URL(baseFeedUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.searchParams.set("paged", String(page));
    return u.toString();
  } catch {
    return null;
  }
}

export function isWechatFeedUrl(url: string): boolean {
  const clean = (url || "").trim();
  return (
    /^qiaomu:\/\/source\/wechat-/i.test(clean) ||
    /^https?:\/\/wechat2rss\.bestblogs\.dev\/feed\/[a-f0-9]+\.xml/i.test(clean)
  );
}

export function getCanonicalFeedIdentity(rawUrl: string): string {
  const clean = (rawUrl || "").trim();
  const bbXml = clean.match(/^https?:\/\/wechat2rss\.bestblogs\.dev\/feed\/([a-f0-9]+)\.xml/i);
  if (bbXml?.[1]) {
    return `wechat-bestblogs:${bbXml[1].toLowerCase()}`;
  }
  const qmBb = clean.match(/^qiaomu:\/\/source\/wechat-bestblogs-([a-f0-9]+)\/?$/i);
  if (qmBb?.[1]) {
    return `wechat-bestblogs:${qmBb[1].toLowerCase()}`;
  }
  return clean.replace(/\/+$/, "").toLowerCase();
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  key: string
): string | undefined {
  if (!headers) return undefined;
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === "string" && v.trim()) {
      return v.trim();
    }
  }
  return undefined;
}

function parseCacheDurationMinutes(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(1440, Math.max(5, Math.round(raw)));
  }
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    const m = s.match(/^(\d+)\s*(m|min|mins|h|hr|hrs|d)?$/);
    if (m) {
      const n = parseInt(m[1], 10);
      const unit = m[2] || "m";
      const mins = unit.startsWith("d") ? n * 1440 : unit.startsWith("h") ? n * 60 : n;
      return Math.min(1440, Math.max(5, mins));
    }
  }
  return fallback;
}

function slugId(input: string, prefix: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${prefix}_${(hash >>> 0).toString(36)}`;
}

async function runWorkerPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const count = Math.min(Math.max(1, concurrency), items.length);
  let cursor = 0;
  const runners = Array.from({ length: count }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export class RssService {
  private cache: RssCacheData = {
    version: 3,
    feedStates: {},
    itemsByFeed: {},
    readIds: [],
    starredIds: [],
    remoteBodies: {},
    remoteRewrites: {},
    aiSummaries: {},
    aiTranslations: {},
  };
  private readSet = new Set<string>();
  private starredSet = new Set<string>();
  private refreshingUrls = new Set<string>();
  private loadingMoreUrls = new Set<string>();
  private activeGroups: RssGroupConfig[] = [];
  private configSource: "vault-file" | "settings" = "settings";
  private configError: string | undefined;
  private listeners = new Set<() => void>();
  private saveTimer: number | null = null;
  private saveBodiesTimer: number | null = null;
  private refreshingPromise: Promise<void> | null = null;
  private catalogCache: { fetchedAt: number; items: CuratedCatalogSource[] } | null = null;
  private wechatCatalogCache: { fetchedAt: number; items: WechatCatalogAccount[] } | null = null;
  private imageBlobCache = new Map<string, string>();
  private imageBlobInflight = new Map<string, Promise<string | null>>();
  private qiaomuActiveCount = 0;
  private qiaomuWaitQueue: Array<() => void> = [];
  private autoRefreshTimer: number | null = null;
  private localBodies: Record<string, string> = {};
  private localBodiesLoaded = false;
  private cacheReadDamaged = false;
  private bodiesReadDamaged = false;
  private localBodiesLoadPromise: Promise<void> | null = null;
  private disposed = false;
  private initPromise: Promise<void> | null = null;
  private itemsRevision = 0;
  private snapshotMemo: {
    revision: number;
    groups: RssGroupConfig[];
    itemsByGroup: Record<string, RssItem[]>;
    itemsByGroupAll: Record<string, RssItem[]>;
    itemsByFeed: Record<string, RssItem[]>;
    allItems: RssItem[];
    lastUpdatedAt: number;
  } | null = null;

  constructor(private plugin: VaultPilotPlugin) {}

  private getCacheFilePath(): string {
    // 市场标识更改后，回退路径也须跟随 manifest，不能将缓存写入其他插件的目录。
    const dir = this.plugin.manifest.dir || `${this.plugin.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
    return normalizePath(`${dir}/rss-cache.json`);
  }

  private getBodiesFilePath(): string {
    const dir = this.plugin.manifest.dir || `${this.plugin.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
    return normalizePath(`${dir}/rss-bodies.json`);
  }

  private markItemsDirty(): void {
    this.itemsRevision++;
    this.snapshotMemo = null;
  }

  private trimLocalBodies(): void {
    const keys = Object.keys(this.localBodies);
    if (keys.length <= MAX_LOCAL_BODIES) return;
    const pubById = new Map<string, number>();
    for (const items of Object.values(this.cache.itemsByFeed)) {
      for (const it of items) {
        const prev = pubById.get(it.id) || 0;
        if (it.publishedAt > prev) pubById.set(it.id, it.publishedAt);
      }
    }
    keys.sort((a, b) => (pubById.get(b) || 0) - (pubById.get(a) || 0));
    const next: Record<string, string> = {};
    for (let i = 0; i < MAX_LOCAL_BODIES; i++) {
      next[keys[i]] = this.localBodies[keys[i]];
    }
    this.localBodies = next;
  }

  private stashItemsBodies(items: RssItem[]): RssItem[] {
    let wrote = false;
    const out = items.map((it) => {
      if (it.contentHtml && it.contentHtml.trim()) {
        this.localBodies[it.id] = compactHtmlForStorage(it.contentHtml);
        wrote = true;
        return { ...it, contentHtml: "" };
      }
      return it;
    });
    if (wrote) {
      this.trimLocalBodies();
      this.scheduleSaveBodies();
    }
    return out;
  }

  async ensureBodiesStoreLoaded(): Promise<void> {
    if (this.localBodiesLoaded) return;
    if (this.localBodiesLoadPromise) return this.localBodiesLoadPromise;
    this.localBodiesLoadPromise = (async () => {
      try {
        const path = this.getBodiesFilePath();
        const adapter = this.plugin.app.vault.adapter;
        if (await adapter.exists(path)) {
          const raw = await adapter.read(path);
          const parsed: unknown = JSON.parse(raw);
          const bodies = readCacheMap(parsed, (entry) => typeof entry === "string" ? entry : undefined, () => {
            this.bodiesReadDamaged = true;
          });
          this.localBodies = { ...bodies, ...this.localBodies };
          this.trimLocalBodies();
          if (this.bodiesReadDamaged) console.warn("[VaultPilot] Invalid RSS body cache entries skipped; original file unchanged");
        }
      } catch {
        this.bodiesReadDamaged = true;
        console.warn("[VaultPilot] RSS body cache unreadable; original file unchanged");
      } finally {
        this.localBodiesLoaded = true;
        this.localBodiesLoadPromise = null;
      }
    })();
    return this.localBodiesLoadPromise;
  }

  private scheduleSaveBodies(): void {
    if (this.disposed) return;
    if (this.saveBodiesTimer) window.clearTimeout(this.saveBodiesTimer);
    this.saveBodiesTimer = window.setTimeout(() => {
      this.saveBodiesTimer = null;
      void this.flushBodiesNow();
    }, 900);
  }

  private async flushBodiesNow(): Promise<void> {
    try {
      await this.ensureBodiesStoreLoaded();
      const path = this.getBodiesFilePath();
      const dir = path.split("/").slice(0, -1).join("/");
      const adapter = this.plugin.app.vault.adapter;
      if (dir && !(await adapter.exists(dir))) {
        await adapter.mkdir(dir);
      }
      this.trimLocalBodies();
      await adapter.write(path, JSON.stringify(this.localBodies));
      this.bodiesReadDamaged = false;
    } catch {
      // 缓存写入失败不能静默丢失阅读状态；仅记录固定文案，不泄露缓存正文。
      console.error("[VaultPilot] RSS cache write failed");
    }
  }

  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        await this.loadCache();
        const loadedFromFile = await this.reloadGroupsFromVaultFile(false);
        if (!loadedFromFile) {
          this.activeGroups = this.cloneGroups(this.plugin.settings.rss.groups);
          this.configSource = "settings";
          this.markItemsDirty();
          this.emit();
        }
      })();
    }
    return this.initPromise;
  }

  async onLayoutReady(): Promise<void> {
    if (this.disposed) return;
    if (this.initPromise) {
      await this.initPromise;
    }
    await this.reloadGroupsFromVaultFile(false);
    // 初始化期间插件可能已卸载，不再注册一个失去 owner 的刷新计时器。
    if (this.disposed) return;
    if (this.autoRefreshTimer) {
      window.clearInterval(this.autoRefreshTimer);
    }
    this.autoRefreshTimer = window.setInterval(() => {
      if (!this.refreshingPromise && this.refreshingUrls.size === 0) {
        uiAction(() => this.refreshOutdated(false), "RSS 自动刷新失败，请手动刷新")();
      }
    }, 20 * 60 * 1000);
  }

  dispose(): void {
    this.disposed = true;
    if (this.autoRefreshTimer) {
      window.clearInterval(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
    if (this.saveTimer) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void this.flushCacheNow();
    }
    if (this.saveBodiesTimer) {
      window.clearTimeout(this.saveBodiesTimer);
      this.saveBodiesTimer = null;
      void this.flushBodiesNow();
    }
    for (const blobUrl of this.imageBlobCache.values()) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore revoke errors
      }
    }
    this.imageBlobCache.clear();
    this.imageBlobInflight.clear();
    this.listeners.clear();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener failure
      }
    }
  }

  private cloneGroups(groups: RssGroupConfig[]): RssGroupConfig[] {
    return (groups || []).map((g) => ({
      ...g,
      feeds: (g.feeds || []).map((f) => ({
        ...f,
        headers: f.headers ? { ...f.headers } : undefined,
      })),
    }));
  }

  private async loadCache(): Promise<void> {
    try {
      const path = this.getCacheFilePath();
      const adapter = this.plugin.app.vault.adapter;
      if (!(await adapter.exists(path))) return;
      const raw = await adapter.read(path);
      const parsed: unknown = JSON.parse(raw);
      const invalid = () => { this.cacheReadDamaged = true; };
      if (!isCacheRecord(parsed)) {
        invalid();
        console.warn("[VaultPilot] RSS cache has invalid shape; original file unchanged");
        return;
      }
      // 未声明版本沿用 v1；未知版本不猜测旧迁移，以免清除仍有价值的正文。
      const knownVersion = parsed.version === undefined || parsed.version === 1 || parsed.version === 2 || parsed.version === 3;
      if (!knownVersion) invalid();
      const rawVersion = parsed.version === undefined ? 1 : knownVersion && typeof parsed.version === "number" ? parsed.version : 3;
      const shouldInvalidateRemoteBodies = rawVersion < 2;
      const shouldExtractLocalBodies = rawVersion < 3;
      const itemsByFeed = readCacheMap(parsed.itemsByFeed, (entries) => {
        if (!Array.isArray(entries)) return undefined;
        const items: RssItem[] = [];
        for (const entry of entries) {
          const item = readCacheItem(entry, invalid);
          if (item) items.push(item);
          else invalid();
        }
        return items;
      }, invalid);
      const remoteBodies = readCacheMap(parsed.remoteBodies, (entry) => typeof entry === "string" ? entry : undefined, invalid);
      this.cache = {
        ...parsed,
        version: 3,
        feedStates: readCacheMap(parsed.feedStates, (entry) => readFeedState(entry, invalid), invalid),
        itemsByFeed,
        readIds: readCacheStrings(parsed.readIds, invalid).slice(-MAX_READ_HISTORY),
        starredIds: readCacheStrings(parsed.starredIds, invalid),
        remoteBodies: shouldInvalidateRemoteBodies ? {} : remoteBodies,
        remoteRewrites: readCacheMap(parsed.remoteRewrites, (entry) => {
          if (!isCacheRecord(entry) || typeof entry.body !== "string") return undefined;
          if (entry.title !== undefined && typeof entry.title !== "string") invalid();
          return { ...entry, body: entry.body, title: typeof entry.title === "string" ? entry.title : undefined };
        }, invalid),
        aiSummaries: readCacheMap(parsed.aiSummaries, (entry) => typeof entry === "string" ? entry : undefined, invalid),
        aiTranslations: readCacheMap(parsed.aiTranslations, (entry) => typeof entry === "string" ? entry : undefined, invalid),
      };
      if (shouldExtractLocalBodies) {
        // 旧缓存与独立正文库可能同时存在；逐项合并，不能因迁移覆盖另一边的有效正文。
        await this.ensureBodiesStoreLoaded();
        const safeToPersistMigration = !this.cacheReadDamaged && !this.bodiesReadDamaged;
        for (const [feedUrl, items] of Object.entries(itemsByFeed)) {
          itemsByFeed[feedUrl] = items.map((item) => {
            if (!item.contentHtml.trim()) return item;
            this.localBodies[item.id] = compactHtmlForStorage(item.contentHtml);
            // 损坏源只做内存恢复；保留内联备份，避免之后单独保存已读状态丢失正文。
            return safeToPersistMigration ? { ...item, contentHtml: "" } : item;
          });
        }
        this.trimLocalBodies();
      }
      this.readSet = new Set(this.cache.readIds);
      this.starredSet = new Set(this.cache.starredIds);
      this.markItemsDirty();
      if (this.cacheReadDamaged) console.warn("[VaultPilot] Invalid RSS cache entries skipped; original file unchanged");
      if (!this.cacheReadDamaged && !this.bodiesReadDamaged) {
        if (shouldInvalidateRemoteBodies || shouldExtractLocalBodies) this.scheduleSaveCache();
        if (shouldExtractLocalBodies) this.scheduleSaveBodies();
      }
    } catch {
      this.cacheReadDamaged = true;
      console.warn("[VaultPilot] RSS cache unreadable; original file unchanged");
    }
  }

  private scheduleSaveCache(): void {
    if (this.disposed) return;
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.flushCacheNow();
    }, 600);
  }

  private async flushCacheNow(): Promise<void> {
    try {
      const path = this.getCacheFilePath();
      const dir = path.split("/").slice(0, -1).join("/");
      const adapter = this.plugin.app.vault.adapter;
      if (dir && !(await adapter.exists(dir))) {
        await adapter.mkdir(dir);
      }
      this.cache.readIds = Array.from(this.readSet).slice(-MAX_READ_HISTORY);
      this.cache.starredIds = Array.from(this.starredSet);
      this.cache.remoteBodies = trimRecord(this.cache.remoteBodies, MAX_REMOTE_BODIES);
      this.cache.remoteRewrites = trimRecord(this.cache.remoteRewrites, MAX_REMOTE_REWRITES);
      this.cache.aiSummaries = trimRecord(this.cache.aiSummaries, MAX_AI_SUMMARIES);
      this.cache.aiTranslations = trimRecord(this.cache.aiTranslations, MAX_AI_TRANSLATIONS);
      await adapter.write(path, JSON.stringify(this.cache));
      this.cacheReadDamaged = false;
    } catch {
      // 缓存写入失败不能静默丢失阅读状态；仅记录固定文案，不泄露缓存正文。
      console.error("[VaultPilot] RSS cache write failed");
    }
  }

  private pruneOrphanedFeedCache(groups: RssGroupConfig[], persist = true): void {
    const activeUrls = new Set<string>();
    for (const g of groups) {
      for (const f of g.feeds) {
        if (f.url.trim()) activeUrls.add(f.url);
      }
    }
    if (activeUrls.size === 0) return;

    let pruned = false;
    for (const url of Object.keys(this.cache.itemsByFeed)) {
      if (!activeUrls.has(url)) {
        delete this.cache.itemsByFeed[url];
        pruned = true;
      }
    }
    for (const url of Object.keys(this.cache.feedStates)) {
      if (!activeUrls.has(url)) {
        delete this.cache.feedStates[url];
        pruned = true;
      }
    }
    if (pruned) {
      this.markItemsDirty();
      if (persist) this.scheduleSaveCache();
    }
  }

  getSnapshot(): RssSnapshot {
    if (!this.snapshotMemo || this.snapshotMemo.revision !== this.itemsRevision) {
      const groups = this.activeGroups.length > 0 ? this.activeGroups : this.plugin.settings.rss.groups;
      const itemsByGroup: Record<string, RssItem[]> = {};
      const itemsByGroupAll: Record<string, RssItem[]> = {};
      const itemsByFeed: Record<string, RssItem[]> = {};
      const allSeen = new Set<string>();
      const allItems: RssItem[] = [];
      let lastUpdatedAt = 0;

      for (const state of Object.values(this.cache.feedStates)) {
        if (state.lastFetchedAt > lastUpdatedAt) {
          lastUpdatedAt = state.lastFetchedAt;
        }
      }

      for (const group of groups) {
        const groupSeen = new Set<string>();
        const collected: RssItem[] = [];
        for (const feed of group.feeds) {
          if (feed.enabled === false) continue;
          const cachedItems = this.cache.itemsByFeed[feed.url] || [];
          const normalizedFeedItems: RssItem[] = [];
          for (const item of cachedItems) {
            const enriched = normalizeRssItemMeta(item);
            const itemNormalized = feed.title?.trim()
              ? { ...enriched, channelName: feed.title.trim() }
              : enriched;
            normalizedFeedItems.push(itemNormalized);
          }
          normalizedFeedItems.sort((a, b) => b.publishedAt - a.publishedAt);
          itemsByFeed[feed.url] = normalizedFeedItems;

          const feedSlice =
            feed.limit && feed.limit > 0 ? normalizedFeedItems.slice(0, feed.limit) : normalizedFeedItems;
          for (const itemNormalized of feedSlice) {
            const dedupKey = getRssItemDedupKey(itemNormalized);
            if (groupSeen.has(dedupKey)) continue;
            groupSeen.add(dedupKey);
            collected.push(itemNormalized);
          }
        }
        collected.sort((a, b) => b.publishedAt - a.publishedAt);
        itemsByGroupAll[group.id] = collected;
        const limit = group.limit > 0 ? group.limit : this.plugin.settings.rss.defaultLimit;
        itemsByGroup[group.id] = collected.slice(0, limit);

        for (const item of collected) {
          const key = getRssItemDedupKey(item);
          if (!allSeen.has(key)) {
            allSeen.add(key);
            allItems.push(item);
          }
        }
      }

      allItems.sort((a, b) => b.publishedAt - a.publishedAt);
      this.snapshotMemo = {
        revision: this.itemsRevision,
        groups,
        itemsByGroup,
        itemsByGroupAll,
        itemsByFeed,
        allItems,
        lastUpdatedAt,
      };
    }

    const memo = this.snapshotMemo;
    return {
      groups: memo.groups,
      itemsByGroup: memo.itemsByGroup,
      itemsByGroupAll: memo.itemsByGroupAll,
      itemsByFeed: memo.itemsByFeed,
      allItems: memo.allItems,
      feedStates: { ...this.cache.feedStates },
      readSet: new Set(this.readSet),
      starredSet: new Set(this.starredSet),
      refreshingUrls: new Set(this.refreshingUrls),
      loadingMoreUrls: new Set(this.loadingMoreUrls),
      isRefreshing: this.refreshingUrls.size > 0,
      lastUpdatedAt: memo.lastUpdatedAt,
      configSource: this.configSource,
      configError: this.configError,
    };
  }

  async reloadGroupsFromVaultFile(notifyOnError = true): Promise<boolean> {
    const rawPath = (this.plugin.settings.rss.configFilePath || "").trim();
    if (!rawPath) {
      this.configSource = "settings";
      this.configError = undefined;
      this.activeGroups = this.cloneGroups(this.plugin.settings.rss.groups);
      this.emit();
      return false;
    }

    const filePath = normalizePath(rawPath);
    const file = this.plugin.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile)) {
      this.configSource = "settings";
      this.configError = undefined;
      this.activeGroups = this.cloneGroups(this.plugin.settings.rss.groups);
      this.emit();
      return false;
    }

    try {
      const text = await this.plugin.app.vault.read(file);
      let yamlText = text;
      if (!filePath.endsWith(".yml") && !filePath.endsWith(".yaml")) {
        const match = text.match(/```(?:yaml|yml)\s*\r?\n([\s\S]*?)\r?\n```/i);
        if (!match) {
          this.configSource = "settings";
          this.configError = `${filePath} 中未找到 \`\`\`yaml 代码块`;
          this.activeGroups = this.cloneGroups(this.plugin.settings.rss.groups);
          this.emit();
          return false;
        }
        yamlText = match[1];
      }

      const parsed = parseYaml(yamlText) as { groups?: unknown[] } | unknown[] | null;
      const rawGroups = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { groups?: unknown[] }).groups)
        ? (parsed as { groups: unknown[] }).groups
        : null;

      if (!rawGroups) {
        throw new Error("YAML 需包含 groups: 数组");
      }

      const defaults = this.plugin.settings.rss;
      const normalizedGroups: RssGroupConfig[] = [];

      for (let gi = 0; gi < rawGroups.length; gi++) {
        const rg = rawGroups[gi] as Record<string, unknown>;
        if (!rg || typeof rg !== "object") continue;
        const name = String(rg.name || rg.title || `分组 ${gi + 1}`).trim();
        const rawStyle = String(rg.style || "list").trim();
        const style: RssGroupStyle =
          rawStyle === "detailed-list" || rawStyle === "cards" || rawStyle === "list"
            ? rawStyle
            : "list";
        const rawCol = String(rg.column || "").trim().toLowerCase();
        const column: RssColumnSlot =
          rawCol === "left" || rawCol === "right" || rawCol === "center"
            ? (rawCol as RssColumnSlot)
            : "center";
        const collapseAfter =
          typeof rg["collapse-after"] === "number"
            ? rg["collapse-after"]
            : typeof rg.collapseAfter === "number"
            ? rg.collapseAfter
            : defaults.defaultCollapseAfter;
        const limit = typeof rg.limit === "number" && rg.limit > 0 ? rg.limit : defaults.defaultLimit;
        const cacheMinutes = parseCacheDurationMinutes(
          rg.cache ?? rg["cache-minutes"] ?? rg.cacheMinutes,
          defaults.defaultCacheMinutes
        );
        const rawFeeds = Array.isArray(rg.feeds) ? rg.feeds : [];
        const feeds: RssFeedConfig[] = [];

        for (const rf of rawFeeds) {
          if (typeof rf === "string" && rf.trim()) {
            const url = rf.trim();
            feeds.push({ id: slugId(url, "feed"), url, enabled: true });
            continue;
          }
          if (!rf || typeof rf !== "object") continue;
          const obj = rf as Record<string, unknown>;
          const url = String(obj.url || "").trim();
          if (!url) continue;
          const headersObj =
            obj.headers && typeof obj.headers === "object" && !Array.isArray(obj.headers)
              ? Object.fromEntries(
                  Object.entries(obj.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)])
                )
              : undefined;
          feeds.push({
            id: String(obj.id || slugId(url, "feed")),
            url,
            title: obj.title ? String(obj.title).trim() : undefined,
            limit: typeof obj.limit === "number" && obj.limit > 0 ? obj.limit : undefined,
            headers: headersObj,
            itemLinkPrefix:
              typeof obj["item-link-prefix"] === "string"
                ? obj["item-link-prefix"]
                : typeof obj.itemLinkPrefix === "string"
                ? obj.itemLinkPrefix
                : undefined,
            thumbnailLinkPrefix:
              typeof obj["thumbnail-link-prefix"] === "string"
                ? obj["thumbnail-link-prefix"]
                : typeof obj.thumbnailLinkPrefix === "string"
                ? obj.thumbnailLinkPrefix
                : undefined,
            hideDescription: Boolean(obj["hide-description"] ?? obj.hideDescription),
            hideCategories: Boolean(obj["hide-categories"] ?? obj.hideCategories),
            enabled: obj.enabled === false ? false : true,
          });
        }

        normalizedGroups.push({
          id: String(rg.id || slugId(`${name}_${gi}`, "grp")),
          name,
          column,
          style,
          collapseAfter: Math.max(-1, Math.round(collapseAfter)),
          limit: Math.max(1, Math.round(limit)),
          cacheMinutes,
          feeds,
        });
      }

      this.activeGroups = normalizedGroups;
      this.configSource = "vault-file";
      this.configError = undefined;
      this.pruneOrphanedFeedCache(normalizedGroups, !this.cacheReadDamaged && !this.bodiesReadDamaged);
      this.markItemsDirty();
      const prevSerialized = JSON.stringify(this.plugin.settings.rss.groups);
      const nextSerialized = JSON.stringify(normalizedGroups);
      if (prevSerialized !== nextSerialized) {
        this.plugin.settings.rss.groups = this.cloneGroups(normalizedGroups);
        await this.plugin.saveSettings();
      }
      this.emit();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.configError = `解析 ${filePath} 失败：${msg}`;
      if (notifyOnError) {
        new Notice(this.configError);
      }
      this.emit();
      return false;
    }
  }

  serializeGroupsToConfigMarkdown(groups: RssGroupConfig[]): string {
    const yamlPayload = {
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        column: g.column || "center",
        style: g.style,
        "collapse-after": g.collapseAfter,
        limit: g.limit,
        cache: `${g.cacheMinutes}m`,
        feeds: g.feeds.map((f) => {
          const item: Record<string, unknown> = { url: f.url };
          if (f.title) item.title = f.title;
          if (f.limit && f.limit > 0) item.limit = f.limit;
          if (f.enabled === false) item.enabled = false;
          if (f.itemLinkPrefix) item["item-link-prefix"] = f.itemLinkPrefix;
          if (f.thumbnailLinkPrefix) item["thumbnail-link-prefix"] = f.thumbnailLinkPrefix;
          if (f.hideDescription) item["hide-description"] = true;
          if (f.hideCategories) item["hide-categories"] = true;
          if (f.headers && Object.keys(f.headers).length > 0) item.headers = f.headers;
          return item;
        }),
      })),
    };
    const yamlStr = stringifyYaml(yamlPayload).trim();
    return [
      "---",
      "type: rss-config",
      "tags:",
      "  - VaultPilot",
      "  - RSS",
      "---",
      "",
      "# RSS 订阅源配置（Glance 风格）",
      "",
      "> 编辑下方 `yaml` 代码块并保存，VaultPilot RSS 阅读器会自动热加载。`style` 可选 `list` / `detailed-list` / `cards`。",
      "",
      "```yaml",
      yamlStr,
      "```",
      "",
    ].join("\n");
  }

  async createOrOpenConfigFile(overwriteWithCurrent = false): Promise<TFile> {
    const rawPath = (this.plugin.settings.rss.configFilePath || "RSS订阅源.md").trim();
    const filePath = normalizePath(rawPath);
    const parent = filePath.includes("/") ? filePath.split("/").slice(0, -1).join("/") : "";
    if (parent) {
      await ensureFolderExists(this.plugin.app, parent);
    }

    const groups = this.activeGroups.length > 0 ? this.activeGroups : this.plugin.settings.rss.groups;
    const content = this.serializeGroupsToConfigMarkdown(groups);
    let file = this.plugin.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile)) {
      file = await this.plugin.app.vault.create(filePath, content);
      new Notice(`已创建 RSS 配置文件：${filePath}`);
    } else if (overwriteWithCurrent) {
      await this.plugin.app.vault.modify(file, content);
      new Notice(`已同步当前订阅到：${filePath}`);
    }

    await this.reloadGroupsFromVaultFile(false);
    await this.plugin.app.workspace.getLeaf(false).openFile(file as TFile);
    return file as TFile;
  }

  async saveGroups(groups: RssGroupConfig[], syncToVaultFile = true): Promise<void> {
    const cloned = this.cloneGroups(groups);
    this.activeGroups = cloned;
    this.plugin.settings.rss.groups = this.cloneGroups(cloned);
    await this.plugin.saveSettings();

    if (syncToVaultFile && this.plugin.settings.rss.autoSyncConfigFile) {
      const rawPath = (this.plugin.settings.rss.configFilePath || "").trim();
      if (rawPath) {
        const filePath = normalizePath(rawPath);
        const file = this.plugin.app.vault.getAbstractFileByPath(filePath);
        if (file instanceof TFile) {
          const content = this.serializeGroupsToConfigMarkdown(cloned);
          await this.plugin.app.vault.modify(file, content);
          this.configSource = "vault-file";
        }
      }
    }

    this.pruneOrphanedFeedCache(cloned);
    this.markItemsDirty();
    this.emit();
  }

  async refreshOutdated(force = false): Promise<void> {
    if (this.initPromise) {
      await this.initPromise;
    }
    if (this.refreshingPromise && !force) {
      return this.refreshingPromise;
    }

    const run = async () => {
      const groups = this.activeGroups.length > 0 ? this.activeGroups : this.plugin.settings.rss.groups;
      const now = Date.now();
      const tasksMap = new Map<string, { feed: RssFeedConfig; cacheMinutes: number }>();

      for (const group of groups) {
        const groupCacheMin = group.cacheMinutes || this.plugin.settings.rss.defaultCacheMinutes;
        for (const feed of group.feeds) {
          if (feed.enabled === false || !feed.url.trim()) continue;
          const existing = tasksMap.get(feed.url);
          if (!existing || groupCacheMin < existing.cacheMinutes) {
            tasksMap.set(feed.url, { feed, cacheMinutes: groupCacheMin });
          }
        }
      }

      const dueTasks: RssFeedConfig[] = [];
      for (const { feed, cacheMinutes } of tasksMap.values()) {
        if (force) {
          dueTasks.push(feed);
          continue;
        }
        const st = this.cache.feedStates[feed.url];
        if (!st) {
          dueTasks.push(feed);
          continue;
        }
        const ttlDueAt = st.lastFetchedAt + cacheMinutes * 60_000;
        const dueAt = st.nextRetryAt > 0 ? Math.min(st.nextRetryAt, ttlDueAt) : ttlDueAt;
        if (now >= dueAt) {
          dueTasks.push(feed);
        }
      }

      if (dueTasks.length === 0) return;

      for (const f of dueTasks) this.refreshingUrls.add(f.url);
      this.emit();

      try {
        await runWorkerPool(dueTasks, this.plugin.settings.rss.concurrency || 6, async (feed) => {
          await this.fetchFeedTask(feed, force);
        });
      } finally {
        for (const f of dueTasks) this.refreshingUrls.delete(f.url);
        this.markItemsDirty();
        this.scheduleSaveCache();
        this.emit();
      }
    };

    const p = run();
    if (!force) {
      this.refreshingPromise = p.finally(() => {
        if (this.refreshingPromise === p) this.refreshingPromise = null;
      });
    }
    return p;
  }

  async refreshGroup(groupId: string, force = true): Promise<void> {
    const groups = this.activeGroups.length > 0 ? this.activeGroups : this.plugin.settings.rss.groups;
    const group = groups.find((g) => g.id === groupId);
    if (!group) return;
    const feeds = group.feeds.filter((f) => f.enabled !== false && f.url.trim());
    if (feeds.length === 0) return;

    for (const f of feeds) this.refreshingUrls.add(f.url);
    this.emit();

    try {
      await runWorkerPool(feeds, this.plugin.settings.rss.concurrency || 6, async (feed) => {
        await this.fetchFeedTask(feed, force);
      });
    } finally {
      for (const f of feeds) this.refreshingUrls.delete(f.url);
      this.markItemsDirty();
      this.scheduleSaveCache();
      this.emit();
    }
  }

  async refreshFeeds(feeds: RssFeedConfig[], force = true): Promise<void> {
    const valid = feeds.filter((f) => f.enabled !== false && f.url.trim());
    if (valid.length === 0) return;

    for (const f of valid) this.refreshingUrls.add(f.url);
    this.emit();

    try {
      await runWorkerPool(valid, this.plugin.settings.rss.concurrency || 6, async (feed) => {
        await this.fetchFeedTask(feed, force);
      });
    } finally {
      for (const f of valid) this.refreshingUrls.delete(f.url);
      this.markItemsDirty();
      this.scheduleSaveCache();
      this.emit();
    }
  }

  async refreshSingleFeed(feed: RssFeedConfig, force = true): Promise<void> {
    if (!feed.url.trim()) return;
    this.refreshingUrls.add(feed.url);
    this.emit();
    try {
      await this.fetchFeedTask(feed, force);
    } finally {
      this.refreshingUrls.delete(feed.url);
      this.markItemsDirty();
      this.scheduleSaveCache();
      this.emit();
    }
  }

  private async requestWithTimeout(
    url: string,
    headers: Record<string, string>,
    timeoutMs: number
  ) {
    let timer: number | null = null;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(`请求超时 (${Math.round(timeoutMs / 1000)}s)`)), timeoutMs);
      });
      return await Promise.race([
        requestUrl({
          url,
          method: "GET",
          headers,
          throw: false,
        }),
        timeoutPromise,
      ]);
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  getCuratedApiOrigin(): string {
    const raw = (this.plugin.settings.rss.curatedApiOrigin || "https://rss.qiaomu.ai").trim();
    const cleaned = raw.replace(/\/+$/, "");
    return /^https:\/\//i.test(cleaned) ? cleaned : "https://rss.qiaomu.ai";
  }

  private mapRemoteEntriesToRssItems(
    entries: Array<Record<string, unknown>>,
    feed: RssFeedConfig,
    sourceId: string,
    origin: string,
    now: number
  ): RssItem[] {
    const channelTitle = feed.title?.trim() || sourceId;
    const channelUrl = `${origin}/sources/${encodeURIComponent(sourceId)}`;
    return entries.map((e) => {
      const entryId = String(e.id || "").trim();
      const rawTitle = String(e.title || "").trim() || "(无标题)";
      const titleZh = typeof e.titleZh === "string" && e.titleZh.trim() ? e.titleZh.trim() : undefined;
      const link = String(e.link || "").trim() || channelUrl;
      const rawSummary = typeof e.summary === "string" ? e.summary : "";
      const rawSummaryZh = typeof e.summaryZh === "string" ? e.summaryZh : "";
      const summary = feed.hideDescription ? "" : cleanChineseSummary(rawSummary).slice(0, 220);
      const summaryZh =
        !feed.hideDescription && rawSummaryZh
          ? cleanChineseSummary(rawSummaryZh).slice(0, 220)
          : undefined;
      const publishedTs = Number(e.publishedTs);
      const publishedParsed =
        Number.isFinite(publishedTs) && publishedTs > 0
          ? publishedTs
          : Date.parse(String(e.published || "")) || now;
      const assets =
        e.assets && typeof e.assets === "object" ? (e.assets as Record<string, unknown>) : undefined;
      const rewriteReady = Boolean(e.rewriteReady || assets?.rewrite || e.rewriteStatus === "ready");
      const audioUrl = typeof e.audio === "string" && e.audio.trim() ? e.audio.trim() : undefined;
      const imageUrl = typeof e.image === "string" && e.image.trim() ? e.image.trim() : "";

      return {
        id: `qm_${entryId || slugId(link, "entry")}`,
        feedUrl: feed.url,
        channelName: channelTitle,
        channelUrl,
        title: rawTitle,
        titleZh,
        link,
        summary,
        summaryZh,
        contentHtml: "",
        imageUrl,
        audioUrl,
        categories: [],
        author: typeof e.author === "string" ? e.author.trim() : "",
        publishedAt: publishedParsed,
        domain: extractDomain(link),
        remoteEntryId: entryId || undefined,
        remoteOrigin: origin,
        rewriteReady,
      };
    });
  }

  private mergeFeedItems(existing: RssItem[], incoming: RssItem[]): RssItem[] {
    const byKey = new Map<string, RssItem>();
    for (const it of existing) {
      byKey.set(getRssItemDedupKey(it), it);
    }
    for (const it of incoming) {
      const key = getRssItemDedupKey(it);
      const prev = byKey.get(key);
      byKey.set(key, prev ? { ...it, id: prev.id } : it);
    }
    return Array.from(byKey.values())
      .sort((a, b) => b.publishedAt - a.publishedAt)
      .slice(0, MAX_PAGINATED_ITEMS_PER_FEED);
  }

  private async withQiaomuSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.qiaomuActiveCount >= 2) {
      await new Promise<void>((resolve) => {
        this.qiaomuWaitQueue.push(resolve);
      });
    }
    this.qiaomuActiveCount++;
    try {
      return await fn();
    } finally {
      this.qiaomuActiveCount--;
      const next = this.qiaomuWaitQueue.shift();
      if (next) next();
    }
  }

  private async fetchQiaomuSourceTask(
    feed: RssFeedConfig,
    sourceId: string,
    prevState: RssFeedFetchState | undefined,
    now: number
  ): Promise<void> {
    const origin = this.getCuratedApiOrigin();
    const maxPerFeed = Math.min(50, Math.max(10, this.plugin.settings.rss.maxItemsPerFeed || 40));
    const apiUrl = `${origin}/api/sources/${encodeURIComponent(sourceId)}/entries?limit=${maxPerFeed}`;
    const timeoutMs = Math.max(15, this.plugin.settings.rss.requestTimeoutSec || 8) * 1000;

    const fetchOnce = () =>
      this.withQiaomuSlot(() =>
        this.requestWithTimeout(
          apiUrl,
          {
            "User-Agent": USER_AGENT,
            Accept: "application/json",
          },
          timeoutMs
        )
      );

    let resp;
    try {
      resp = await fetchOnce();
    } catch {
      await new Promise((r) => window.setTimeout(r, 400));
      resp = await fetchOnce();
    }

    if (resp.status >= 500) {
      await new Promise((r) => window.setTimeout(r, 400));
      resp = await fetchOnce();
    }

    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`公共精选 API HTTP ${resp.status}`);
    }
    const payload = JSON.parse(resp.text || "{}") as {
      entries?: Array<Record<string, unknown>>;
      hasMore?: boolean;
      nextCursor?: string | null;
    };
    const rawEntries = Array.isArray(payload.entries) ? payload.entries : [];
    const incoming = this.mapRemoteEntriesToRssItems(rawEntries, feed, sourceId, origin, now);
    const prevItems = this.cache.itemsByFeed[feed.url] || [];
    const merged = this.mergeFeedItems(prevItems, incoming);
    const keepOlderCursor = prevItems.length > incoming.length && Boolean(prevState?.nextCursor);

    this.cache.itemsByFeed[feed.url] = merged;
    this.cache.feedStates[feed.url] = {
      ...(prevState ?? { lastFetchedAt: now, nextRetryAt: 0, retryCount: 0 }),
      lastFetchedAt: now,
      nextRetryAt: 0,
      retryCount: 0,
      lastError: undefined,
      channelTitle: feed.title?.trim() || sourceId,
      channelUrl: `${origin}/sources/${encodeURIComponent(sourceId)}`,
      nextCursor: keepOlderCursor ? prevState?.nextCursor : payload.nextCursor || null,
      hasMore: keepOlderCursor
        ? Boolean(prevState?.hasMore) && merged.length < MAX_PAGINATED_ITEMS_PER_FEED
        : Boolean(payload.hasMore && payload.nextCursor) && merged.length < MAX_PAGINATED_ITEMS_PER_FEED,
    };
  }

  hasMoreForFeeds(feedUrls: string[]): boolean {
    for (const url of feedUrls) {
      const st = this.cache.feedStates[url];
      const count = this.cache.itemsByFeed[url]?.length ?? 0;
      if (!st?.hasMore || count >= MAX_PAGINATED_ITEMS_PER_FEED) continue;
      const hasCursor = parseQiaomuSourceUrl(url) ? Boolean(st.nextCursor) : Boolean(st.nextPageUrl);
      if (hasCursor) return true;
    }
    return false;
  }

  private findFeedConfig(feedUrl: string): RssFeedConfig {
    const groups = this.activeGroups.length > 0 ? this.activeGroups : this.plugin.settings.rss.groups;
    for (const g of groups) {
      const hit = g.feeds.find((f) => f.url === feedUrl);
      if (hit) return hit;
    }
    return { id: slugId(feedUrl, "feed"), url: feedUrl, enabled: true };
  }

  async loadMoreForFeed(
    feedUrl: string,
    limit = 30
  ): Promise<{ added: number; hasMore: boolean }> {
    if (this.loadingMoreUrls.has(feedUrl)) {
      return { added: 0, hasMore: false };
    }
    const state = this.cache.feedStates[feedUrl];
    const existing = this.cache.itemsByFeed[feedUrl] || [];
    const sourceId = parseQiaomuSourceUrl(feedUrl);

    if (!sourceId) {
      if (!state?.hasMore || !state.nextPageUrl || existing.length >= MAX_PAGINATED_ITEMS_PER_FEED) {
        return { added: 0, hasMore: false };
      }
      this.loadingMoreUrls.add(feedUrl);
      this.emit();

      try {
        const feedCfg = this.findFeedConfig(feedUrl);
        const reqHeaders: Record<string, string> = {
          "User-Agent": USER_AGENT,
          Accept: "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.8",
          ...(feedCfg.headers ?? {}),
        };
        const timeoutMs = Math.max(5, this.plugin.settings.rss.requestTimeoutSec || 8) * 1000;
        const resp = await this.requestWithTimeout(state.nextPageUrl, reqHeaders, timeoutMs);
        if (resp.status === 404 || resp.status === 410) {
          this.cache.feedStates[feedUrl] = {
            ...state,
            nextPageUrl: null,
            pagedCursor: undefined,
            hasMore: false,
          };
          return { added: 0, hasMore: false };
        }
        if (resp.status < 200 || resp.status >= 300) {
          throw new Error(`加载分页失败：HTTP ${resp.status}`);
        }
        const bodyText = resp.text || "";
        if (bodyText.length > MAX_BODY_BYTES) {
          throw new Error("响应体积超过 10 MB 上限");
        }
        const parsed = parseFeedContent(bodyText, { ...feedCfg, limit: undefined });
        const prevCount = existing.length;
        const merged = this.mergeFeedItems(existing, parsed.items);
        const added = Math.max(0, merged.length - prevCount);

        let nextPageUrl: string | null = null;
        let pagedCursor: number | undefined;
        let nextHasMore = false;

        if (added > 0 && merged.length < MAX_PAGINATED_ITEMS_PER_FEED) {
          if (
            parsed.nextPageUrl &&
            parsed.nextPageUrl !== state.nextPageUrl &&
            parsed.nextPageUrl !== feedUrl
          ) {
            nextPageUrl = parsed.nextPageUrl;
            nextHasMore = true;
          } else if (state.pagedCursor && state.pagedCursor < 20) {
            const nextPage = state.pagedCursor + 1;
            nextPageUrl = buildPagedFeedUrl(feedUrl, nextPage);
            pagedCursor = nextPageUrl ? nextPage : undefined;
            nextHasMore = Boolean(nextPageUrl);
          }
        }

        this.cache.itemsByFeed[feedUrl] = this.stashItemsBodies(merged);
        this.cache.feedStates[feedUrl] = {
          ...state,
          nextPageUrl,
          pagedCursor,
          hasMore: nextHasMore,
        };
        this.markItemsDirty();
        return { added, hasMore: nextHasMore };
      } catch (err) {
        new Notice(err instanceof Error ? err.message : "加载更早文章失败");
        return { added: 0, hasMore: Boolean(state?.hasMore) };
      } finally {
        this.loadingMoreUrls.delete(feedUrl);
        this.scheduleSaveCache();
        this.emit();
      }
    }

    if (!state?.hasMore || !state.nextCursor || existing.length >= MAX_PAGINATED_ITEMS_PER_FEED) {
      return { added: 0, hasMore: false };
    }

    this.loadingMoreUrls.add(feedUrl);
    this.emit();

    try {
      const origin = this.getCuratedApiOrigin();
      const apiUrl = `${origin}/api/sources/${encodeURIComponent(sourceId)}/entries?limit=${Math.min(
        50,
        Math.max(10, limit)
      )}&cursor=${encodeURIComponent(state.nextCursor)}`;
      const timeoutMs = Math.max(8, this.plugin.settings.rss.requestTimeoutSec || 8) * 1000;
      const resp = await this.requestWithTimeout(
        apiUrl,
        { "User-Agent": USER_AGENT, Accept: "application/json" },
        timeoutMs
      );
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`加载分页失败：HTTP ${resp.status}`);
      }
      const payload = JSON.parse(resp.text || "{}") as {
        entries?: Array<Record<string, unknown>>;
        hasMore?: boolean;
        nextCursor?: string | null;
      };
      const rawEntries = Array.isArray(payload.entries) ? payload.entries : [];
      const feedCfg = this.findFeedConfig(feedUrl);
      const incoming = this.mapRemoteEntriesToRssItems(rawEntries, feedCfg, sourceId, origin, Date.now());
      const prevCount = existing.length;
      const merged = this.mergeFeedItems(existing, incoming);
      const nextHasMore =
        Boolean(payload.hasMore && payload.nextCursor) &&
        merged.length < MAX_PAGINATED_ITEMS_PER_FEED &&
        incoming.length > 0;

      this.cache.itemsByFeed[feedUrl] = merged;
      this.cache.feedStates[feedUrl] = {
        ...state,
        nextCursor: payload.nextCursor || null,
        hasMore: nextHasMore,
      };
      this.markItemsDirty();
      return { added: Math.max(0, merged.length - prevCount), hasMore: nextHasMore };
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "加载更早文章失败");
      return { added: 0, hasMore: Boolean(state?.hasMore) };
    } finally {
      this.loadingMoreUrls.delete(feedUrl);
      this.scheduleSaveCache();
      this.emit();
    }
  }

  async loadMoreForFeeds(
    feedUrls: string[],
    limitPerFeed = 25
  ): Promise<{ added: number; hasMore: boolean }> {
    const candidates = Array.from(new Set(feedUrls)).filter((u) => {
      if (this.loadingMoreUrls.has(u)) return false;
      const st = this.cache.feedStates[u];
      const count = this.cache.itemsByFeed[u]?.length ?? 0;
      if (!st?.hasMore || count >= MAX_PAGINATED_ITEMS_PER_FEED) return false;
      return parseQiaomuSourceUrl(u) ? Boolean(st.nextCursor) : Boolean(st.nextPageUrl);
    });
    if (candidates.length === 0) {
      return { added: 0, hasMore: false };
    }

    // Prioritize feeds whose oldest loaded item is still most recent to keep timeline balanced
    candidates.sort((a, b) => {
      const aItems = this.cache.itemsByFeed[a] || [];
      const bItems = this.cache.itemsByFeed[b] || [];
      const aOldest = aItems.length > 0 ? aItems[aItems.length - 1].publishedAt : 0;
      const bOldest = bItems.length > 0 ? bItems[bItems.length - 1].publishedAt : 0;
      return bOldest - aOldest;
    });

    let totalAdded = 0;
    const batch = candidates.slice(0, 3);
    await runWorkerPool(batch, 3, async (url) => {
      const res = await this.loadMoreForFeed(url, limitPerFeed);
      totalAdded += res.added;
    });

    return {
      added: totalAdded,
      hasMore: this.hasMoreForFeeds(feedUrls),
    };
  }

  private async fetchFeedTask(feed: RssFeedConfig, force: boolean): Promise<void> {
    const now = Date.now();
    const prevState = this.cache.feedStates[feed.url];
    const hasCachedItems = (this.cache.itemsByFeed[feed.url]?.length ?? 0) > 0;
    const qiaomuSourceId = parseQiaomuSourceUrl(feed.url);

    if (qiaomuSourceId) {
      try {
        await this.fetchQiaomuSourceTask(feed, qiaomuSourceId, prevState, now);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const nextCount = Math.min(5, (prevState?.retryCount ?? 0) + 1);
        const backoffMs = nextCount * nextCount * 60_000;
        this.cache.feedStates[feed.url] = {
          ...(prevState ?? { lastFetchedAt: 0, nextRetryAt: 0, retryCount: 0 }),
          lastFetchedAt: prevState?.lastFetchedAt ?? 0,
          nextRetryAt: now + backoffMs,
          retryCount: nextCount,
          lastError: msg,
        };
      }
      return;
    }

    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      Accept: "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.8",
    };
    if (!force && hasCachedItems && prevState) {
      if (prevState.etag) headers["If-None-Match"] = prevState.etag;
      if (prevState.lastModified) headers["If-Modified-Since"] = prevState.lastModified;
    }
    if (feed.headers) {
      for (const [k, v] of Object.entries(feed.headers)) {
        if (k.trim()) headers[k.trim()] = v;
      }
    }

    try {
      const minTimeoutSec = feed.url.includes("wechat2rss.bestblogs.dev") ? 15 : 3;
      const timeoutMs = Math.max(minTimeoutSec, this.plugin.settings.rss.requestTimeoutSec || 8) * 1000;
      const resp = await this.requestWithTimeout(feed.url, headers, timeoutMs);

      if (resp.status === 304 && hasCachedItems) {
        this.cache.feedStates[feed.url] = {
          ...(prevState ?? { lastFetchedAt: now, nextRetryAt: 0, retryCount: 0 }),
          lastFetchedAt: now,
          nextRetryAt: 0,
          retryCount: 0,
          lastError: undefined,
        };
        return;
      }

      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const bodyText = resp.text || "";
      if (bodyText.length > MAX_BODY_BYTES) {
        throw new Error("响应体积超过 10 MB 上限");
      }

      const parsed = parseFeedContent(bodyText, { ...feed, limit: undefined });
      const prevItems = this.cache.itemsByFeed[feed.url] || [];
      const merged = this.mergeFeedItems(prevItems, parsed.items);
      const keepOlderPage = prevItems.length > parsed.items.length && Boolean(prevState?.nextPageUrl);

      let nextPageUrl: string | null = null;
      let pagedCursor: number | undefined;
      let hasMore = false;

      if (keepOlderPage) {
        nextPageUrl = prevState?.nextPageUrl ?? null;
        pagedCursor = prevState?.pagedCursor;
        hasMore = Boolean(prevState?.hasMore) && merged.length < MAX_PAGINATED_ITEMS_PER_FEED;
      } else if (parsed.nextPageUrl) {
        nextPageUrl = parsed.nextPageUrl;
        hasMore = merged.length < MAX_PAGINATED_ITEMS_PER_FEED;
      } else if (parsed.isWordPress && parsed.items.length >= 5) {
        const page2 = buildPagedFeedUrl(feed.url, 2);
        nextPageUrl = page2;
        pagedCursor = page2 ? 2 : undefined;
        hasMore = Boolean(page2) && merged.length < MAX_PAGINATED_ITEMS_PER_FEED;
      }

      this.cache.itemsByFeed[feed.url] = this.stashItemsBodies(merged);
      this.cache.feedStates[feed.url] = {
        etag: getHeaderCaseInsensitive(resp.headers, "etag") || prevState?.etag,
        lastModified: getHeaderCaseInsensitive(resp.headers, "last-modified") || prevState?.lastModified,
        lastFetchedAt: now,
        nextRetryAt: 0,
        retryCount: 0,
        lastError: undefined,
        channelTitle: parsed.channelTitle,
        channelUrl: parsed.channelUrl,
        nextPageUrl,
        pagedCursor,
        hasMore,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextCount = Math.min(5, (prevState?.retryCount ?? 0) + 1);
      const backoffMs = nextCount * nextCount * 60_000;
      this.cache.feedStates[feed.url] = {
        ...(prevState ?? { lastFetchedAt: 0, nextRetryAt: 0, retryCount: 0 }),
        lastFetchedAt: prevState?.lastFetchedAt ?? 0,
        nextRetryAt: now + backoffMs,
        retryCount: nextCount,
        lastError: msg,
      };
    }
  }

  async testFeedUrl(
    url: string,
    headers?: Record<string, string>
  ): Promise<{ ok: boolean; title?: string; itemCount?: number; error?: string }> {
    const cleanUrl = url.trim();
    if (!cleanUrl) return { ok: false, error: "请输入订阅源 URL" };
    const qiaomuId = parseQiaomuSourceUrl(cleanUrl);
    if (qiaomuId) {
      try {
        const origin = this.getCuratedApiOrigin();
        const timeoutMs = Math.max(5, this.plugin.settings.rss.requestTimeoutSec || 8) * 1000;
        const resp = await this.requestWithTimeout(
          `${origin}/api/sources/${encodeURIComponent(qiaomuId)}/entries?limit=10`,
          { "User-Agent": USER_AGENT, Accept: "application/json" },
          timeoutMs
        );
        if (resp.status < 200 || resp.status >= 300) {
          return { ok: false, error: `公共精选 API HTTP ${resp.status}` };
        }
        const data = JSON.parse(resp.text || "{}") as { entries?: unknown[] };
        const count = Array.isArray(data.entries) ? data.entries.length : 0;
        return { ok: true, title: qiaomuId, itemCount: count };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }

    try {
      const reqHeaders: Record<string, string> = {
        "User-Agent": USER_AGENT,
        Accept: "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.8",
        ...(headers ?? {}),
      };
      const timeoutMs = Math.max(3, this.plugin.settings.rss.requestTimeoutSec || 8) * 1000;
      const resp = await this.requestWithTimeout(cleanUrl, reqHeaders, timeoutMs);
      if (resp.status < 200 || resp.status >= 300) {
        return { ok: false, error: `HTTP ${resp.status}` };
      }
      const parsed = parseFeedContent(resp.text || "", {
        id: "test",
        url: cleanUrl,
      });
      return {
        ok: true,
        title: parsed.channelTitle,
        itemCount: parsed.items.length,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async discoverFeedsFromUrl(rawInput: string): Promise<DiscoveredFeedCandidate[]> {
    let target = rawInput.trim();
    if (!target) throw new Error("请输入网站域名或订阅源地址");

    if (parseQiaomuSourceUrl(target)) {
      const res = await this.testFeedUrl(target);
      if (!res.ok) throw new Error(res.error || "精选源连接失败");
      return [{ url: target, title: res.title || target, itemCount: res.itemCount }];
    }

    if (!/^https?:\/\//i.test(target)) {
      target = `https://${target}`;
    }

    const timeoutMs = Math.max(5, this.plugin.settings.rss.requestTimeoutSec || 8) * 1000;
    const reqHeaders = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      Accept: "application/rss+xml, application/atom+xml, application/feed+json, text/html, application/xml;q=0.9, */*;q=0.8",
    };

    let bodyText = "";
    try {
      const resp = await this.requestWithTimeout(target, reqHeaders, timeoutMs);
      if (resp.status >= 200 && resp.status < 300) {
        bodyText = resp.text || "";
        try {
          const directParsed = parseFeedContent(bodyText, { id: "discover", url: target });
          return [
            {
              url: target,
              title: directParsed.channelTitle,
              itemCount: directParsed.items.length,
            },
          ];
        } catch {
          // Not a direct feed, fall through to HTML link extraction & path probing
        }
      }
    } catch {
      // Ignore direct HTML error and try common endpoints on origin
    }

    const candidatesMap = new Map<string, string>();
    if (bodyText) {
      for (const link of extractFeedLinksFromHtml(bodyText, target)) {
        candidatesMap.set(link.url, link.title);
      }
    }

    if (candidatesMap.size === 0) {
      try {
        const origin = new URL(target).origin;
        for (const suffix of ["/feed", "/rss.xml", "/atom.xml", "/feed.xml", "/rss", "/index.xml"]) {
          candidatesMap.set(`${origin}${suffix}`, `${origin}${suffix}`);
        }
      } catch {
        // Invalid URL
      }
    }

    const verified: DiscoveredFeedCandidate[] = [];
    const candidateUrls = Array.from(candidatesMap.keys()).slice(0, 8);
    await runWorkerPool(candidateUrls, 4, async (candidateUrl) => {
      const testRes = await this.testFeedUrl(candidateUrl);
      if (testRes.ok) {
        verified.push({
          url: candidateUrl,
          title: testRes.title || candidatesMap.get(candidateUrl) || candidateUrl,
          itemCount: testRes.itemCount,
        });
      }
    });

    if (verified.length === 0) {
      throw new Error("未能从该地址嗅探到有效的 RSS/Atom/JSON Feed");
    }
    return verified;
  }

  async fetchCuratedSourcesCatalog(force = false): Promise<CuratedCatalogSource[]> {
    const now = Date.now();
    if (!force && this.catalogCache && now - this.catalogCache.fetchedAt < 30 * 60_000) {
      return this.catalogCache.items;
    }
    const origin = this.getCuratedApiOrigin();
    const resp = await this.requestWithTimeout(
      `${origin}/api/sources`,
      { "User-Agent": USER_AGENT, Accept: "application/json" },
      12_000
    );
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`加载云端精选目录失败：HTTP ${resp.status}`);
    }
    const payload = JSON.parse(resp.text || "{}") as { sources?: Array<Record<string, unknown>> };
    const rawList = Array.isArray(payload.sources) ? payload.sources : [];
    const items: CuratedCatalogSource[] = rawList
      .filter((s) => s && s.enabled !== false && typeof s.id === "string")
      .map((s) => {
        const id = String(s.id);
        const name = String(s.name || id);
        const category = String(s.category || "article");
        const siteUrl = String(s.siteUrl || "");
        const isWechat = id.startsWith("wechat-");
        const isPodcast = category === "podcast";
        const isChinese = isWechat || /[\u4e00-\u9fa5]/.test(name);
        return { id, name, category, siteUrl, isChinese, isWechat, isPodcast };
      });
    this.catalogCache = { fetchedAt: now, items };
    return items;
  }

  async fetchWechatCatalog(force = false): Promise<WechatCatalogAccount[]> {
    const now = Date.now();
    if (!force && this.wechatCatalogCache && now - this.wechatCatalogCache.fetchedAt < 30 * 60_000) {
      return this.wechatCatalogCache.items;
    }
    const origin = this.getCuratedApiOrigin();
    const resp = await this.requestWithTimeout(
      `${origin}/api/wechat/catalog?q=`,
      { "User-Agent": USER_AGENT, Accept: "application/json" },
      15_000
    );
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`加载公众号全库失败：HTTP ${resp.status}`);
    }
    const payload = JSON.parse(resp.text || "{}") as {
      accounts?: Array<{ id?: unknown; name?: unknown; feedUrl?: unknown }>;
    };
    const rawList = Array.isArray(payload.accounts) ? payload.accounts : [];
    const items: WechatCatalogAccount[] = rawList
      .filter(
        (a) =>
          a &&
          typeof a.id === "string" &&
          typeof a.name === "string" &&
          typeof a.feedUrl === "string" &&
          /^https:\/\/wechat2rss\.bestblogs\.dev\/feed\/[a-f0-9]+\.xml$/i.test(a.feedUrl)
      )
      .map((a) => ({
        id: String(a.id),
        name: String(a.name).trim(),
        feedUrl: String(a.feedUrl).trim(),
      }));
    this.wechatCatalogCache = { fetchedAt: now, items };
    return items;
  }

  private createXTextFetcher(): XTextFetcher {
    return async (targetUrl, headers, timeoutMs) => {
      const resp = await this.requestWithTimeout(targetUrl, headers, timeoutMs);
      return { status: resp.status, text: resp.text || "" };
    };
  }

  async fetchFullArticleMarkdown(url: string): Promise<string> {
    if (isXUrl(url)) {
      const xRes = await fetchXContent(url, this.createXTextFetcher(), {
        timeoutMs: 15_000,
        imageTokenMode: "markdown",
      });
      return xRes.markdown;
    }

    const resp = await this.requestWithTimeout(
      url,
      {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      12_000
    );
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`抓取原文失败：HTTP ${resp.status}`);
    }
    const md = extractArticleMarkdownFromHtml(resp.text || "", url);
    if (!md) {
      throw new Error("未能提取到有效正文内容");
    }
    return md;
  }

  async fetchWebClip(url: string): Promise<{ title: string; markdown: string }> {
    const cleanUrl = url.trim();
    const parsedUrl = new URL(cleanUrl);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("请先输入有效的 http(s):// 链接");
    }
    const fetcher = this.createXTextFetcher();
    if (isXUrl(cleanUrl)) {
      const xRes = await fetchXContent(cleanUrl, fetcher, {
        timeoutMs: 15_000,
        imageTokenMode: "markdown",
      });
      const localized = await this.localizeXImagesInMarkdown(xRes.markdown, xRes.imageUrls);
      return { title: xRes.title, markdown: localized };
    }

    try {
      const resp = await this.requestWithTimeout(
        cleanUrl,
        {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        12_000
      );
      if (resp.status >= 200 && resp.status < 300 && resp.text) {
        const md = extractArticleMarkdownFromHtml(resp.text, cleanUrl);
        if (md) {
          let title = "";
          try {
            const doc = new DOMParser().parseFromString(resp.text, "text/html");
            title =
              doc.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() ||
              doc.title?.trim() ||
              "";
          } catch {
            title = "";
          }
          return { title, markdown: md };
        }
      }
    } catch {
      // fall through to Jina Reader fallback
    }

    const jinaUrl = buildSafeJinaFallbackUrl(parsedUrl);
    if (jinaUrl) {
      const jina = await fetchJinaMarkdown(jinaUrl, fetcher, {
        timeoutMs: 12_000,
        imageTokenMode: "markdown",
      });
      if (jina) return { title: jina.title, markdown: jina.markdown };
    }
    throw new Error("未能从该网页提取到有效正文内容");
  }

  markRead(itemId: string, read = true): void {
    if (read) {
      if (this.readSet.has(itemId)) return;
      this.readSet.add(itemId);
    } else {
      if (!this.readSet.has(itemId)) return;
      this.readSet.delete(itemId);
    }
    this.scheduleSaveCache();
    this.emit();
  }

  markAllRead(itemIds: string[]): void {
    let changed = false;
    for (const id of itemIds) {
      if (!this.readSet.has(id)) {
        this.readSet.add(id);
        changed = true;
      }
    }
    if (changed) {
      this.scheduleSaveCache();
      this.emit();
    }
  }

  toggleStar(itemId: string): boolean {
    let next = false;
    if (this.starredSet.has(itemId)) {
      this.starredSet.delete(itemId);
      next = false;
    } else {
      this.starredSet.add(itemId);
      next = true;
    }
    this.scheduleSaveCache();
    this.emit();
    return next;
  }

  async clearCache(): Promise<void> {
    this.cache = {
      version: 3,
      feedStates: {},
      itemsByFeed: {},
      readIds: [],
      starredIds: Array.from(this.starredSet),
      remoteBodies: {},
      remoteRewrites: {},
      aiSummaries: {},
      aiTranslations: {},
    };
    this.localBodies = {};
    this.localBodiesLoaded = true;
    this.readSet.clear();
    this.markItemsDirty();
    await this.flushCacheNow();
    await this.flushBodiesNow();
    this.emit();
    new Notice("已清空本地 RSS 缓存");
  }

  getCachedRemoteBody(itemId: string): string | null {
    return this.cache.remoteBodies[itemId] || null;
  }

  getCachedRemoteRewrite(itemId: string): RemoteRewriteContent | null {
    return this.cache.remoteRewrites[itemId] || null;
  }

  getCachedAiSummary(itemId: string): string | null {
    return this.cache.aiSummaries[itemId] || null;
  }

  getCachedAiTranslation(itemId: string): string | null {
    return this.cache.aiTranslations[itemId] || null;
  }

  getCachedProxiedImageUrl(rawImageUrl: string): string | null {
    return this.imageBlobCache.get(rawImageUrl) ?? null;
  }

  async fetchProxiedImageUrl(
    rawImageUrl: string,
    refererPageUrl?: string
  ): Promise<string | null> {
    const url = (rawImageUrl || "").trim();
    if (!/^https?:\/\//i.test(url)) return null;

    const existing = this.imageBlobCache.get(url);
    if (existing) return existing;

    const inflight = this.imageBlobInflight.get(url);
    if (inflight) return inflight;

    const task = this.resolveProxiedImageBlob(url, refererPageUrl).finally(() => {
      this.imageBlobInflight.delete(url);
    });
    this.imageBlobInflight.set(url, task);
    return task;
  }

  private async resolveProxiedImageBlob(
    url: string,
    refererPageUrl?: string
  ): Promise<string | null> {
    const targetUrl = unwrapWechatImageProxyUrl(url) || url;
    const candidateUrls = targetUrl !== url ? [targetUrl, url] : [url];
    const referers: string[] = [];
    const pushOrigin = (candidate?: string) => {
      if (!candidate) return;
      try {
        const u = new URL(candidate);
        if (u.protocol === "http:" || u.protocol === "https:") {
          const originRef = `${u.origin}/`;
          if (!referers.includes(originRef)) referers.push(originRef);
        }
      } catch {
        // ignore invalid url
      }
    };

    pushOrigin(refererPageUrl);
    pushOrigin(targetUrl);
    referers.push("");

    for (const fetchUrl of candidateUrls) {
      for (const ref of referers) {
        try {
          const headers: Record<string, string> = {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
            Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
          };
          if (ref) headers.Referer = ref;

          const resp = await this.requestWithTimeout(fetchUrl, headers, 12_000);
          if (resp.status < 200 || resp.status >= 300) continue;

          const buf = resp.arrayBuffer;
          if (!buf || buf.byteLength === 0) continue;

          const rawType = (getHeaderCaseInsensitive(resp.headers, "content-type") || "")
            .split(";")[0]
            .trim()
            .toLowerCase();
          if (
            rawType.startsWith("text/") ||
            rawType.startsWith("application/json") ||
            rawType.startsWith("application/xml")
          ) {
            continue;
          }

          const blob = new Blob([buf], { type: rawType || "image/jpeg" });
          const blobUrl = URL.createObjectURL(blob);
          this.imageBlobCache.set(url, blobUrl);
          if (this.imageBlobCache.size > MAX_IMAGE_BLOB_CACHE) {
            const oldestKey = this.imageBlobCache.keys().next().value;
            if (oldestKey) {
              const oldestUrl = this.imageBlobCache.get(oldestKey);
              this.imageBlobCache.delete(oldestKey);
              if (oldestUrl) {
                try {
                  URL.revokeObjectURL(oldestUrl);
                } catch {
                  // ignore revoke errors
                }
              }
            }
          }
          return blobUrl;
        } catch {
          // try next Referer strategy
        }
      }
    }
    return null;
  }

  async fetchRemoteEntryDetail(item: RssItem, force = false): Promise<string> {
    if (!item.remoteEntryId) {
      throw new Error("该条目不支持云端正文拉取");
    }
    const cached = !force ? this.cache.remoteBodies[item.id] : undefined;
    if (cached) return cached;

    const origin = item.remoteOrigin || this.getCuratedApiOrigin();
    const resp = await this.requestWithTimeout(
      `${origin}/api/entry/${encodeURIComponent(item.remoteEntryId)}`,
      { "User-Agent": USER_AGENT, Accept: "application/json" },
      12_000
    );
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`拉取云端正文失败：HTTP ${resp.status}`);
    }
    const data = JSON.parse(resp.text || "{}") as {
      entry?: { content?: string; summary?: string };
    };
    const rawContent = (data.entry?.content || data.entry?.summary || "").trim();
    if (!rawContent) {
      throw new Error("云端正文为空");
    }
    const looksLikeHtml = /<(?:p|div|article|section|h[1-6]|img|ul|ol|blockquote|br|pre|code)\b/i.test(rawContent);
    let md = looksLikeHtml
      ? htmlToCleanMarkdown(sanitizeFeedHtml(rawContent, item.link || origin)) || rawContent
      : rawContent;
    md = md.replace(
      /https:\/\/wechat2rss\.bestblogs\.dev\/link-proxy\/?[^\s)"'<>]+/gi,
      (m) => unwrapWechatProxyUrl(m)
    );
    this.cache.remoteBodies[item.id] = md;
    this.scheduleSaveCache();
    return md;
  }

  async fetchRemoteRewrite(item: RssItem): Promise<RemoteRewriteContent | null> {
    if (!item.remoteEntryId) return null;
    const cached = this.cache.remoteRewrites[item.id];
    if (cached) return cached;

    const origin = item.remoteOrigin || this.getCuratedApiOrigin();
    const resp = await this.requestWithTimeout(
      `${origin}/api/entry/${encodeURIComponent(item.remoteEntryId)}/rewrite`,
      { "User-Agent": USER_AGENT, Accept: "application/json" },
      12_000
    );
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`拉取云端精读失败：HTTP ${resp.status}`);
    }
    const data = JSON.parse(resp.text || "{}") as {
      rewrite?: { title?: string; body?: string } | null;
    };
    if (!data.rewrite?.body) {
      return null;
    }
    const rewrite: RemoteRewriteContent = {
      title: data.rewrite.title?.trim() || undefined,
      body: data.rewrite.body.trim(),
    };
    this.cache.remoteRewrites[item.id] = rewrite;
    this.scheduleSaveCache();
    return rewrite;
  }

  getItemMarkdownBody(item: RssItem): string {
    if (this.cache.remoteBodies[item.id]) {
      return this.cache.remoteBodies[item.id];
    }
    const htmlBody = item.contentHtml || this.localBodies[item.id] || "";
    if (htmlBody) {
      const md = htmlToCleanMarkdown(htmlBody);
      if (md) return md;
    }
    return item.summaryZh || item.summary || `查看原文：${item.link}`;
  }

  async getItemMarkdownBodyAsync(item: RssItem): Promise<string> {
    if (!this.cache.remoteBodies[item.id] && !item.contentHtml) {
      await this.ensureBodiesStoreLoaded();
    }
    return this.getItemMarkdownBody(item);
  }

  async clipItemToVault(
    item: RssItem,
    bodyMarkdown?: string,
    aiSummary?: string,
    openAfter = false
  ): Promise<TFile> {
    if (!bodyMarkdown && !item.contentHtml && !this.cache.remoteBodies[item.id]) {
      await this.ensureBodiesStoreLoaded();
    }
    const rawBody = (bodyMarkdown || this.getItemMarkdownBody(item)).trim();
    const body =
      isXUrl(item.link) || /https?:\/\/(?:[a-z0-9-]+\.)*twimg\.com\//i.test(rawBody)
        ? await this.localizeXImagesInMarkdown(rawBody)
        : rawBody;
    const parts: string[] = [];
    parts.push(`- 订阅源：${item.channelName}`);
    if (item.author) parts.push(`- 作者：${item.author}`);
    parts.push(`- 发布时间：${new Date(item.publishedAt).toLocaleString()}`);
    if (item.categories.length > 0) parts.push(`- 分类：${item.categories.join("、")}`);
    if (aiSummary?.trim()) {
      parts.push("", "## AI 速读提炼", "", aiSummary.trim());
    }
    parts.push("", "## 正文内容", "", body);

    return this.plugin.captureService.capture({
      type: "clip",
      title: item.titleZh || item.title,
      url: item.link,
      content: parts.join("\n"),
      openAfter,
    });
  }

  private async localizeXImagesInMarkdown(markdown: string, extraUrls: string[] = []): Promise<string> {
    const found = new Set<string>(extraUrls);
    const imgRe = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = imgRe.exec(markdown)) !== null) {
      if (/^https?:\/\/([a-z0-9-]+\.)*twimg\.com\//i.test(m[1])) {
        found.add(m[1]);
      }
    }
    const urls = Array.from(found).slice(0, 30);
    if (urls.length === 0) return markdown;

    const clipFolder = normalizePath(this.plugin.settings.clipFolder || "剪藏文件");
    const mediaFolder = normalizePath(`${clipFolder}/assets`);
    try {
      await ensureFolderExists(this.plugin.app, mediaFolder);
    } catch {
      return markdown;
    }

    const dayPrefix = new Date().toISOString().slice(0, 10);
    const localPathByUrl = new Map<string, string>();
    let cursor = 0;
    const workerCount = Math.min(5, urls.length);

    const downloadOne = async (rawUrl: string): Promise<string | null> => {
      let hash = 2166136261;
      for (let i = 0; i < rawUrl.length; i++) {
        hash ^= rawUrl.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      const shortHash = (hash >>> 0).toString(36);
      const candidates = buildXImageDownloadCandidates(rawUrl);
      for (const candidate of candidates) {
        const timeoutMs = candidates.length > 1 && candidate === candidates[0] ? 5_000 : 10_000;
        try {
          const resp = await this.requestWithTimeout(
            candidate,
            {
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            },
            timeoutMs
          );
          const bytes = resp.arrayBuffer;
          if (resp.status === 200 && bytes && bytes.byteLength > 0) {
            const ct = String(resp.headers?.["content-type"] || resp.headers?.["Content-Type"] || "").toLowerCase();
            let ext = "jpg";
            if (ct.includes("png")) ext = "png";
            else if (ct.includes("webp")) ext = "webp";
            else if (ct.includes("gif")) ext = "gif";
            else {
              const extMatch = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(rawUrl);
              const candidateExt = extMatch?.[1]?.toLowerCase() ?? "";
              if (["jpg", "jpeg", "png", "webp", "gif"].includes(candidateExt)) {
                ext = candidateExt === "jpeg" ? "jpg" : candidateExt;
              }
            }
            const destPath = normalizePath(`${mediaFolder}/x-${dayPrefix}-${shortHash}.${ext}`);
            if (!(await this.plugin.app.vault.adapter.exists(destPath))) {
              await this.plugin.app.vault.adapter.writeBinary(destPath, bytes);
            }
            return destPath;
          }
        } catch {
          // try next candidate
        }
      }
      return null;
    };

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < urls.length) {
          const targetUrl = urls[cursor++];
          const saved = await downloadOne(targetUrl);
          if (saved) localPathByUrl.set(targetUrl, saved);
        }
      })
    );

    if (localPathByUrl.size === 0) return markdown;
    return markdown.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (full, _alt: string, imgUrl: string) => {
      const saved = localPathByUrl.get(imgUrl);
      return saved ? `![[${saved}]]` : full;
    });
  }

  async sendItemToTopic(
    item: RssItem,
    angleNote?: string,
    aiSummary?: string,
    openAfter = true
  ): Promise<TFile> {
    const lines: string[] = [];
    if (angleNote?.trim()) {
      lines.push(angleNote.trim(), "");
    }
    if (aiSummary?.trim()) {
      lines.push("## AI 提炼要点", "", aiSummary.trim(), "");
    }
    if (item.summaryZh || item.summary) {
      lines.push("## 原始摘要", "", item.summaryZh || item.summary);
    }
    lines.push("", `来源：${item.channelName}`);

    return this.plugin.captureService.capture({
      type: "idea",
      title: item.titleZh || item.title,
      url: item.link,
      content: lines.join("\n").trim(),
      openAfter,
    });
  }

  async sendItemToMemo(item: RssItem, comment?: string): Promise<TFile> {
    const note = comment?.trim() ? ` — ${comment.trim()}` : "";
    const content = `[${item.titleZh || item.title}](${item.link})（${item.channelName}）${note}`;
    return this.plugin.captureService.capture({
      type: "memo",
      content,
    });
  }

  async appendExcerptToMemo(item: RssItem, excerpt: string): Promise<TFile> {
    const cleaned = excerpt.trim().replace(/\r?\n+/g, " ");
    const content = `「${cleaned}」 — 来自 [${item.titleZh || item.title}](${item.link})`;
    return this.plugin.captureService.capture({
      type: "memo",
      content,
    });
  }

  async appendExcerptToDailyNote(
    item: RssItem,
    excerpt?: string,
    note?: string
  ): Promise<{ file: TFile; deduplicated: boolean }> {
    const file = await this.plugin.captureService.openOrCreateDailyNote(false);
    const current = await this.plugin.app.vault.read(file);
    const trimmedExcerpt = (excerpt || "").trim();
    const displayTitle = item.titleZh || item.title;

    if (!trimmedExcerpt && item.link && current.includes(item.link)) {
      new Notice("今日日记已收录该文章");
      return { file, deduplicated: true };
    }

    const block = trimmedExcerpt
      ? [
          `> ${trimmedExcerpt.replace(/\r?\n/g, "\n> ")}`,
          `> —— [${displayTitle}](${item.link})（${item.channelName}）${note?.trim() ? ` · ${note.trim()}` : ""}`,
        ].join("\n")
      : `- [${displayTitle}](${item.link})（${item.channelName}）${note?.trim() ? ` — ${note.trim()}` : ""}`;

    const sectionHeaders = ["## 随手记", "## 阅读摘录"];
    let updated: string | null = null;
    for (const marker of sectionHeaders) {
      if (current.includes(marker)) {
        updated = current.replace(marker, `${marker}\n\n${block}`);
        break;
      }
    }
    if (updated === null) {
      updated = `${current.trimEnd()}\n\n## 阅读摘录\n\n${block}\n`;
    }
    await this.plugin.app.vault.modify(file, updated);
    new Notice(trimmedExcerpt ? `已摘录到今日日记：${file.basename}` : `已收入今日日记：${file.basename}`);
    return { file, deduplicated: false };
  }

  async summarizeItemWithAI(item: RssItem, markdownBody?: string, force = false): Promise<string> {
    if (!force && this.cache.aiSummaries[item.id]) {
      return this.cache.aiSummaries[item.id];
    }
    const body = (markdownBody || this.getItemMarkdownBody(item)).slice(0, 12000);
    const systemPrompt =
      "你是一个高效的中文技术与知识阅读助手。请用克制、高密度的中文总结文章，严格使用以下三段 Markdown 结构输出：\n1. **一句话结论**（不超过 50 字）\n2. **核心要点**（3 条无序列表，每条不超过 45 字）\n3. **延伸思考 / 选题角度**（1 条简短建议）";
    const userPrompt = [
      `标题：${item.titleZh || item.title}`,
      `来源：${item.channelName}`,
      `链接：${item.link}`,
      "",
      "正文：",
      body,
    ].join("\n");

    const result = await this.plugin.aiProvider.complete(systemPrompt, userPrompt);
    this.cache.aiSummaries[item.id] = result;
    this.scheduleSaveCache();
    return result;
  }

  async translateItemToChineseWithAI(
    item: RssItem,
    markdownBody?: string,
    force = false
  ): Promise<string> {
    if (!force && this.cache.aiTranslations[item.id]) {
      return this.cache.aiTranslations[item.id];
    }
    const body = (markdownBody || this.getItemMarkdownBody(item)).slice(0, 14000);
    const systemPrompt =
      "你是一位资深中英技术编辑。请将给定文章改写/翻译为流畅、准确、结构清晰的中文精读版 Markdown：保留专业英文术语（可在首次出现时括号附注）、保留代码块与链接、按逻辑补充 H2/H3 小标题，不编造原文没有的信息。";
    const userPrompt = [
      `原标题：${item.title}`,
      item.titleZh ? `中文标题参考：${item.titleZh}` : "",
      `来源：${item.channelName}`,
      `链接：${item.link}`,
      "",
      "原文内容：",
      body,
    ]
      .filter(Boolean)
      .join("\n");

    const result = await this.plugin.aiProvider.complete(systemPrompt, userPrompt);
    this.cache.aiTranslations[item.id] = result;
    this.scheduleSaveCache();
    return result;
  }

  async getVaultClipState(
    limit = 60
  ): Promise<{ items: RssItem[]; readIds: Set<string>; totalCount: number; hasMore: boolean }> {
    const clipFolder = normalizePath(this.plugin.settings.clipFolder || "剪藏文件");
    const prefix = `${clipFolder}/`;
    const allSorted = this.plugin.app.vault
      .getMarkdownFiles()
      .filter((f) => f.path.startsWith(prefix))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);

    const totalCount = allSorted.length;
    const safeLimit = Math.max(20, limit);
    const files = allSorted.slice(0, safeLimit);

    const readIds = new Set<string>();
    const items: RssItem[] = files.map((file) => {
      const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter as
        | Record<string, unknown>
        | undefined;
      const title =
        (typeof fm?.title === "string" && fm.title.trim()) ||
        file.basename.replace(/^\d{4}-\d{2}-\d{2}-/, "");
      const url = typeof fm?.url === "string" ? fm.url.trim() : "";
      const status = typeof fm?.status === "string" ? fm.status.trim().toLowerCase() : "unread";
      const rawTags = Array.isArray(fm?.tags) ? fm.tags : typeof fm?.tags === "string" ? [fm.tags] : [];
      const categories = rawTags
        .map((t) => String(t).trim())
        .filter((t) => t && t !== "剪藏")
        .slice(0, 5);
      const id = `clip_${file.path}`;
      if (status === "read" || status === "done" || status === "archived") {
        readIds.add(id);
      }

      return {
        id,
        feedUrl: `vault://${clipFolder}`,
        channelName: "库内剪藏",
        channelUrl: url || `obsidian://open?file=${encodeURIComponent(file.path)}`,
        title,
        link: url || `obsidian://open?file=${encodeURIComponent(file.path)}`,
        summary: file.path,
        contentHtml: "",
        imageUrl: "",
        categories,
        author: "",
        publishedAt: file.stat.mtime,
        domain: url ? extractDomain(url) : "vault",
        isVaultClip: true,
        vaultFilePath: file.path,
      };
    });

    return { items, readIds, totalCount, hasMore: totalCount > safeLimit };
  }

  async getVaultClipItems(): Promise<RssItem[]> {
    const { items } = await this.getVaultClipState();
    return items;
  }

  async readVaultClipMarkdown(filePath: string): Promise<string> {
    const file = this.plugin.app.vault.getAbstractFileByPath(normalizePath(filePath));
    if (!(file instanceof TFile)) {
      throw new Error(`未找到库内剪藏文件：${filePath}`);
    }
    const raw = await this.plugin.app.vault.read(file);
    return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
  }

  async setVaultClipReadStatus(filePath: string, read: boolean): Promise<void> {
    const file = this.plugin.app.vault.getAbstractFileByPath(normalizePath(filePath));
    if (!(file instanceof TFile)) return;
    await this.plugin.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.status = read ? "read" : "unread";
    });
  }
}
