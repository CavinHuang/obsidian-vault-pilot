import { Modal, Notice, TFile } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { isXUrl } from "../core/XArticleFetcher";
import { extractLinks } from "../wxlink/core/article";
import type { ArticleExtractBatchResult } from "../wxlink/WXLinkService";
import { formatDate } from "../utils/dates";
import { Icon } from "./components/Icon";

type UrlKind = "wechat" | "x" | "web";

function classifyUrl(url: string): { kind: UrlKind; label: string; display: string } {
  let kind: UrlKind = "web";
  let label = "网页";
  let display = url;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "mp.weixin.qq.com" || host.endsWith(".mp.weixin.qq.com")) {
      kind = "wechat";
      label = "公众号";
    } else if (isXUrl(url)) {
      kind = "x";
      label = "X / Twitter";
    }
    const shortPath = parsed.pathname.length > 36 ? `${parsed.pathname.slice(0, 36)}…` : parsed.pathname;
    display = `${parsed.hostname}${shortPath === "/" ? "" : shortPath}`;
  } catch {
    if (url.length > 48) {
      display = `${url.slice(0, 48)}…`;
    }
  }

  return { kind, label, display };
}

function dedupeUrls(raw: string): { urls: string[]; total: number } {
  const all = extractLinks(raw);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const u of all) {
    if (!seen.has(u)) {
      seen.add(u);
      unique.push(u);
    }
  }
  return { urls: unique.slice(0, 10), total: unique.length };
}

const ArticleExtractorApp: React.FC<{
  plugin: VaultPilotPlugin;
  initialInput: string;
  onClose: () => void;
}> = ({ plugin, initialInput, onClose }) => {
  const wxlinkSettings = plugin.settings.wxlink;
  const defaultFolder = (wxlinkSettings.articleFolder || "WXLink/articles").trim() || "WXLink/articles";

  const [input, setInput] = useState(initialInput);
  const [targetFolder, setTargetFolder] = useState(defaultFolder);
  const [groupByAccount, setGroupByAccount] = useState(wxlinkSettings.groupArticlesByAccount);
  const [autoOpen, setAutoOpen] = useState(true);
  const [autoTranslate, setAutoTranslate] = useState(false);

  const [clipboardUrls, setClipboardUrls] = useState<string[]>([]);
  const [dismissClipboardHint, setDismissClipboardHint] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [progress, setProgress] = useState<{ index: number; total: number; url: string } | null>(null);
  const [result, setResult] = useState<ArticleExtractBatchResult | null>(null);
  const [recentTick, setRecentTick] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const { urls: parsedUrls, total: totalUniqueUrls } = useMemo(() => dedupeUrls(input), [input]);

  const recentFiles = useMemo(() => {
    const folder = targetFolder.trim() || defaultFolder;
    return plugin.wxlinkService.listRecentNotes(folder, 6, true);
  }, [plugin.wxlinkService, targetFolder, defaultFolder, recentTick]);

  // Focus textarea cleanly and probe clipboard once when opened empty.
  useEffect(() => {
    textareaRef.current?.focus();
    if (initialInput.trim()) return;
    let cancelled = false;
    void (async () => {
      try {
        if (!navigator.clipboard?.readText) return;
        const clip = (await navigator.clipboard.readText()).trim();
        if (cancelled || !clip) return;
        const { urls } = dedupeUrls(clip);
        if (urls.length > 0) {
          setClipboardUrls(urls);
        }
      } catch {
        // Clipboard permission denied or unavailable; ignore quietly.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialInput]);

  const handlePasteFromClipboard = useCallback(async () => {
    try {
      if (!navigator.clipboard?.readText) {
        new Notice("当前环境不支持读取剪贴板，请直接 Cmd/Ctrl+V 粘贴");
        return;
      }
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        new Notice("剪贴板为空");
        return;
      }
      setInput((prev) => (prev.trim() ? `${prev.trim()}\n${clip}` : clip));
      setDismissClipboardHint(true);
      textareaRef.current?.focus();
    } catch {
      new Notice("无法读取剪贴板，请手动 Cmd/Ctrl+V 粘贴");
    }
  }, []);

  const openVaultNote = useCallback(
    async (notePath: string) => {
      const af = plugin.app.vault.getAbstractFileByPath(notePath);
      if (!(af instanceof TFile)) {
        new Notice(`未找到笔记：${notePath}`);
        return null;
      }
      await plugin.app.workspace.getLeaf().openFile(af);
      return af;
    },
    [plugin]
  );

  const handleOpenAndClose = useCallback(
    async (notePath: string) => {
      const af = await openVaultNote(notePath);
      if (af) onClose();
    },
    [openVaultNote, onClose]
  );

  const handleOpenInPublisher = useCallback(
    async (notePath: string) => {
      const af = await openVaultNote(notePath);
      if (!af) return;
      onClose();
      await plugin.openWeChatPublisherView();
    },
    [openVaultNote, plugin, onClose]
  );

  const handleOpenInBilingualTranslate = useCallback(
    async (notePath: string) => {
      const af = plugin.app.vault.getAbstractFileByPath(notePath);
      if (!(af instanceof TFile)) {
        new Notice(`未找到笔记：${notePath}`);
        return;
      }
      onClose();
      await plugin.openBilingualTranslateView(af, true);
    },
    [plugin, onClose]
  );

  const handleExtract = useCallback(async () => {
    if (extracting) return;
    if (parsedUrls.length === 0) {
      new Notice("请先输入或粘贴至少一个有效的 http(s):// 文章链接");
      return;
    }

    setExtracting(true);
    setResult(null);
    setProgress({ index: 1, total: parsedUrls.length, url: parsedUrls[0] });

    try {
      const batch = await plugin.wxlinkService.extractArticlesFromInput(input, {
        articleFolder: targetFolder.trim() || defaultFolder,
        groupArticlesByAccount: groupByAccount,
        maxUrls: 10,
        onProgress: (info) => setProgress(info),
      });
      setResult(batch);
      setRecentTick((n) => n + 1);

      if (batch.saved.length > 0 && batch.failures.length === 0) {
        new Notice(`已成功提取 ${batch.saved.length} 篇文章到 ${targetFolder.trim() || defaultFolder}`);
      } else if (batch.saved.length > 0) {
        new Notice(`已提取 ${batch.saved.length} 篇，失败 ${batch.failures.length} 篇`);
      } else if (batch.failures.length > 0) {
        new Notice(`提取失败：${batch.failures[0].reason}`);
      }

      if (batch.saved.length > 0) {
        const firstNote = batch.saved[0].note;
        const firstFile = plugin.app.vault.getAbstractFileByPath(firstNote);
        if (autoTranslate && firstFile instanceof TFile) {
          onClose();
          await plugin.openBilingualTranslateView(firstFile, true);
          return;
        }
        if (autoOpen && firstFile instanceof TFile) {
          await plugin.app.workspace.getLeaf().openFile(firstFile);
        }
      }
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "文章提取异常");
    } finally {
      setExtracting(false);
      setProgress(null);
    }
  }, [
    extracting,
    parsedUrls,
    plugin,
    input,
    targetFolder,
    defaultFolder,
    groupByAccount,
    autoTranslate,
    autoOpen,
    onClose,
  ]);

  return (
    <div className="vp-modal vp-article-extractor">
      <div className="vp-modal-header">
        <span className="vp-modal-icon-badge vp-svg-icon vp-accent-icon">
          <Icon name="file-down" size={17} />
        </span>
        <div className="vp-modal-head-text">
          <h2 className="vp-modal-title">
            <span>文章提取</span>
            <span className="vp-badge vp-badge-accent">无需微信</span>
          </h2>
          <p className="vp-modal-sub">
            支持微信公众号、X / Twitter 帖子与长文、任意网页，自动本地化配图并生成结构化 Markdown
          </p>
        </div>
      </div>

      <div className="vp-article-extractor-section">
        <div className="vp-article-extractor-label-row">
          <label className="vp-article-extractor-label" htmlFor="vp-ae-input">
            粘贴文章链接或分享文案（支持多条批量）
          </label>
          <button
            type="button"
            className="vp-btn vp-btn-xs vp-btn-ghost"
            onClick={() => void handlePasteFromClipboard()}
            disabled={extracting}
          >
            <Icon name="clipboard" size={12} />
            <span>从剪贴板粘贴</span>
          </button>
        </div>

        {!dismissClipboardHint && !input.trim() && clipboardUrls.length > 0 && (
          <div className="vp-article-extractor-clip-pill">
            <Icon name="link" size={13} className="vp-accent-icon" />
            <span className="vp-article-extractor-clip-text">
              检测到剪贴板链接：
              <code>{classifyUrl(clipboardUrls[0]).display}</code>
              {clipboardUrls.length > 1 ? ` 等 ${clipboardUrls.length} 个` : ""}
            </span>
            <button
              type="button"
              className="vp-btn vp-btn-xs vp-btn-primary"
              onClick={() => {
                setInput(clipboardUrls.join("\n"));
                setDismissClipboardHint(true);
                textareaRef.current?.focus();
              }}
            >
              一键填入
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-xs vp-btn-ghost"
              aria-label="忽略剪贴板提示"
              onClick={() => setDismissClipboardHint(true)}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
        )}

        <textarea
          id="vp-ae-input"
          ref={textareaRef}
          className="vp-article-extractor-textarea"
          rows={4}
          placeholder={
            "https://mp.weixin.qq.com/s/...\nhttps://x.com/user/status/...\n或直接粘贴包含链接的微信分享文案（Cmd/Ctrl + Enter 开始提取）"
          }
          value={input}
          disabled={extracting}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void handleExtract();
            }
          }}
        />

        {parsedUrls.length > 0 && (
          <div className="vp-article-extractor-chips" aria-label="已识别链接">
            {parsedUrls.map((url) => {
              const meta = classifyUrl(url);
              return (
                <span key={url} className="vp-article-extractor-chip" title={url}>
                  <span className={`vp-article-extractor-source is-${meta.kind}`}>{meta.label}</span>
                  <span className="vp-article-extractor-chip-url">{meta.display}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>

      <div className="vp-article-extractor-options">
        <label className="vp-article-extractor-folder-field">
          <span>保存目录</span>
          <input
            type="text"
            className="vp-input"
            value={targetFolder}
            disabled={extracting}
            placeholder="WXLink/articles"
            onChange={(e) => setTargetFolder(e.target.value)}
          />
        </label>

        <div className="vp-article-extractor-checks">
          <label className="vp-article-extractor-check">
            <input
              type="checkbox"
              checked={groupByAccount}
              disabled={extracting}
              onChange={(e) => setGroupByAccount(e.target.checked)}
            />
            <span>按公众号建子目录</span>
          </label>
          <label className="vp-article-extractor-check">
            <input
              type="checkbox"
              checked={autoOpen}
              disabled={extracting}
              onChange={(e) => setAutoOpen(e.target.checked)}
            />
            <span>提取后自动打开</span>
          </label>
          <label className="vp-article-extractor-check">
            <input
              type="checkbox"
              checked={autoTranslate}
              disabled={extracting}
              onChange={(e) => setAutoTranslate(e.target.checked)}
            />
            <span>提取后双语翻译</span>
          </label>
        </div>
      </div>

      <div className="vp-article-extractor-actions">
        <div className="vp-article-extractor-hint">
          {parsedUrls.length > 0
            ? `已识别 ${parsedUrls.length} 个链接${totalUniqueUrls > 10 ? `（共 ${totalUniqueUrls} 个，单次最多 10 个）` : ""}`
            : "支持微信公众号 / X 长文与推文 / 通用网页"}
        </div>
        <div className="vp-article-extractor-btns">
          {input.trim() && !extracting && (
            <button
              type="button"
              className="vp-btn vp-btn-ghost"
              onClick={() => {
                setInput("");
                setResult(null);
              }}
            >
              清空
            </button>
          )}
          <button
            type="button"
            className="vp-btn vp-btn-primary"
            disabled={extracting || parsedUrls.length === 0}
            onClick={() => void handleExtract()}
          >
            <Icon name="file-down" size={14} />
            <span>
              {extracting && progress
                ? `提取中 (${progress.index}/${progress.total})…`
                : "开始提取文章"}
            </span>
          </button>
        </div>
      </div>

      {extracting && progress && (
        <div className="vp-article-extractor-status is-running">
          <Icon name="refresh-cw" size={13} className="vp-accent-icon" />
          <span>
            正在抓取第 {progress.index}/{progress.total} 篇：{progress.url}
          </span>
        </div>
      )}

      {result && (
        <div className="vp-article-extractor-results">
          <div className="vp-article-extractor-results-head">
            <span>提取结果</span>
            <span className="vp-meta">
              成功 {result.saved.length} 篇
              {result.failures.length > 0 ? ` · 失败 ${result.failures.length} 篇` : ""}
            </span>
          </div>

          {result.saved.map((asset) => (
            <div key={asset.note} className="vp-article-extractor-card is-ok">
              <div className="vp-article-extractor-card-main">
                <div className="vp-article-extractor-card-title">{asset.title}</div>
                <div className="vp-article-extractor-card-meta">
                  <span>{asset.note}</span>
                  <span>·</span>
                  <span>本地图片 {asset.assetCount} 张</span>
                </div>
              </div>
              <div className="vp-article-extractor-card-actions">
                <button
                  type="button"
                  className="vp-btn vp-btn-xs vp-btn-primary"
                  onClick={() => void handleOpenAndClose(asset.note)}
                >
                  打开笔记
                </button>
                <button
                  type="button"
                  className="vp-btn vp-btn-xs"
                  onClick={() => void handleOpenInPublisher(asset.note)}
                >
                  公众号排版
                </button>
                <button
                  type="button"
                  className="vp-btn vp-btn-xs"
                  onClick={() => void handleOpenInBilingualTranslate(asset.note)}
                >
                  双语翻译
                </button>
              </div>
            </div>
          ))}

          {result.failures.map((fail) => (
            <div key={fail.url} className="vp-article-extractor-card is-err">
              <div className="vp-article-extractor-card-main">
                <div className="vp-article-extractor-card-title">{fail.url}</div>
                <div className="vp-article-extractor-card-meta">失败原因：{fail.reason}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="vp-article-extractor-recent">
        <div className="vp-article-extractor-recent-head">
          <span>最近提取的文章（{targetFolder.trim() || defaultFolder}/）</span>
          <span className="vp-meta">{recentFiles.length} 篇</span>
        </div>
        {recentFiles.length === 0 ? (
          <div className="vp-article-extractor-empty">
            该目录下暂无已提取文章。上方输入链接即可直接抓取保存。
          </div>
        ) : (
          <div className="vp-article-extractor-recent-list">
            {recentFiles.map((f) => (
              <button
                key={f.path}
                type="button"
                className="vp-article-extractor-recent-row"
                onClick={() => void handleOpenAndClose(f.path)}
              >
                <Icon name="file-text" size={13} className="vp-accent-icon" />
                <span className="vp-article-extractor-recent-name">{f.basename}</span>
                <span className="vp-meta">{formatDate(new Date(f.stat.mtime))}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export class ArticleExtractorModal extends Modal {
  private root: Root | null = null;

  constructor(private plugin: VaultPilotPlugin, private initialInput = "") {
    super(plugin.app);
  }

  onOpen(): void {
    this.modalEl.addClass("vp-article-extractor-modal");
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.root.render(
      <ArticleExtractorApp
        plugin={this.plugin}
        initialInput={this.initialInput}
        onClose={() => this.close()}
      />
    );
  }

  onClose(): void {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
