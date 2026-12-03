import { Notice, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import type { WXLinkService } from "./WXLinkService";
import type { ArticleAsset } from "./core/types";
import {
  hasExplicitTranslateKeyword,
  hashTextFNV1a,
  shouldAutoTranslateMarkdown,
  splitFrontmatter,
  TranslationStyle,
} from "../ai/TranslationService";
import {
  exportArticleToImages,
  ExportedImagePage,
  saveImagesToVault,
} from "../features/ArticleImageExporter";

interface QueuedTranslateJob {
  asset: ArticleAsset;
  from: string;
  contextToken: string;
  userText: string;
}

export class WXLinkArticleTranslatePipeline {
  private queue: QueuedTranslateJob[] = [];
  private processing = false;
  private disposed = false;
  private activeJob: AbortController | null = null;

  constructor(private plugin: VaultPilotPlugin, private wxlink: WXLinkService) {}

  isBusy(): boolean {
    return this.processing || this.queue.length > 0;
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  cancel(): void {
    this.queue = [];
    this.activeJob?.abort();
  }

  enqueueImportedArticles(
    assets: ArticleAsset[],
    ctx: { from: string; contextToken: string; userText: string }
  ): void {
    if (this.disposed || !this.wxlink.settings.autoTranslateImages || assets.length === 0) {
      return;
    }
    for (const asset of assets) {
      this.queue.push({
        asset,
        from: ctx.from,
        contextToken: ctx.contextToken,
        userText: ctx.userText,
      });
    }
    void this.drainQueue();
  }

  private async drainQueue(): Promise<void> {
    if (this.processing || this.disposed) return;
    this.processing = true;
    try {
      while (this.queue.length > 0 && !this.disposed) {
        const job = this.queue.shift()!;
        this.activeJob = new AbortController();
        await this.processJob(job, this.activeJob.signal);
      }
    } finally {
      this.activeJob = null;
      this.processing = false;
    }
  }

  private async processJob(job: QueuedTranslateJob, signal: AbortSignal): Promise<void> {
    const app = this.plugin.app;
    const settings = this.wxlink.settings;
    const targetFile = app.vault.getAbstractFileByPath(job.asset.note);
    if (!(targetFile instanceof TFile) || targetFile.extension !== "md") return;

    let raw = "";
    try {
      raw = await app.vault.read(targetFile);
    } catch {
      return;
    }
    if (signal.aborted) return;

    const explicit = hasExplicitTranslateKeyword(job.userText);
    if (!explicit && settings.translateTriggerMode === "keyword-only") {
      return;
    }
    if (!explicit && !shouldAutoTranslateMarkdown(raw)) {
      return;
    }

    try {
      if (!this.plugin.aiProvider.isConfigured()) {
        await this.wxlink.sendDirectText(
          `⚠️ 检测到英文文章《${job.asset.title}》，但尚未配置 AI 模型，请先在 VaultPilot 设置中配置 AI 后端。`,
          { to: job.from, contextToken: job.contextToken },
        );
        return;
      }
      await this.wxlink.keepTyping(job.from, job.contextToken);
      signal.throwIfAborted();
      const layout = settings.translateImageLayout || "bilingual-split";
      const pagination = settings.translateImagePagination || "single-long";
      const layoutLabel =
        layout === "bilingual-split"
          ? "左右对照长图"
          : layout === "bilingual-stacked"
            ? "上下双语对照图"
            : "纯中文精读图";
      await this.wxlink.sendDirectText(
        `🌐 检测到外文文章《${job.asset.title}》，正在 AI 语境翻译并生成${layoutLabel}，请稍候…`,
        { to: job.from, contextToken: job.contextToken }
      );
      signal.throwIfAborted();

      const style: TranslationStyle = "tech-editorial";
      const translated = await this.plugin.translationService.translateBlocksAligned(raw, {
        title: targetFile.basename,
        style,
        signal,
      });
      signal.throwIfAborted();

      const { body } = splitFrontmatter(raw);
      await this.plugin.translationCache.save(
        targetFile.path,
        style,
        hashTextFNV1a(body),
        translated.translatedTitle || targetFile.basename,
        translated.blocks
      );
      signal.throwIfAborted();

      const widthPx = layout === "bilingual-split" ? 1160 : 760;
      const scale = pagination === "single-long" ? 1.5 : 2;
      const pages: ExportedImagePage[] = await exportArticleToImages(app, {
        title: translated.translatedTitle || targetFile.basename,
        subtitle:
          targetFile.parent?.path && targetFile.parent.path !== "/"
            ? `${targetFile.parent.path} · ${new Date().toISOString().slice(0, 10)}`
            : new Date().toISOString().slice(0, 10),
        sourcePath: targetFile.path,
        contentMode: layout,
        blocks: translated.blocks,
        theme: settings.translateImageTheme || "obsidian",
        widthPx,
        scale,
        pagination,
        showHeader: true,
        showFooter: true,
        footerText: "VaultPilot · Obsidian",
      });
      signal.throwIfAborted();

      const savedFiles = await saveImagesToVault(app, pages, targetFile.basename);
      signal.throwIfAborted();
      const sendRes = await this.wxlink.sendImagesToWeChat(pages, targetFile.basename, {
        to: job.from,
        contextToken: job.contextToken,
        maxImages: settings.translateMaxImages || 12,
        signal,
      });
      signal.throwIfAborted();

      const firstSaved = savedFiles[0]?.path ?? "附件/share-images/";
      const dim = pages[0] ? `${pages[0].width}×${pages[0].height}px` : "";
      const lines: string[] = [];
      if (sendRes.errors.length > 0) {
        lines.push(
          `⚠️ 《${job.asset.title}》翻译完成，发送 ${sendRes.sent}/${sendRes.total} 失败：${sendRes.errors[0]}`
        );
      } else if (pages.length === 1 && sendRes.sentAsFile) {
        lines.push(
          `✅ 《${job.asset.title}》已翻译完成！由于完整长图高度较大（${dim}），已自动作为**单张无损高清 PNG 文件**发送（点开即可清晰缩放，避免微信聊天图压缩模糊与多图乱序）。`
        );
      } else if (pages.length === 1) {
        lines.push(`✅ 《${job.asset.title}》已翻译完成并发送完整长图（${dim}）。`);
      } else {
        lines.push(`✅ 《${job.asset.title}》已翻译并发送 ${sendRes.sent} 张图片。`);
      }

      if (sendRes.truncated > 0) {
        lines.push(
          `（全文共生成 ${pages.length} 张，受单篇上限限制仅自动发送前 ${sendRes.sent} 张，其余已全部保存在 Vault：${firstSaved}）`
        );
      } else {
        lines.push(`双语对照缓存与图片已保存在 Obsidian：${firstSaved}`);
      }

      await this.wxlink.sendDirectText(lines.join("\n"), {
        to: job.from,
        contextToken: job.contextToken,
      });
    } catch (err) {
      if (signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[VaultPilot] WeChat article translation failed");
      new Notice(`WXLink 文章翻译传图失败：${msg}`);
      await this.wxlink.sendDirectText(`❌ 《${job.asset.title}》翻译或生成图片失败：${msg}`, {
        to: job.from,
        contextToken: job.contextToken,
      }).catch(() => {
        // The connection can fail while reporting the original error.
      });
    } finally {
      if (!signal.aborted) await this.wxlink.stopTyping(job.from);
    }
  }
}
