import { uiAction } from "../utils/uiAction";
import { App, normalizePath, Notice, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import type { WXLinkSettings } from "../settings/types";
import { DEFAULT_WXLINK_SETTINGS } from "../settings/defaults";
import { IlinkClient, type PollResult, isVideoExt, sleep } from "./core/ilink";
import type { ArticleAsset, InboundMessage, OutboundAttachment } from "./core/types";
import { extractLinks } from "./core/article";
import { UndiciTransport } from "./core/transport-undici";
import { NodeTransport } from "./core/transport-node";
import { ObsidianTransport } from "./core/transport-obsidian";
import { StateStore, type BotState } from "./core/store";
import {
  appendOutbound,
  dayStamp,
  ensureFolder,
  importArticleUrl,
  importMessage,
  quoteBlock,
  sanitizeFileName,
  timeOfDay,
  type ImportResult,
} from "./core/importer";
import { WXLinkAgentBridge } from "./WXLinkAgentBridge";
import { WXLinkArticleTranslatePipeline } from "./WXLinkArticleTranslatePipeline";
import { ensureAgentGuide } from "./core/agent-guide";
import type { ExportedImagePage } from "../features/ArticleImageExporter";
import { sanitizeFileName as sanitizeShareFileName } from "../utils/paths";
import type { LoginOutcome } from "./core/qrlogin";
import { QrLoginModal } from "./qr-modal";
import { Outbox } from "./outbox";
import { CDN_BASE, ILINK_DEFAULT_BASE } from "./core/constants";
import {
  applyLanguage as applyWxlinkLanguage,
  buildReceiptReplies,
  buildSendFailure,
  resolvedLanguage,
  t,
  type ReceiptReplyInput,
  type UiLanguage,
} from "./i18n";
import { adoptLegacyFolderDefaults } from "./helpers";

/** typing tickets stay valid ~24h (the official SDK caches them a day); refetch after that */
const TICKET_TTL_MS = 24 * 3600_000;
const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "gif", "webp", "bmp"]);
const BINARY_EXTS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "csv",
  "txt",
  "zip",
  "tar",
  "gz",
  "mp3",
  "amr",
  "wav",
  "silk",
  "m4a",
]);

export type ConnState = "disconnected" | "connecting" | "connected" | "expired" | "error";

export interface WXLinkSendOutcome {
  ok: boolean;
  errmsg: string;
  ret: number;
  contextToken: string;
}

export interface WXLinkOutboxItem {
  path: string;
  name: string;
  ext: string;
  isFailedSidecar: boolean;
  failedReason?: string;
  alreadySent?: boolean;
}

export interface ArticleExtractFailure {
  url: string;
  reason: string;
}

export interface ArticleExtractBatchResult {
  urls: string[];
  saved: ArticleAsset[];
  failures: ArticleExtractFailure[];
}

export interface ArticleExtractOptions {
  articleFolder?: string;
  groupArticlesByAccount?: boolean;
  maxUrls?: number;
  onProgress?: (info: { index: number; total: number; url: string }) => void;
}

export class WXLinkService {
  private app: App;
  store!: StateStore;
  private client: IlinkClient | null = null;
  /** The gateway accepts undici's fetch stack; Node's http/https stack gets 412.
   * CDN downloads use NodeTransport: the live voice CDN response hangs in
   * undici but completes through Node's https stack. */
  private transport = new UndiciTransport();
  private articleTransport = new NodeTransport();
  private obsidianTransport = new ObsidianTransport();
  private polling = false;
  private stopRequested = false;
  private pollGeneration = 0;
  private connState: ConnState = "disconnected";
  private stateListeners = new Set<() => void>();
  private outbox: Outbox | null = null;
  readonly agentBridge: WXLinkAgentBridge;
  readonly translatePipeline: WXLinkArticleTranslatePipeline;

  constructor(private plugin: VaultPilotPlugin) {
    this.app = plugin.app;
    this.agentBridge = new WXLinkAgentBridge(plugin, this);
    this.translatePipeline = new WXLinkArticleTranslatePipeline(plugin, this);
  }

  get settings(): WXLinkSettings {
    return this.plugin.settings.wxlink;
  }

  async init(): Promise<void> {
    await this.adoptLegacyFolders();
    applyWxlinkLanguage(this.settings.language);
    const pluginDir =
      this.plugin.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
    const stateFile = normalizePath(`${pluginDir}/wxlink-state.json`);
    const legacyFile = normalizePath(`${this.app.vault.configDir}/plugins/welink/state.json`);
    this.store = new StateStore(this.app, stateFile, legacyFile);
    await this.store.init();
    this.outbox = new Outbox(this.app);
    await this.ensureFolders();
  }

  onLayoutReady(): void {
    if (this.settings.enabled && this.store.get().token) {
      void this.startPollLoop();
    } else {
      this.setConn("disconnected");
    }
  }

  dispose(): void {
    this.agentBridge.dispose();
    this.translatePipeline.dispose();
    this.disconnect();
    this.transport.shutdown();
    if (this.store) void this.store.saveNow();
  }

  private async adoptLegacyFolders(): Promise<void> {
    const adapter = this.app.vault.adapter;
    const next = adoptLegacyFolderDefaults(
      this.settings,
      DEFAULT_WXLINK_SETTINGS.inboxFolder,
      await adapter.exists("WeLink"),
      await adapter.exists(DEFAULT_WXLINK_SETTINGS.inboxFolder),
    );
    if (next === this.settings) return;
    this.plugin.settings.wxlink = next;
    await this.plugin.saveSettings();
  }

  applyLanguage(lang: UiLanguage): void {
    applyWxlinkLanguage(lang);
    uiAction(() => ensureAgentGuide(this.app, this.settings, resolvedLanguage()), "微信通道指引更新失败，请重试")();
    this.notifyChange();
  }

  async ensureFolders(): Promise<void> {
    const s = this.settings;
    for (const folder of [
      s.inboxFolder,
      s.singleNoteFolder,
      s.articleFolder,
      s.attachmentFolder,
      s.outboxFolder,
    ]) {
      try {
        await ensureFolder(this.app, folder);
      } catch {
        /* a missing folder is only a problem when a message actually needs it */
      }
    }
    await ensureAgentGuide(this.app, s, resolvedLanguage());
  }

  refreshAgentGuide(): void {
    uiAction(() => ensureAgentGuide(this.app, this.settings, resolvedLanguage()), "微信通道指引更新失败，请重试")();
  }

  private notifyChange(): void {
    for (const listener of this.stateListeners) listener();
  }

  emitStateChange(): void {
    this.notifyChange();
  }

  async keepTyping(userId: string, contextToken: string): Promise<void> {
    await this.showTyping(userId, contextToken);
  }

  async stopTyping(userId: string): Promise<void> {
    await this.stopTypingFor(userId);
  }

  private setConn(s: ConnState): void {
    const changed = this.connState !== s;
    this.connState = s;
    if (changed) this.notifyChange();
  }

  onStateChange(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  getConnState(): ConnState {
    return this.connState;
  }

  getState(): BotState {
    return this.store.get();
  }

  isPolling(): boolean {
    return this.polling;
  }

  hasSendCredential(): boolean {
    const st = this.store.get();
    const to = st.scannedUser.trim();
    return Boolean(to && (st.contextTokens[to] ?? "").trim());
  }

  getTransport(): UndiciTransport {
    return this.transport;
  }

  getApiBase(): string {
    return ILINK_DEFAULT_BASE;
  }

  applyLogin(out: LoginOutcome): void {
    if (this.polling) this.disconnect();
    this.store.update((st) => {
      st.token = out.token;
      st.botId = out.botId;
      st.baseUrl = out.baseUrl;
      st.scannedUser = out.scannedUser;
      st.cursor = "";
      st.contextTokens = {};
      st.pausedUntil = 0;
      st.lastError = "";
    });
    void this.store.saveNow();
    this.notifyChange();
    void this.startPollLoop();
  }

  clearCredentials(): void {
    this.store.update((st) => {
      st.token = "";
      st.botId = "";
      st.baseUrl = "";
      st.scannedUser = "";
      st.cursor = "";
      st.contextTokens = {};
      st.pausedUntil = 0;
      st.lastError = "";
    });
    void this.store.saveNow();
    this.setConn("disconnected");
    this.notifyChange();
  }

  startLogin(onDone?: () => void): void {
    new QrLoginModal(this.app, this.transport, ILINK_DEFAULT_BASE, (out) => {
      this.applyLogin(out);
      new Notice(t("notice.loggedIn"));
      onDone?.();
    }).open();
  }

  async logout(): Promise<void> {
    this.disconnect();
    this.clearCredentials();
    new Notice(t("notice.loggedOut"));
  }

  async connect(): Promise<void> {
    const st = this.store.get();
    if (!st.token) {
      this.startLogin();
      return;
    }
    if (!this.polling) await this.startPollLoop();
  }

  disconnect(): void {
    this.translatePipeline.cancel();
    this.stopAllTyping().catch(() => {});
    this.stopRequested = true;
    this.pollGeneration++;
    this.polling = false;
    this.client = null;
    this.setConn("disconnected");
  }

  async sendDirectText(
    text: string,
    opts?: { to?: string; contextToken?: string; skipDailyNote?: boolean }
  ): Promise<WXLinkSendOutcome> {
    const st = this.store.get();
    const to = (opts?.to ?? st.scannedUser).trim();
    if (!to || !st.token.trim()) {
      return { ok: false, errmsg: t("sendTest.notBound"), ret: 0, contextToken: "" };
    }
    const client = this.client ?? this.makeClient();
    const contextToken = opts?.contextToken ?? st.contextTokens[to] ?? "";
    const res = await client.sendText(to, text, contextToken);
    if (res.ok && this.settings.dailyNotes && !opts?.skipDailyNote) {
      const now = Date.now();
      await ensureFolder(this.app, this.settings.inboxFolder);
      await appendOutbound(this.app, this.settings.inboxFolder, now, to, [
        `**${timeOfDay(now)}** · ${t("importer.sent")}`,
        "",
        ...quoteBlock(text),
      ]);
    }
    if (res.ok) this.notifyChange();
    return {
      ok: res.ok,
      errmsg: res.errmsg.trim() || res.raw || "",
      ret: res.ret,
      contextToken,
    };
  }

  /** Uploads and sends an in-memory image buffer directly to WeChat via IlinkClient.sendMedia. */
  async sendImageBytes(
    name: string,
    data: Uint8Array,
    opts?: { to?: string; contextToken?: string; skipDailyNote?: boolean }
  ): Promise<WXLinkSendOutcome> {
    const st = this.store.get();
    const to = (opts?.to ?? st.scannedUser).trim();
    if (!to || !st.token.trim()) {
      return { ok: false, errmsg: t("sendTest.notBound"), ret: 0, contextToken: "" };
    }
    const client = this.client ?? this.makeClient();
    const contextToken = opts?.contextToken ?? st.contextTokens[to] ?? "";
    const res = await client.sendMedia(to, { kind: "image", name, data }, contextToken);
    if (res.ok && this.settings.dailyNotes && !opts?.skipDailyNote) {
      const now = Date.now();
      await ensureFolder(this.app, this.settings.inboxFolder);
      await appendOutbound(this.app, this.settings.inboxFolder, now, to, [
        `**${timeOfDay(now)}** · ${t("importer.sent")}`,
        "",
        ...quoteBlock(`[分享图片] ${name}`),
      ]);
    }
    if (res.ok) this.notifyChange();
    return {
      ok: res.ok,
      errmsg: res.errmsg.trim() || res.raw || "",
      ret: res.ret,
      contextToken,
    };
  }

  /** Uploads and sends an in-memory binary file directly to WeChat (preserves lossless PNG quality). */
  async sendFileBytes(
    name: string,
    data: Uint8Array,
    opts?: { to?: string; contextToken?: string; skipDailyNote?: boolean }
  ): Promise<WXLinkSendOutcome> {
    const st = this.store.get();
    const to = (opts?.to ?? st.scannedUser).trim();
    if (!to || !st.token.trim()) {
      return { ok: false, errmsg: t("sendTest.notBound"), ret: 0, contextToken: "" };
    }
    const client = this.client ?? this.makeClient();
    const contextToken = opts?.contextToken ?? st.contextTokens[to] ?? "";
    const res = await client.sendMedia(to, { kind: "file", name, data }, contextToken);
    if (res.ok && this.settings.dailyNotes && !opts?.skipDailyNote) {
      const now = Date.now();
      await ensureFolder(this.app, this.settings.inboxFolder);
      await appendOutbound(this.app, this.settings.inboxFolder, now, to, [
        `**${timeOfDay(now)}** · ${t("importer.sent")}`,
        "",
        ...quoteBlock(`[高清长图文件] ${name}`),
      ]);
    }
    if (res.ok) this.notifyChange();
    return {
      ok: res.ok,
      errmsg: res.errmsg.trim() || res.raw || "",
      ret: res.ret,
      contextToken,
    };
  }

  /** Sends exported PNG share image(s) to WeChat: single image if <=12000px & <=8MB, lossless file if taller, or ordered batch if paged. */
  async sendImagesToWeChat(
    pages: ExportedImagePage[],
    baseTitle: string,
    opts?: {
      to?: string;
      contextToken?: string;
      maxImages?: number;
      delayMs?: number;
      signal?: AbortSignal;
      onProgress?: (sent: number, total: number) => void;
    }
  ): Promise<{ sent: number; total: number; truncated: number; sentAsFile: boolean; errors: string[] }> {
    opts?.signal?.throwIfAborted();
    const safeBase = sanitizeShareFileName(baseTitle) || "share";
    if (pages.length === 1) {
      const page = pages[0];
      const useLosslessFile = page.height > 12000 || page.arrayBuffer.byteLength > 8 * 1024 * 1024;
      const filename = useLosslessFile ? `${safeBase}-bilingual.png` : `${safeBase}.png`;
      const bytes = new Uint8Array(page.arrayBuffer);
      const outcome = useLosslessFile
        ? await this.sendFileBytes(filename, bytes, { to: opts?.to, contextToken: opts?.contextToken })
        : await this.sendImageBytes(filename, bytes, { to: opts?.to, contextToken: opts?.contextToken });
      opts?.onProgress?.(1, 1);
      return outcome.ok
        ? { sent: 1, total: 1, truncated: 0, sentAsFile: useLosslessFile, errors: [] }
        : {
            sent: 0,
            total: 1,
            truncated: 0,
            sentAsFile: useLosslessFile,
            errors: [outcome.errmsg || "发送失败"],
          };
    }

    const cap = opts?.maxImages && opts.maxImages > 0 ? opts.maxImages : pages.length;
    const limit = Math.min(pages.length, cap);
    const truncated = Math.max(0, pages.length - limit);
    const delayMs = opts?.delayMs ?? 650;
    const errors: string[] = [];
    let sent = 0;

    for (let i = 0; i < limit; i++) {
      opts?.signal?.throwIfAborted();
      const suffix = `-${String(i + 1).padStart(2, "0")}`;
      const filename = `${safeBase}${suffix}.png`;
      const outcome = await this.sendImageBytes(filename, new Uint8Array(pages[i].arrayBuffer), {
        to: opts?.to,
        contextToken: opts?.contextToken,
      });
      if (outcome.ok) {
        sent++;
      } else {
        errors.push(`第 ${i + 1} 张: ${outcome.errmsg || "发送失败"}`);
      }
      opts?.onProgress?.(i + 1, limit);
      if (i + 1 < limit && delayMs > 0) {
        await sleep(delayMs);
      }
    }

    return { sent, total: limit, truncated, sentAsFile: false, errors };
  }

  async sendTestMessage(text: string): Promise<WXLinkSendOutcome> {
    return this.sendDirectText(text);
  }

  async queueOutboxText(content: string, filename?: string): Promise<string> {
    const trimmed = content.trim();
    if (!trimmed) throw new Error("发送内容不能为空");
    await ensureFolder(this.app, this.settings.outboxFolder);
    const stamp = `${dayStamp(Date.now())}-${timeOfDay(Date.now()).replace(":", "")}-${Date.now().toString().slice(-4)}`;
    const baseName = sanitizeFileName((filename ?? "").replace(/\.md$/i, "").trim() || `msg-${stamp}`);
    let targetPath = normalizePath(`${this.settings.outboxFolder}/${baseName}.md`);
    let idx = 1;
    while (await this.app.vault.adapter.exists(targetPath)) {
      targetPath = normalizePath(`${this.settings.outboxFolder}/${baseName}_${idx++}.md`);
    }
    await this.app.vault.adapter.write(targetPath, trimmed);
    this.notifyChange();
    if (this.store.get().token && this.connState === "connected") {
      await this.flushOutboxNow();
    }
    return targetPath;
  }

  async sendVaultFile(file: TFile): Promise<WXLinkSendOutcome> {
    const st = this.store.get();
    const to = st.scannedUser.trim();
    if (!to || !st.token.trim()) {
      return { ok: false, errmsg: t("sendTest.notBound"), ret: 0, contextToken: "" };
    }
    const ext = file.extension.toLowerCase();
    if (ext === "md") {
      const raw = await this.app.vault.read(file);
      const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim() || raw.trim();
      if (!body) {
        return { ok: false, errmsg: "文件内容为空", ret: -1, contextToken: st.contextTokens[to] ?? "" };
      }
      return this.sendDirectText(body);
    }

    const kind: OutboundAttachment["kind"] | null = IMAGE_EXTS.has(ext)
      ? "image"
      : isVideoExt(ext)
        ? "video"
        : BINARY_EXTS.has(ext)
          ? "file"
          : null;
    if (!kind) {
      return {
        ok: false,
        errmsg: `不支持的文件类型: .${ext}`,
        ret: -1,
        contextToken: st.contextTokens[to] ?? "",
      };
    }
    const data = new Uint8Array(await this.app.vault.readBinary(file));
    const client = this.client ?? this.makeClient();
    const contextToken = st.contextTokens[to] ?? "";
    const res = await client.sendMedia(to, { kind, name: file.name, data }, contextToken);
    if (res.ok && this.settings.dailyNotes) {
      const now = Date.now();
      await ensureFolder(this.app, this.settings.inboxFolder);
      const linkLine = kind === "image" ? `![[${file.path}]]` : `[[${file.path}|${file.name}]]`;
      await appendOutbound(this.app, this.settings.inboxFolder, now, to, [
        `**${timeOfDay(now)}** · ${t("importer.sent")}`,
        "",
        ...quoteBlock(linkLine),
      ]);
    }
    if (res.ok) this.notifyChange();
    return {
      ok: res.ok,
      errmsg: res.errmsg.trim() || res.raw || "",
      ret: res.ret,
      contextToken,
    };
  }

  async flushOutboxNow(): Promise<number> {
    if (!this.outbox) return 0;
    const st = this.store.get();
    if (!st.token.trim() || !st.scannedUser.trim()) return 0;
    const client = this.client ?? this.makeClient();
    const count = await this.outbox.flush(
      client,
      this.store,
      this.settings.outboxFolder,
      this.settings.inboxFolder,
      this.settings.attachmentFolder,
      this.settings.deleteOutboxAfterSend,
      this.settings.dailyNotes,
    );
    await this.store.saveNow();
    this.notifyChange();
    return count;
  }

  private makeClient(): IlinkClient {
    const st = this.store.get();
    return new IlinkClient(
      this.transport,
      {
        baseUrl: st.baseUrl || ILINK_DEFAULT_BASE,
        cdnBase: CDN_BASE,
      },
      st.token,
      this.articleTransport,
    );
  }

  private async startPollLoop(): Promise<void> {
    if (this.polling) return;
    const generation = ++this.pollGeneration;
    this.polling = true;
    this.stopRequested = false;
    this.client = this.makeClient();
    this.setConn("connecting");

    let backoff = 1000;
    let resetStreak = 0;
    let typingFor = "";
    try {
      while (this.polling && !this.stopRequested && generation === this.pollGeneration) {
        const store = this.store;
        if (!store) break;
        const st = store.get();

        if (st.pausedUntil > Date.now()) {
          this.setConn("expired");
          await sleep(5000);
          continue;
        }

        const result: PollResult = await this.client.poll(st.cursor);
        if (generation !== this.pollGeneration || this.stopRequested) break;

        if (result.sessionExpired) {
          store.update((s) => {
            if (s.pausedUntil <= Date.now()) {
              s.pausedUntil = Date.now() + 3600_000;
              s.lastError = t("error.sessionExpired");
            }
          });
          this.setConn("expired");
          new Notice(t("notice.sessionExpired"));
          await sleep(30_000);
          continue;
        }

        if (result.resetCursor) {
          resetStreak++;
          store.update((s) => {
            s.cursor = "";
            s.lastError = "";
          });
          this.setConn("connecting");
          await sleep(Math.min(2000 * 2 ** (resetStreak - 1), 30_000));
          continue;
        }

        if (result.error) {
          store.update((s) => {
            s.lastError = result.error ?? "";
          });
          this.setConn("error");
          await sleep(backoff);
          backoff = Math.min(backoff * 2, 30_000);
          continue;
        }

        backoff = 1000;
        resetStreak = 0;
        this.setConn("connected");
        store.update((s) => {
          if (s.lastError !== "") s.lastError = "";
        });

        if (result.cursor && result.cursor !== st.cursor) {
          store.update((s) => {
            s.cursor = result.cursor ?? "";
          });
        }

        const receipts: ReceiptReplyInput[] = [];
        for (const msg of result.messages) {
          if (generation !== this.pollGeneration || this.stopRequested) break;
          receipts.push(...(await this.handleInbound(msg)));
          typingFor = msg.from;
        }
        if (generation !== this.pollGeneration || this.stopRequested) break;

        if (typingFor && !this.agentBridge.isBusy() && !this.translatePipeline.isBusy()) {
          const tFor = typingFor;
          typingFor = "";
          await this.stopTypingFor(tFor);
        } else {
          typingFor = "";
        }
        if (generation !== this.pollGeneration || this.stopRequested) break;

        if (receipts.length) {
          await this.sendReceiptReplies(receipts);
        }
        if (generation !== this.pollGeneration || this.stopRequested) break;

        let outboxProcessed = 0;
        try {
          outboxProcessed =
            (await this.outbox?.flush(
              this.client,
              store,
              this.settings.outboxFolder,
              this.settings.inboxFolder,
              this.settings.attachmentFolder,
              this.settings.deleteOutboxAfterSend,
              this.settings.dailyNotes,
            )) ?? 0;
        } catch {
          /* send failures must not block polling */
        }

        void store.saveNow();
        if (result.messages.length > 0 || outboxProcessed > 0) {
          this.notifyChange();
        }
      }
    } catch {
      // 文件/接收处理也可能抛错；当前轮失败必须释放 polling，旧轮取消不能覆盖新连接。
      if (generation === this.pollGeneration && !this.stopRequested) {
        console.error("[VaultPilot] WXLink polling failed");
        this.store.update((state) => { state.lastError = "微信通道处理失败，请重新连接"; });
        this.setConn("error");
        new Notice("微信通道处理失败，请重新连接");
      }
    } finally {
      if (generation === this.pollGeneration) {
        this.polling = false;
        this.notifyChange();
      }
    }
  }

  private async handleInbound(msg: InboundMessage): Promise<ReceiptReplyInput[]> {
    const generation = this.pollGeneration;
    const store = this.store;
    if (!store) return [];

    const scanned = store.get().scannedUser.trim();
    if (scanned && msg.from !== scanned) return [];

    const key = `${msg.from}|${msg.messageId}|${msg.timeMs}`;
    if (store.seen(key)) return [];

    const tok = (msg.raw.context_token ?? "").trim();
    if (tok) {
      store.update((s) => {
        s.contextTokens[msg.from] = tok;
      });
    }

    if (this.settings.notifyOnMessage) {
      const preview =
        msg.text.slice(0, 40) || `[${t("notice.attachments", { n: msg.attachments.length })}]`;
      new Notice(`${t("notice.prefix")}: ${preview}`);
    }

    const agentRoute = this.agentBridge.matchInbound(msg);
    if (agentRoute) {
      if (this.settings.dailyNotes && msg.text.trim()) {
        await ensureFolder(this.app, this.settings.inboxFolder);
        await appendOutbound(this.app, this.settings.inboxFolder, msg.timeMs, msg.from, [
          `**${timeOfDay(msg.timeMs)}** · ${t("importer.received")}`,
          "",
          ...quoteBlock(msg.text),
        ]);
      }
      this.agentBridge.enqueueWeChatTask(agentRoute, msg.from, tok, msg.text);
      return [];
    }

    await this.showTyping(msg.from, tok);

    if (this.settings.autoImport) {
      let result: ImportResult | null = null;
      try {
        result = await importMessage(this.app, this.articleTransport, msg, {
          inboxFolder: this.settings.inboxFolder,
          dailyNotes: this.settings.dailyNotes,
          attachmentFolder: this.settings.attachmentFolder,
          articleFolder: this.settings.articleFolder,
          singleNoteFolder: this.settings.singleNoteFolder,
          singleNoteMarker: this.settings.singleNoteMarker,
          fetchArticles: this.settings.fetchArticles,
          linkFetchScope: this.settings.linkFetchScope,
          groupArticlesByAccount: this.settings.groupArticlesByAccount,
          xTransport: this.obsidianTransport,
        });
      } catch (e) {
        new Notice(t("notice.importFailed", { err: String((e as Error)?.message ?? e) }));
      }
      if (generation === this.pollGeneration && !this.stopRequested &&
          result?.articleAssets.length && this.settings.autoTranslateImages) {
        this.translatePipeline.enqueueImportedArticles(result.articleAssets, {
          from: msg.from,
          contextToken: tok,
          userText: msg.text,
        });
      }
      if (this.settings.autoReply) {
        return [
          result
            ? {
                ok: result.appended,
                dailyNotesDisabled: !this.settings.dailyNotes,
                appended: result.appended,
                dailyNote: result.dailyNote,
                attachments: result.attachments,
                attachmentFailures: result.attachmentFailures,
                linkCount: result.linkCount,
                articleAssets: result.articleAssets,
                singleNote: result.singleNote,
                articleFailures: result.articleFailures,
              }
            : {
                ok: false,
                appended: false,
                dailyNote: "",
                attachments: [],
                attachmentFailures: [],
                linkCount: 0,
                articleAssets: [],
                articleFailures: [],
              },
        ];
      }
    }
    return [];
  }

  private async sendReceiptReplies(receipts: ReceiptReplyInput[]): Promise<void> {
    try {
      if (!receipts.length) return;
      const to = this.store.get().scannedUser.trim();
      if (!to) return;
      const client = this.client ?? this.makeClient();
      const contextToken = this.store.get().contextTokens[to] ?? "";
      const lines = buildReceiptReplies(receipts);
      if (!lines.length) return;

      const res = await client.sendText(to, lines.join("\n"), contextToken);
      if (res.ok && this.settings.dailyNotes) {
        await appendOutbound(this.app, this.settings.inboxFolder, Date.now(), to, [
          `**${timeOfDay(Date.now())}** · ${t("importer.sent")}`,
          "",
          ...quoteBlock(lines.join("\n")),
        ]);
      } else if (!res.ok && this.settings.notifyOnMessage) {
        new Notice(
          t("sendTest.failed", { err: buildSendFailure(res.errmsg, res.ret, contextToken) }),
          10000,
        );
      }
    } catch {
      /* receipt replies are best-effort */
    }
  }

  private async showTyping(userId: string, contextToken: string): Promise<void> {
    try {
      const client = this.client ?? this.makeClient();
      const cached = this.store.get().typingTickets[userId];
      let ticket = cached && Date.now() - cached.at < TICKET_TTL_MS ? cached.ticket : "";
      if (!ticket) {
        const cfg = await client.getConfig(userId, contextToken);
        if (!cfg.typingTicket) return;
        ticket = cfg.typingTicket;
        this.store.update((s) => {
          s.typingTickets[userId] = { ticket, at: Date.now() };
        });
      }
      if (!(await client.sendTyping(userId, ticket, true))) {
        this.store.update((s) => {
          delete s.typingTickets[userId];
        });
        const cfg = await client.getConfig(userId, contextToken);
        if (!cfg.typingTicket) return;
        this.store.update((s) => {
          s.typingTickets[userId] = { ticket: cfg.typingTicket, at: Date.now() };
        });
        await client.sendTyping(userId, cfg.typingTicket, true);
      }
    } catch {
      /* typing is cosmetic */
    }
  }

  private async stopTypingFor(userId: string): Promise<void> {
    try {
      const cached = this.store.get().typingTickets[userId];
      if (!cached) return;
      const client = this.client ?? this.makeClient();
      await client.sendTyping(userId, cached.ticket, false);
    } catch {
      /* best-effort */
    }
  }

  private async stopAllTyping(): Promise<void> {
    try {
      const st = this.store.get();
      const users = Object.keys(st.typingTickets);
      if (!users.length) return;
      const client = this.client ?? this.makeClient();
      await Promise.all(
        users.map((u) => client.sendTyping(u, st.typingTickets[u].ticket, false)),
      );
    } catch {
      /* best-effort */
    }
  }

  getTodayInboxPath(): string {
    return normalizePath(`${this.settings.inboxFolder}/${dayStamp(Date.now())}.md`);
  }

  async openTodayInbox(): Promise<void> {
    const path = this.getTodayInboxPath();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf().openFile(file);
    } else {
      new Notice(t("notice.noMsgToday", { path }));
    }
  }

  async openAgentGuide(): Promise<void> {
    await this.ensureFolders();
    const path = normalizePath(`${this.settings.inboxFolder}/Agent.md`);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf().openFile(file);
    } else {
      new Notice(`找不到指引文件：${path}`);
    }
  }

  async readTodayInboxPreview(): Promise<{ exists: boolean; path: string; content: string }> {
    const path = this.getTodayInboxPath();
    if (!(await this.app.vault.adapter.exists(path))) {
      return { exists: false, path, content: "" };
    }
    const content = await this.app.vault.adapter.read(path);
    return { exists: true, path, content };
  }

  async listOutboxItems(): Promise<WXLinkOutboxItem[]> {
    const folder = this.settings.outboxFolder;
    if (!folder || !(await this.app.vault.adapter.exists(folder))) return [];
    const listing = await this.app.vault.adapter.list(folder);
    const st = this.store.get();
    const items: WXLinkOutboxItem[] = [];
    for (const path of listing.files) {
      const name = path.split("/").pop() ?? path;
      const ext = (name.includes(".") ? name.split(".").pop() ?? "" : "").toLowerCase();
      const isFailedSidecar =
        name.endsWith(".wxlink-failed.md") || name.endsWith(".welink-failed.md");
      let failedReason: string | undefined;
      if (isFailedSidecar) {
        try {
          failedReason = (await this.app.vault.adapter.read(path)).trim().slice(0, 160);
        } catch {
          failedReason = "发送失败";
        }
      } else if (ext === "md") {
        try {
          const text = await this.app.vault.adapter.read(path);
          const m = /<!--\s*(?:WXLink|WeLink) send failed:\s*([\s\S]*?)-->/.exec(text);
          if (m) failedReason = m[1].trim();
        } catch {
          /* ignore */
        }
      }
      const alreadySent = Boolean(st.outboxSent[path]);
      items.push({ path, name, ext, isFailedSidecar, failedReason, alreadySent });
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Extract articles directly from raw URL(s) or share text without requiring WeChat login.
   * Supports WeChat Official Account pages, X/Twitter posts & long articles, and generic web pages.
   */
  async extractArticlesFromInput(
    rawInput: string,
    opts: ArticleExtractOptions = {}
  ): Promise<ArticleExtractBatchResult> {
    const maxUrls = Math.max(1, Math.min(20, opts.maxUrls ?? 10));
    const seen = new Set<string>();
    const urls: string[] = [];
    for (const u of extractLinks(rawInput)) {
      if (!seen.has(u)) {
        seen.add(u);
        urls.push(u);
        if (urls.length >= maxUrls) break;
      }
    }

    const articleFolder = normalizePath(
      (opts.articleFolder ?? this.settings.articleFolder).trim() || "WXLink/articles"
    );
    const groupArticlesByAccount =
      opts.groupArticlesByAccount ?? this.settings.groupArticlesByAccount;

    const saved: ArticleAsset[] = [];
    const failures: ArticleExtractFailure[] = [];

    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      opts.onProgress?.({ index: i + 1, total: urls.length, url });
      try {
        const asset = await importArticleUrl(this.app, this.articleTransport, url, {
          articleFolder,
          groupArticlesByAccount,
          sender: "vaultpilot",
          timeMs: Date.now(),
          xTransport: this.obsidianTransport,
        });
        saved.push(asset);
      } catch (err) {
        failures.push({
          url,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (saved.length > 0) {
      this.notifyChange();
    }

    return { urls, saved, failures };
  }

  listRecentNotes(folder: string, limit = 30, includeSubfolders = true): TFile[] {
    const norm = normalizePath(folder);
    if (!norm) return [];
    const prefix = `${norm}/`;
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => {
        if (!f.path.startsWith(prefix)) return false;
        if (!includeSubfolders && f.path.slice(prefix.length).includes("/")) return false;
        if (f.name === "Agent.md") return false;
        return true;
      })
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .slice(0, limit);
  }
}
