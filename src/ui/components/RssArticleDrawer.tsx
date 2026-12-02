import { Component, MarkdownRenderer, Notice, TFile } from "obsidian";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type VaultPilotPlugin from "../../main";
import { extractVideoEmbedUrl, formatRelativeTime, RssItem } from "../../core/RssParser";
import { RemoteRewriteContent } from "../../core/RssService";
import { Icon } from "./Icon";

interface RssArticleDrawerProps {
  plugin: VaultPilotPlugin;
  item: RssItem | null;
  isRead: boolean;
  isStarred: boolean;
  preferZhTitle?: boolean;
  onClose: () => void;
  onToggleRead: (item: RssItem) => void;
  onToggleStar: (item: RssItem) => void;
  onClipUpdated?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

type ReadingMode = "original" | "remote-rewrite" | "ai-zh";
type DrawerPlacement = "center" | "wide" | "right";

const PLACEMENT_STORAGE_KEY = "vp-rss-drawer-placement";
const NO_REFERRER_IMAGE_HOST_RE =
  /\b(?:mmbiz\.qpic\.cn|qpic\.cn|qlogo\.cn|sinaimg\.cn|zhimg\.com|hdslb\.com|doubanio\.com)\b/i;
const FORCE_PROXY_IMAGE_HOST_RE = /\bcdnfile\.sspai\.com\b/i;

function needsNoReferrer(url: string): boolean {
  return NO_REFERRER_IMAGE_HOST_RE.test(url || "");
}

function loadInitialPlacement(): DrawerPlacement {
  try {
    const raw = window.localStorage.getItem(PLACEMENT_STORAGE_KEY);
    if (raw === "center" || raw === "wide" || raw === "right") return raw;
  } catch {
    // ignore storage errors
  }
  return "center";
}

interface TocHeadingItem {
  index: number;
  level: number;
  text: string;
}

interface SelectionBarState {
  text: string;
  top: number;
  left: number;
}

export const RssArticleDrawer: React.FC<RssArticleDrawerProps> = ({
  plugin,
  item,
  isRead,
  isStarred,
  preferZhTitle = true,
  onClose,
  onToggleRead,
  onToggleStar,
  onClipUpdated,
  onPrev,
  onNext,
}) => {
  const drawerRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const activeItemIdRef = useRef<string | null>(null);
  const itemRef = useRef(item);
  useEffect(() => { itemRef.current = item; }, [item]);

  const [readingMode, setReadingMode] = useState<ReadingMode>("original");
  const [placement, setPlacement] = useState<DrawerPlacement>(() => loadInitialPlacement());
  const [localBodyMarkdown, setLocalBodyMarkdown] = useState<string | null>(null);
  const [fullMarkdown, setFullMarkdown] = useState<string | null>(null);
  const [fetchingFull, setFetchingFull] = useState(false);
  const [remoteRewrite, setRemoteRewrite] = useState<RemoteRewriteContent | null>(null);
  const [loadingRewrite, setLoadingRewrite] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [summarizing, setSummarizing] = useState(false);
  const [aiTranslation, setAiTranslation] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocItems, setTocItems] = useState<TocHeadingItem[]>([]);
  const [selectionBar, setSelectionBar] = useState<SelectionBarState | null>(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  const [memoNote, setMemoNote] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [heroImgStatus, setHeroImgStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const [heroImgSrc, setHeroImgSrc] = useState<string>("");
  const heroProxyStateRef = useRef<{ tried: boolean; proxying: boolean }>({
    tried: false,
    proxying: false,
  });

  const itemId = item?.id ?? null;
  const refererPage = item?.link || item?.channelUrl;
  useEffect(() => {
    const item = itemRef.current;
    const id = itemId;
    activeItemIdRef.current = id;

    setReadingMode("original");
    setLocalBodyMarkdown(null);
    setFullMarkdown(null);
    setFetchingFull(false);
    setRemoteRewrite(id ? plugin.rssService.getCachedRemoteRewrite(id) : null);
    setLoadingRewrite(false);
    setAiSummary(id ? plugin.rssService.getCachedAiSummary(id) : null);
    setSummarizing(false);
    setAiTranslation(id ? plugin.rssService.getCachedAiTranslation(id) : null);
    setTranslating(false);
    setTocOpen(false);
    setTocItems([]);
    setSelectionBar(null);
    setVideoOpen(false);
    setMemoOpen(false);
    setMemoNote("");
    setBusyAction(null);

    if (!item) return;
    let cancelled = false;

    if (item.isVaultClip && item.vaultFilePath) {
      setFetchingFull(true);
      void plugin.rssService
        .readVaultClipMarkdown(item.vaultFilePath)
        .then((md) => {
          if (!cancelled) setFullMarkdown(md);
        })
        .catch(() => {
          // fallback to summary
        })
        .finally(() => {
          if (!cancelled) setFetchingFull(false);
        });
    } else if (item.remoteEntryId && !item.contentHtml) {
      const cachedBody = plugin.rssService.getCachedRemoteBody(item.id);
      if (cachedBody) {
        setFullMarkdown(cachedBody);
      } else {
        setFetchingFull(true);
        void plugin.rssService
          .fetchRemoteEntryDetail(item)
          .then((md) => {
            if (!cancelled) setFullMarkdown(md);
          })
          .catch(() => {
            // fallback to summary
          })
          .finally(() => {
            if (!cancelled) setFetchingFull(false);
          });
      }
    } else if (!item.isVaultClip && !item.remoteEntryId && !item.contentHtml) {
      void plugin.rssService.getItemMarkdownBodyAsync(item).then((md) => {
        if (!cancelled && md) {
          setLocalBodyMarkdown(md);
        }
      }).catch(() => {
        // 本地正文读取失败时继续展示 RSS 摘要。
      });
    }

    return () => {
      cancelled = true;
      activeItemIdRef.current = null;
    };
  }, [itemId, plugin.rssService]);

  useEffect(() => {
    const raw = (item?.imageUrl || "").trim();
    heroProxyStateRef.current = { tried: false, proxying: false };
    if (!raw) {
      setHeroImgSrc("");
      setHeroImgStatus("failed");
      return;
    }

    const cached = plugin.rssService.getCachedProxiedImageUrl(raw);
    if (cached) {
      setHeroImgSrc(cached);
      setHeroImgStatus("loading");
      return;
    }

    if (FORCE_PROXY_IMAGE_HOST_RE.test(raw) && /^https?:\/\//i.test(raw)) {
      let cancelled = false;
      heroProxyStateRef.current = { tried: true, proxying: true };
      setHeroImgStatus("loading");
      setHeroImgSrc("");
      void plugin.rssService
        .fetchProxiedImageUrl(raw, item?.link || item?.channelUrl)
        .then((blobUrl) => {
          if (cancelled) return;
          heroProxyStateRef.current.proxying = false;
          if (blobUrl) {
            setHeroImgSrc(blobUrl);
          } else {
            setHeroImgStatus("failed");
          }
        }).catch(() => {
          if (cancelled) return;
          heroProxyStateRef.current.proxying = false;
          setHeroImgStatus("failed");
        });
      return () => {
        cancelled = true;
      };
    }

    setHeroImgSrc(raw);
    setHeroImgStatus("loading");
  }, [item?.id, item?.imageUrl, item?.link, item?.channelUrl, plugin.rssService]);

  const baseMarkdown = useMemo(() => {
    if (!item) return "";
    if (fullMarkdown !== null) return fullMarkdown;
    if (localBodyMarkdown !== null) return localBodyMarkdown;
    return plugin.rssService.getItemMarkdownBody(item);
  }, [item, fullMarkdown, localBodyMarkdown, plugin.rssService]);

  const displayedMarkdown = useMemo(() => {
    if (readingMode === "remote-rewrite" && remoteRewrite?.body) {
      return remoteRewrite.body;
    }
    if (readingMode === "ai-zh" && aiTranslation) {
      return aiTranslation;
    }
    return baseMarkdown;
  }, [readingMode, remoteRewrite, aiTranslation, baseMarkdown]);

  const videoEmbed = useMemo(() => {
    if (!item?.link) return null;
    return extractVideoEmbedUrl(item.link);
  }, [item?.link]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !itemId) return;
    el.empty();
    setSelectionBar(null);
    const comp = new Component();
    comp.load();
    let cancelled = false;

    // Renderer 无取消接口，先渲染到隔离节点，避免切换文章后旧任务写入新正文。
    const renderedEl = el.ownerDocument.createElement("div");
    void MarkdownRenderer.render(plugin.app, displayedMarkdown, renderedEl, "", comp).then(() => {
      if (cancelled || bodyRef.current !== el) return;
      el.replaceChildren(...Array.from(renderedEl.childNodes));
      bodyRef.current.querySelectorAll("img").forEach((imgEl) => {
        if (imgEl.closest(".vp-rss-img-frame")) return;
        const rawSrc = (imgEl.getAttribute("src") || imgEl.src || "").trim();

        const frame = el.ownerDocument.createElement("span");
        frame.className = "vp-rss-img-frame is-loading";
        const placeholder = el.ownerDocument.createElement("span");
        placeholder.className = "vp-rss-img-placeholder";
        const spinner = el.ownerDocument.createElement("span");
        spinner.className = "vp-rss-img-spinner";
        const label = el.ownerDocument.createElement("span");
        label.textContent = "图片加载中…";
        placeholder.append(spinner, label);

        imgEl.parentNode?.insertBefore(frame, imgEl);
        frame.appendChild(imgEl);
        frame.appendChild(placeholder);

        const markLoaded = () => {
          if (cancelled || !frame.isConnected) return;
          frame.classList.remove("is-loading", "is-failed");
          frame.classList.add("is-loaded");
          imgEl.classList.add("vp-img-ready");
        };

        const markFailed = () => {
          if (cancelled || !frame.isConnected) return;
          frame.classList.remove("is-loading", "is-loaded");
          frame.classList.add("is-failed");
          placeholder.className = "vp-rss-img-failed";
          placeholder.textContent = "";
          const msg = el.ownerDocument.createElement("span");
          msg.textContent = "图片暂不可用";
          placeholder.appendChild(msg);
          if (/^https?:\/\//i.test(rawSrc)) {
            const openLink = el.ownerDocument.createElement("a");
            openLink.href = rawSrc;
            openLink.target = "_blank";
            openLink.rel = "noopener noreferrer";
            openLink.textContent = "查看原图 ↗";
            placeholder.appendChild(openLink);
          }
        };

        if (needsNoReferrer(rawSrc)) {
          imgEl.referrerPolicy = "no-referrer";
        }
        imgEl.loading = "lazy";
        comp.registerDomEvent(imgEl, "load", () => {
          if (!cancelled) markLoaded();
        });

        if (imgEl.complete && imgEl.naturalWidth > 0) {
          markLoaded();
          return;
        }

        if (/^https?:\/\//i.test(rawSrc)) {
          const cachedBlob = plugin.rssService.getCachedProxiedImageUrl(rawSrc);
          if (cachedBlob) {
            imgEl.src = cachedBlob;
            return;
          }

          let proxying = false;
          const tryProxyFallback = () => {
            if (cancelled || proxying) return;
            if (imgEl.dataset.vpProxyTried === "1") {
              markFailed();
              return;
            }
            imgEl.dataset.vpProxyTried = "1";
            proxying = true;
            void plugin.rssService.fetchProxiedImageUrl(rawSrc, refererPage).then((blobUrl) => {
              proxying = false;
              if (cancelled || !imgEl.isConnected) return;
              if (blobUrl) {
                imgEl.src = blobUrl;
              } else {
                markFailed();
              }
            }).catch(() => {
              proxying = false;
              markFailed();
            });
          };

          comp.registerDomEvent(imgEl, "error", tryProxyFallback);
          if (FORCE_PROXY_IMAGE_HOST_RE.test(rawSrc) || (imgEl.complete && imgEl.naturalWidth === 0)) {
            tryProxyFallback();
          }
        } else {
          comp.registerDomEvent(imgEl, "error", markFailed, { once: true });
          if (imgEl.complete && imgEl.naturalWidth === 0) {
            markFailed();
          }
        }
      });
      const headings = bodyRef.current.querySelectorAll("h1, h2, h3");
      const nextToc: TocHeadingItem[] = [];
      headings.forEach((h, idx) => {
        const text = (h.textContent || "").trim();
        if (!text) return;
        nextToc.push({
          index: idx,
          level: parseInt(h.tagName.slice(1), 10) || 2,
          text,
        });
      });
      setTocItems(nextToc);
    }).catch(() => {
      if (!cancelled) new Notice("正文渲染失败，请重试");
    });

    return () => {
      cancelled = true;
      comp.unload();
    };
  }, [itemId, refererPage, displayedMarkdown, plugin.app, plugin.rssService]);

  useEffect(() => {
    const el = summaryRef.current;
    if (!el || !aiSummary) return;
    el.empty();
    const comp = new Component();
    comp.load();
    let cancelled = false;
    const renderedEl = el.ownerDocument.createElement("div");
    void MarkdownRenderer.render(plugin.app, aiSummary, renderedEl, "", comp).then(() => {
      if (!cancelled) el.replaceChildren(...Array.from(renderedEl.childNodes));
    }).catch(() => {
      if (!cancelled) new Notice("摘要渲染失败，请重试");
    });
    return () => {
      cancelled = true;
      comp.unload();
    };
  }, [aiSummary, plugin.app]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest(".vp-rss-selection-bar")) return;
      setSelectionBar(null);
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, []);

  if (!item) return null;

  const displayTitle =
    readingMode === "remote-rewrite" && remoteRewrite?.title
      ? remoteRewrite.title
      : preferZhTitle && item.titleZh
      ? item.titleZh
      : item.title;

  const handleBodyMouseUp = () => {
    window.setTimeout(() => {
      const sel = window.getSelection();
      const bodyEl = bodyRef.current;
      const drawerEl = drawerRef.current;
      if (!sel || sel.isCollapsed || !bodyEl || !drawerEl) {
        setSelectionBar(null);
        return;
      }
      const text = sel.toString().trim();
      if (text.replace(/\s+/g, "").length < 6) {
        setSelectionBar(null);
        return;
      }
      const anchorNode = sel.anchorNode;
      if (!anchorNode || !bodyEl.contains(anchorNode)) {
        setSelectionBar(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const drawerRect = drawerEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setSelectionBar(null);
        return;
      }
      const top = Math.max(56, rect.top - drawerRect.top - 42);
      const left = Math.min(
        Math.max(16, rect.left - drawerRect.left),
        Math.max(16, drawerRect.width - 280)
      );
      setSelectionBar({ text, top, left });
    }, 10);
  };

  const handleFetchFull = async () => {
    if (fetchingFull) return;
    if (!item.remoteEntryId && fullMarkdown !== null) {
      setFullMarkdown(null);
      setReadingMode("original");
      new Notice("已切回 RSS 原文摘要");
      return;
    }
    const itemId = item.id;
    setFetchingFull(true);
    try {
      const md = item.remoteEntryId
        ? await plugin.rssService.fetchRemoteEntryDetail(item, true)
        : await plugin.rssService.fetchFullArticleMarkdown(item.link);
      if (activeItemIdRef.current !== itemId) return;
      setFullMarkdown(md);
      setReadingMode("original");
      new Notice("已加载完整正文");
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "抓取原文失败");
    } finally {
      if (activeItemIdRef.current === itemId) setFetchingFull(false);
    }
  };

  const handleSwitchRemoteRewrite = async () => {
    if (remoteRewrite?.body) {
      setReadingMode("remote-rewrite");
      return;
    }
    if (!item.remoteEntryId || loadingRewrite) return;
    const itemId = item.id;
    setLoadingRewrite(true);
    try {
      const rw = await plugin.rssService.fetchRemoteRewrite(item);
      if (activeItemIdRef.current !== itemId) return;
      if (rw) {
        setRemoteRewrite(rw);
        setReadingMode("remote-rewrite");
      } else {
        new Notice("该文章暂无云端精读版本，可尝试「AI 中文精读」");
      }
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "拉取云端精读失败");
    } finally {
      if (activeItemIdRef.current === itemId) setLoadingRewrite(false);
    }
  };

  const handleSwitchAiZh = async (force = false) => {
    if (!force && aiTranslation) {
      setReadingMode("ai-zh");
      return;
    }
    if (translating) return;
    const itemId = item.id;
    setTranslating(true);
    try {
      const res = await plugin.rssService.translateItemToChineseWithAI(item, baseMarkdown, force);
      if (activeItemIdRef.current !== itemId) return;
      setAiTranslation(res);
      setReadingMode("ai-zh");
    } catch (err) {
      new Notice(err instanceof Error ? `AI 中文精读失败：${err.message}` : "AI 中文精读失败");
    } finally {
      if (activeItemIdRef.current === itemId) setTranslating(false);
    }
  };

  const handleSummarize = async () => {
    if (summarizing) return;
    const itemId = item.id;
    setSummarizing(true);
    try {
      const res = await plugin.rssService.summarizeItemWithAI(item, displayedMarkdown);
      if (activeItemIdRef.current !== itemId) return;
      setAiSummary(res);
    } catch (err) {
      new Notice(err instanceof Error ? `AI 速读失败：${err.message}` : "AI 速读失败");
    } finally {
      if (activeItemIdRef.current === itemId) setSummarizing(false);
    }
  };

  const handleOpenClipFile = async () => {
    if (!item.vaultFilePath) return;
    const file = plugin.app.vault.getAbstractFileByPath(item.vaultFilePath);
    if (file instanceof TFile) {
      await plugin.app.workspace.getLeaf(false).openFile(file);
      onClose();
    } else {
      new Notice("未找到原剪藏文件");
    }
  };

  const handleClip = async () => {
    if (busyAction) return;
    setBusyAction("clip");
    try {
      await plugin.rssService.clipItemToVault(item, displayedMarkdown, aiSummary || undefined, false);
      onClipUpdated?.();
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "剪藏失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveToDaily = async () => {
    if (busyAction) return;
    setBusyAction("daily");
    try {
      await plugin.rssService.appendExcerptToDailyNote(item);
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "写入今日日记失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleTopic = async () => {
    if (busyAction) return;
    setBusyAction("topic");
    try {
      await plugin.rssService.sendItemToTopic(item, undefined, aiSummary || undefined, true);
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "创建选题失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveMemo = async () => {
    if (busyAction) return;
    setBusyAction("memo");
    try {
      await plugin.rssService.sendItemToMemo(item, memoNote);
      setMemoOpen(false);
      setMemoNote("");
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "写入随手记失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleExcerptDaily = async () => {
    if (!selectionBar) return;
    const text = selectionBar.text;
    setSelectionBar(null);
    try {
      await plugin.rssService.appendExcerptToDailyNote(item, text);
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "摘录到日记失败");
    }
  };

  const handleExcerptMemo = async () => {
    if (!selectionBar) return;
    const text = selectionBar.text;
    setSelectionBar(null);
    try {
      await plugin.rssService.appendExcerptToMemo(item, text);
    } catch (err) {
      new Notice(err instanceof Error ? err.message : "摘录到随手记失败");
    }
  };

  const handleCopyExcerpt = async () => {
    if (!selectionBar) return;
    const quote = `> ${selectionBar.text.replace(/\r?\n/g, "\n> ")}\n> —— [${displayTitle}](${item.link})`;
    setSelectionBar(null);
    try {
      await navigator.clipboard.writeText(quote);
      new Notice("已复制带来源引用的摘录");
    } catch {
      new Notice("复制失败");
    }
  };

  const scrollToHeading = (headingIndex: number) => {
    const headings = bodyRef.current?.querySelectorAll("h1, h2, h3");
    const target = headings?.[headingIndex] as HTMLElement | undefined;
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleSelectPlacement = (next: DrawerPlacement) => {
    setPlacement(next);
    try {
      window.localStorage.setItem(PLACEMENT_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const showRemoteRewriteTab = Boolean(item.remoteEntryId && (item.rewriteReady || remoteRewrite));

  return (
    <div
      className={`vp-rss-drawer-backdrop is-${placement}`}
      onClick={onClose}
    >
      <aside
        ref={drawerRef}
        className={`vp-rss-drawer is-${placement}`}
        role="dialog"
        aria-label={displayTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="vp-rss-drawer-bar">
          <div className="vp-rss-drawer-primary-ops">
            {item.isVaultClip && item.vaultFilePath ? (
              <button
                type="button"
                className="vp-rss-action-btn mod-cta"
                onClick={() => void handleOpenClipFile()}
                title="在 Obsidian 编辑器中打开原笔记"
              >
                <Icon name="file-text" size={14} />
                <span>打开原笔记</span>
              </button>
            ) : (
              <button
                type="button"
                className="vp-rss-action-btn mod-cta"
                disabled={busyAction !== null}
                onClick={() => void handleClip()}
                title="保存到剪藏文件夹"
              >
                <Icon name="bookmark-plus" size={14} />
                <span>{busyAction === "clip" ? "保存中…" : "剪藏"}</span>
              </button>
            )}

            <button
              type="button"
              className="vp-rss-action-btn"
              disabled={busyAction !== null}
              onClick={() => void handleSaveToDaily()}
              title="将本文收录到今日日记（自动防重）"
            >
              <Icon name="calendar-plus" size={14} />
              <span>{busyAction === "daily" ? "写入中…" : "记日记"}</span>
            </button>

            <button
              type="button"
              className="vp-rss-action-btn"
              disabled={busyAction !== null}
              onClick={() => void handleTopic()}
              title="转入公众号 Mason Builds 选题库"
            >
              <Icon name="pen-tool" size={14} />
              <span>转选题</span>
            </button>

            <button
              type="button"
              className={`vp-rss-action-btn ${memoOpen ? "is-active" : ""}`}
              onClick={() => setMemoOpen((v) => !v)}
              title="附带感想写入今日随手记"
            >
              <Icon name="zap" size={14} />
              <span>闪念</span>
            </button>

            <button
              type="button"
              className={`vp-rss-action-btn ${aiSummary ? "is-active" : ""}`}
              disabled={summarizing}
              onClick={() => void handleSummarize()}
              title="调用 AI 提炼核心观点"
            >
              <Icon name="sparkles" size={14} />
              <span>{summarizing ? "提炼中…" : "AI 速读"}</span>
            </button>

            {!item.isVaultClip && (
              <button
                type="button"
                className={`vp-rss-action-btn ${fullMarkdown !== null ? "is-active" : ""}`}
                disabled={fetchingFull}
                onClick={() => void handleFetchFull()}
                title={
                  !item.remoteEntryId && fullMarkdown !== null
                    ? "点击切回 RSS 原内容"
                    : "从原网页抽取完整正文"
                }
              >
                <Icon name="file-down" size={14} />
                <span>
                  {fetchingFull ? "抓取中…" : fullMarkdown !== null ? "已加载全文" : "抓取全文"}
                </span>
              </button>
            )}
          </div>

          <div className="vp-rss-drawer-util-ops">
            <div className="vp-rss-placement-switch" role="group" aria-label="阅读窗口位置">
              <button
                type="button"
                className={`vp-rss-icon-btn ${placement === "center" ? "is-active" : ""}`}
                title="居中精读"
                onClick={() => handleSelectPlacement("center")}
              >
                <Icon name="panel-top" size={14} />
              </button>
              <button
                type="button"
                className={`vp-rss-icon-btn ${placement === "wide" ? "is-active" : ""}`}
                title="宽屏精读"
                onClick={() => handleSelectPlacement("wide")}
              >
                <Icon name="maximize-2" size={14} />
              </button>
              <button
                type="button"
                className={`vp-rss-icon-btn ${placement === "right" ? "is-active" : ""}`}
                title="右侧抽屉"
                onClick={() => handleSelectPlacement("right")}
              >
                <Icon name="panel-right" size={14} />
              </button>
            </div>

            {onPrev && (
              <button
                type="button"
                className="vp-rss-icon-btn"
                title="上一篇 (k)"
                onClick={onPrev}
              >
                <Icon name="chevron-up" size={15} />
              </button>
            )}
            {onNext && (
              <button
                type="button"
                className="vp-rss-icon-btn"
                title="下一篇 (j)"
                onClick={onNext}
              >
                <Icon name="chevron-down" size={15} />
              </button>
            )}
            <button
              type="button"
              className={`vp-rss-icon-btn ${isStarred ? "is-starred" : ""}`}
              title={isStarred ? "取消收藏 (s)" : "收藏 (s)"}
              onClick={() => onToggleStar(item)}
            >
              <Icon name="star" size={15} />
            </button>
            <button
              type="button"
              className="vp-rss-icon-btn"
              title={isRead ? "标为未读 (m)" : "标为已读 (m)"}
              onClick={() => onToggleRead(item)}
            >
              <Icon name={isRead ? "circle-dot" : "check"} size={15} />
            </button>
            <a
              className="vp-rss-icon-btn"
              href={item.link}
              target="_blank"
              rel="noreferrer"
              title="在浏览器中打开原文"
            >
              <Icon name="external-link" size={15} />
            </a>
            <button
              type="button"
              className="vp-rss-icon-btn"
              title="关闭 (Esc)"
              onClick={onClose}
            >
              <Icon name="x" size={16} />
            </button>
          </div>
        </div>

        {memoOpen && (
          <div className="vp-rss-memo-popover">
            <input
              type="text"
              className="vp-rss-memo-input"
              placeholder="写一句阅读灵感（留空则直接记录文章链接）…"
              value={memoNote}
              onChange={(e) => setMemoNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSaveMemo();
                }
              }}
              autoFocus
            />
            <button
              type="button"
              className="mod-cta"
              disabled={busyAction !== null}
              onClick={() => void handleSaveMemo()}
            >
              写入随手记
            </button>
          </div>
        )}

        {selectionBar && (
          <div
            className="vp-rss-selection-bar"
            style={{ top: `${selectionBar.top}px`, left: `${selectionBar.left}px` }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button type="button" onClick={() => void handleExcerptDaily()}>
              <Icon name="book-open-check" size={12} />
              <span>写入今日日记</span>
            </button>
            <button type="button" onClick={() => void handleExcerptMemo()}>
              <Icon name="zap" size={12} />
              <span>记入随手记</span>
            </button>
            <button type="button" onClick={() => void handleCopyExcerpt()}>
              <Icon name="copy" size={12} />
              <span>复制引用</span>
            </button>
          </div>
        )}

        <div
          className="vp-rss-drawer-scroll"
          onScroll={() => {
            if (selectionBar) setSelectionBar(null);
          }}
        >
          <div className="vp-rss-drawer-inner">
            <header className="vp-rss-article-header">
              <div className="vp-rss-article-meta">
                <a href={item.channelUrl} target="_blank" rel="noreferrer">
                  {item.channelName}
                </a>
                <span>·</span>
                <span title={new Date(item.publishedAt).toLocaleString()}>
                  {formatRelativeTime(item.publishedAt)}
                </span>
                {item.author && (
                  <>
                    <span>·</span>
                    <span>{item.author}</span>
                  </>
                )}
                {item.domain && !item.isVaultClip && (
                  <>
                    <span>·</span>
                    <span>{item.domain}</span>
                  </>
                )}
              </div>

              <h1 className="vp-rss-article-title">
                <a href={item.link} target="_blank" rel="noreferrer">
                  {displayTitle}
                </a>
              </h1>

              {preferZhTitle && item.titleZh && item.titleZh !== item.title && (
                <div className="vp-rss-article-subtitle">{item.title}</div>
              )}

              {item.categories.length > 0 && (
                <div className="vp-rss-item-tags">
                  {item.categories.map((cat) => (
                    <span key={cat} className="vp-rss-tag-pill">
                      {cat}
                    </span>
                  ))}
                </div>
              )}
            </header>

            <div className="vp-rss-mode-tabs">
              <button
                type="button"
                className={`vp-rss-mode-tab ${readingMode === "original" ? "is-active" : ""}`}
                onClick={() => setReadingMode("original")}
              >
                原文内容
              </button>

              {showRemoteRewriteTab && (
                <button
                  type="button"
                  className={`vp-rss-mode-tab ${readingMode === "remote-rewrite" ? "is-active" : ""}`}
                  disabled={loadingRewrite}
                  onClick={() => void handleSwitchRemoteRewrite()}
                  title="零 Token 直接读取云端中文精读版"
                >
                  <Icon name="languages" size={12} />
                  <span>{loadingRewrite ? "加载精读…" : "云端中文精读"}</span>
                </button>
              )}

              <button
                type="button"
                className={`vp-rss-mode-tab ${readingMode === "ai-zh" ? "is-active" : ""}`}
                disabled={translating}
                onClick={() => void handleSwitchAiZh(false)}
                title="使用当前 AI 后端生成并缓存中文精读版"
              >
                <Icon name="sparkles" size={12} />
                <span>{translating ? "AI 精读生成中…" : "AI 中文精读"}</span>
              </button>

              {readingMode === "ai-zh" && aiTranslation && !translating && (
                <button
                  type="button"
                  className="vp-rss-mode-refresh"
                  title="重新生成 AI 中文精读"
                  onClick={() => void handleSwitchAiZh(true)}
                >
                  <Icon name="refresh-cw" size={11} />
                </button>
              )}
            </div>

            {tocItems.length >= 2 && (
              <div className="vp-rss-toc">
                <button
                  type="button"
                  className="vp-rss-toc-toggle"
                  onClick={() => setTocOpen((v) => !v)}
                >
                  <Icon name="list-tree" size={13} />
                  <span>文章大纲（{tocItems.length} 节）</span>
                  <Icon name={tocOpen ? "chevron-up" : "chevron-down"} size={13} />
                </button>
                {tocOpen && (
                  <ul className="vp-rss-toc-list">
                    {tocItems.map((h) => (
                      <li
                        key={`${h.index}-${h.text}`}
                        className={`vp-rss-toc-item level-${h.level}`}
                        onClick={() => scrollToHeading(h.index)}
                      >
                        {h.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {item.audioUrl && (
              <div className="vp-rss-audio-bar">
                <div className="vp-rss-audio-label">
                  <Icon name="headphones" size={14} />
                  <span>播客音频</span>
                </div>
                <audio controls preload="none" src={item.audioUrl} />
              </div>
            )}

            {videoEmbed && (
              <div className="vp-rss-video-box">
                <button
                  type="button"
                  className="vp-rss-video-toggle"
                  onClick={() => setVideoOpen((v) => !v)}
                >
                  <Icon name="play-circle" size={14} />
                  <span>
                    {videoOpen ? `收起内嵌 ${videoEmbed.label}` : `展开内嵌 ${videoEmbed.label}`}
                  </span>
                </button>
                {videoOpen && (
                  <div className="vp-rss-video-frame-wrap">
                    <iframe
                      src={videoEmbed.embedUrl}
                      title={displayTitle}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                )}
              </div>
            )}

            {aiSummary && (
              <div className="vp-rss-ai-callout">
                <div className="vp-rss-ai-callout-head">
                  <div className="vp-rss-ai-callout-title">
                    <Icon name="sparkles" size={14} />
                    <span>AI 速读提炼</span>
                  </div>
                  <button
                    type="button"
                    className="vp-rss-micro-text-btn"
                    onClick={() => void handleClip()}
                  >
                    连同摘要剪藏
                  </button>
                </div>
                <div ref={summaryRef} className="vp-rss-markdown-body markdown-rendered" />
              </div>
            )}

            {item.imageUrl &&
              readingMode === "original" &&
              fullMarkdown === null &&
              !displayedMarkdown.includes(item.imageUrl) &&
              heroImgStatus !== "failed" && (
                <div className="vp-rss-article-hero">
                  <span
                    className={`vp-rss-img-frame ${
                      heroImgStatus === "loaded" ? "is-loaded" : "is-loading"
                    }`}
                  >
                    {heroImgSrc && (
                      <img
                        key={heroImgSrc}
                        src={heroImgSrc}
                        alt=""
                        loading="lazy"
                        className={heroImgStatus === "loaded" ? "vp-img-ready" : undefined}
                        referrerPolicy={needsNoReferrer(item.imageUrl) ? "no-referrer" : undefined}
                        onLoad={() => {
                          heroProxyStateRef.current.proxying = false;
                          setHeroImgStatus("loaded");
                        }}
                        onError={() => {
                          if (heroProxyStateRef.current.proxying) return;
                          if (heroProxyStateRef.current.tried) {
                            setHeroImgStatus("failed");
                            return;
                          }
                          heroProxyStateRef.current = { tried: true, proxying: true };
                          const rawUrl = item.imageUrl;
                          const expectedItemId = item.id;
                          void plugin.rssService
                            .fetchProxiedImageUrl(rawUrl, item.link || item.channelUrl)
                            .then((blobUrl) => {
                              if (activeItemIdRef.current !== expectedItemId) return;
                              heroProxyStateRef.current.proxying = false;
                              if (blobUrl) {
                                setHeroImgSrc(blobUrl);
                              } else {
                                setHeroImgStatus("failed");
                              }
                            }).catch(() => {
                              if (activeItemIdRef.current !== expectedItemId) return;
                              heroProxyStateRef.current.proxying = false;
                              setHeroImgStatus("failed");
                            });
                        }}
                      />
                    )}
                    {heroImgStatus === "loading" && (
                      <span className="vp-rss-img-placeholder">
                        <span className="vp-rss-img-spinner" />
                        <span>图片加载中…</span>
                      </span>
                    )}
                  </span>
                </div>
              )}

            <div
              ref={bodyRef}
              className="vp-rss-markdown-body markdown-rendered"
              onMouseUp={handleBodyMouseUp}
            />
          </div>
        </div>
      </aside>
    </div>
  );
};
