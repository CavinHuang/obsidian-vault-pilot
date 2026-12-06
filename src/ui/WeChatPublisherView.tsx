import {
  App,
  FuzzySuggestModal,
  ItemView,
  Notice,
  sanitizeHTMLToDom,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { WeChatHighlightId, WeChatOptions, WeChatThemeId } from "../settings/types";
import {
  exportWeChatStandaloneHtml,
  extractPlainArticleText,
  loadCustomCssNote,
  prepareWeChatHtmlForClipboard,
  publishImagesToWeChatDraft,
  publishNoteToWeChatDraft,
  renderPlatformHtml,
  renderVaultNoteForWeChat,
  resolveWeChatAccountName,
  runPostPublishQuickAdd,
  WECHAT_HIGHLIGHT_LIST,
  WECHAT_THEMES,
  WECHAT_THEME_ORDER,
  WeChatRenderResult,
} from "../features/WeChatFormatter";
import { uiAction } from "../utils/uiAction";
import { Icon } from "./components/Icon";
import { MdToImageConverter } from "./wechat/MdToImageConverter";

export const VIEW_TYPE_WECHAT_PUBLISHER = "vault-pilot-wechat-publisher";

type PlatformTab = "wechat" | "zhihu" | "toutiao" | "twitter" | "redbook";

const EMPTY_RENDER: WeChatRenderResult = {
  scopedHtml: "",
  inlinedHtml: "",
  scopedCss: "",
  meta: {
    title: "未打开笔记",
    author: "",
    digest: "",
    cover: "",
    contentSourceUrl: "",
    needOpenComment: true,
    onlyFansCanComment: false,
  },
  plainWordCount: 0,
  readMinutes: 1,
  imageCount: 0,
  footnoteCount: 0,
  localImages: [],
};

const PLATFORM_TABS: { id: PlatformTab; label: string }[] = [
  { id: "wechat", label: "公众号" },
  { id: "zhihu", label: "知乎" },
  { id: "toutiao", label: "头条" },
  { id: "twitter", label: "𝕏 文章" },
  { id: "redbook", label: "贴图" },
];

/** Fuzzy picker modal for selecting a vault image as article cover. */
class VaultImageSuggestModal extends FuzzySuggestModal<TFile> {
  private readonly files: TFile[];
  private readonly onPick: (file: TFile) => void;

  constructor(app: App, onPick: (file: TFile) => void) {
    super(app);
    this.onPick = onPick;
    const exts = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
    this.files = app.vault
      .getFiles()
      .filter((f) => exts.has(f.extension.toLowerCase()))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);
    this.setPlaceholder("搜索库内图片作为公众号封面…");
  }

  getItems(): TFile[] {
    return this.files;
  }

  getItemText(item: TFile): string {
    return item.path;
  }

  onChooseItem(item: TFile): void {
    this.onPick(item);
  }
}

interface CoverPickerProps {
  app: App;
  readOnly: boolean;
  frontmatterCoverUrl: string;
  manualCoverUrl: string;
  manualCoverLabel: string;
  onSelectLocalFile: (file: File) => void;
  onSelectVaultFile: (file: TFile) => void;
  onClearManual: () => void;
}

/** 1:1 port of NoteToMP Cover.tsx (120×80 dashed box that flips internally to 本地图片 / 库内图片). */
const CoverPicker: React.FC<CoverPickerProps> = ({
  app,
  readOnly,
  frontmatterCoverUrl,
  manualCoverUrl,
  manualCoverLabel,
  onSelectLocalFile,
  onSelectVaultFile,
  onClearManual,
}) => {
  const [showSourceOptions, setShowSourceOptions] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!showSourceOptions) return;
    const onDocDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setShowSourceOptions(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowSourceOptions(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showSourceOptions]);

  const displayedCover = readOnly && frontmatterCoverUrl ? frontmatterCoverUrl : manualCoverUrl;

  return (
    <div ref={boxRef} className="nmp-cover-wrap">
      <div
        className={`nmp-cover-box ${displayedCover ? "has-image" : ""}`}
        onClick={() => {
          if (readOnly) return;
          setShowSourceOptions((v) => !v);
        }}
        title={
          readOnly
            ? "当前封面由文章 Frontmatter cover 字段指定"
            : manualCoverLabel || "点击添加公众号文章封面（本地图片或库内图片）"
        }
      >
        {showSourceOptions ? (
          <div
            className="nmp-cover-source-options"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="nmp-cover-source-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              本地图片
            </button>
            <button
              type="button"
              className="nmp-cover-source-btn"
              onClick={() => {
                setShowSourceOptions(false);
                new VaultImageSuggestModal(app, (picked) => {
                  onSelectVaultFile(picked);
                }).open();
              }}
            >
              库内图片
            </button>
          </div>
        ) : displayedCover ? (
          <>
            <img className="nmp-cover-img" src={displayedCover} alt="Cover Preview" />
            {!readOnly && (
              <button
                type="button"
                className="nmp-cover-clear"
                title="移除封面"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowSourceOptions(false);
                  onClearManual();
                }}
              >
                ×
              </button>
            )}
          </>
        ) : (
          <div className="nmp-cover-placeholder">
            <Icon name="plus" size={20} />
            <div>添加封面</div>
          </div>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".jpeg,.jpg,.png,.webp,image/*"
        className="nmp-hidden-input"
        onChange={(e) => {
          setShowSourceOptions(false);
          const file = e.target.files?.[0];
          if (file) onSelectLocalFile(file);
          e.target.value = "";
        }}
      />
    </div>
  );
};

interface ThemeMenuProps {
  disabled: boolean;
  themeId: WeChatThemeId;
  highlightId: WeChatHighlightId;
  onSelectTheme: (id: WeChatThemeId) => void;
  onSelectHighlight: (id: WeChatHighlightId) => void;
}

const ThemeMenuDropdown: React.FC<ThemeMenuProps> = ({
  disabled,
  themeId,
  highlightId,
  onSelectTheme,
  onSelectHighlight,
}) => {
  const [open, setOpen] = useState(false);
  const [subMenu, setSubMenu] = useState<"theme" | "highlight" | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setSubMenu(null);
      return;
    }
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const currentTheme = WECHAT_THEMES[themeId] ?? WECHAT_THEMES["mason-green"];
  const currentHighlight =
    WECHAT_HIGHLIGHT_LIST.find((h) => h.id === highlightId) ?? WECHAT_HIGHLIGHT_LIST[0];

  return (
    <div ref={wrapRef} className="nmp-theme-wrap">
      <button
        type="button"
        disabled={disabled}
        className={`nmp-btn ${open ? "is-active" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title={
          disabled
            ? "主题已由当前笔记 Frontmatter 指定"
            : `当前主题：${currentTheme.name} · 代码高亮：${currentHighlight.name}`
        }
      >
        <span>主题</span>
      </button>

      {open && (
        <div className="nmp-theme-menu" role="menu">
          <div
            className={`nmp-theme-parent ${subMenu === "theme" ? "is-open" : ""}`}
            onMouseEnter={() => setSubMenu("theme")}
            onClick={() => setSubMenu((prev) => (prev === "theme" ? null : "theme"))}
          >
            <Icon name="chevron-left" size={12} />
            <span className="nmp-theme-parent-title">主题</span>
            <span className="nmp-theme-parent-val">{currentTheme.name}</span>

            {subMenu === "theme" && (
              <div className="nmp-theme-submenu" onClick={(e) => e.stopPropagation()}>
                {WECHAT_THEME_ORDER.map((id) => {
                  const item = WECHAT_THEMES[id];
                  const active = id === themeId;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`nmp-radio-item ${active ? "is-checked" : ""}`}
                      onClick={() => {
                        onSelectTheme(id);
                        setOpen(false);
                      }}
                    >
                      <span className="nmp-radio-dot" />
                      <span className="nmp-radio-label">{item.name}</span>
                      <span className="nmp-radio-author">{item.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div
            className={`nmp-theme-parent ${subMenu === "highlight" ? "is-open" : ""}`}
            onMouseEnter={() => setSubMenu("highlight")}
            onClick={() => setSubMenu((prev) => (prev === "highlight" ? null : "highlight"))}
          >
            <Icon name="chevron-left" size={12} />
            <span className="nmp-theme-parent-title">代码高亮</span>
            <span className="nmp-theme-parent-val">{currentHighlight.name}</span>

            {subMenu === "highlight" && (
              <div className="nmp-theme-submenu" onClick={(e) => e.stopPropagation()}>
                {WECHAT_HIGHLIGHT_LIST.map((hl) => {
                  const active = hl.id === highlightId;
                  return (
                    <button
                      key={hl.id}
                      type="button"
                      className={`nmp-radio-item ${active ? "is-checked" : ""}`}
                      onClick={() => {
                        onSelectHighlight(hl.id);
                        setOpen(false);
                      }}
                    >
                      <span className="nmp-radio-dot" />
                      <span className="nmp-radio-label">{hl.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface NoteToMPAppProps {
  plugin: VaultPilotPlugin;
  refreshSignal: number;
}

const NoteToMPApp: React.FC<NoteToMPAppProps> = ({ plugin, refreshSignal }) => {
  const app = plugin.app;

  const [activeTab, setActiveTab] = useState<PlatformTab>("wechat");
  const [panelCollapsed, setPanelCollapsed] = useState(false);

  const [themeId, setThemeId] = useState<WeChatThemeId>(plugin.settings.wechatTheme);
  const [options, setOptions] = useState<WeChatOptions>(() => ({
    ...plugin.settings.wechatOptions,
  }));
  const [customCss, setCustomCss] = useState("");

  const [activeFilePath, setActiveFilePath] = useState<string>("");
  const [markdown, setMarkdown] = useState<string>("");
  const [wechatRender, setWechatRender] = useState<WeChatRenderResult>(EMPTY_RENDER);
  const [platformRender, setPlatformRender] = useState<WeChatRenderResult>(EMPTY_RENDER);

  // Manual cover selection (Local File or Vault TFile)
  const [manualCoverFile, setManualCoverFile] = useState<File | null>(null);
  const [manualCoverVaultFile, setManualCoverVaultFile] = useState<TFile | null>(null);
  const [manualCoverBlobUrl, setManualCoverBlobUrl] = useState<string>("");

  const [busyMessage, setBusyMessage] = useState<string | null>(null);

  const wechatStyleRef = useRef<HTMLStyleElement | null>(null);
  const wechatBodyRef = useRef<HTMLDivElement | null>(null);
  const cleanStyleRef = useRef<HTMLStyleElement | null>(null);
  const cleanBodyRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(false);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setThemeId(plugin.settings.wechatTheme);
    setOptions({ ...plugin.settings.wechatOptions });
  }, [plugin, refreshSignal]);

  useEffect(() => {
    return () => {
      if (manualCoverBlobUrl) URL.revokeObjectURL(manualCoverBlobUrl);
    };
  }, [manualCoverBlobUrl]);

  const loadNoteByPath = useCallback(
    async (explicitPath?: string) => {
      const seq = ++loadSeqRef.current;
      try {
        const candidate =
          (explicitPath ? app.vault.getAbstractFileByPath(explicitPath) : null) ??
          plugin.getLastActiveMarkdownFile?.() ??
          app.workspace.getActiveFile();
        let target: TFile | null =
          candidate instanceof TFile && candidate.extension === "md" ? candidate : null;

        if (!target) {
          const mdLeaf = app.workspace.getLeavesOfType("markdown")[0];
          const leafFile = (mdLeaf?.view as { file?: unknown } | undefined)?.file;
          if (leafFile instanceof TFile && leafFile.extension === "md") target = leafFile;
        }
        if (!target) {
          const fallback = app.vault
            .getMarkdownFiles()
            .filter(
              (f) => !f.path.startsWith("WXLink/") && !f.path.startsWith("00-凭证保险箱/")
            )
            .sort((a, b) => b.stat.mtime - a.stat.mtime)[0];
          target = fallback ?? null;
        }
        if (!target) return;

        const text = await app.vault.cachedRead(target);
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setActiveFilePath(target.path);
        setMarkdown(text);
      } catch {
        if (mountedRef.current && seq === loadSeqRef.current) {
          new Notice("读取当前笔记失败，请点击刷新重试");
        }
      }
    },
    [app, plugin]
  );

  useEffect(() => {
    void loadNoteByPath();
  }, [loadNoteByPath, refreshSignal]);

  useEffect(() => {
    const onActiveLeaf = () => {
      const f = app.workspace.getActiveFile();
      if (f instanceof TFile && f.extension === "md" && f.path !== activeFilePath) {
        void loadNoteByPath(f.path);
      }
    };
    let timer: number | null = null;
    const onModify = (file: unknown) => {
      if (file instanceof TFile && file.path === activeFilePath) {
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => void loadNoteByPath(file.path), 360);
      }
    };
    const onMetaChange = (file: unknown) => {
      if (file instanceof TFile && file.path === activeFilePath) {
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => void loadNoteByPath(file.path), 280);
      }
    };
    const r1 = app.workspace.on("active-leaf-change", onActiveLeaf);
    const r2 = app.vault.on("modify", onModify);
    const r3 = app.metadataCache.on("changed", onMetaChange);
    return () => {
      app.workspace.offref(r1);
      app.vault.offref(r2);
      app.metadataCache.offref(r3);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [app, activeFilePath, loadNoteByPath]);

  useEffect(() => {
    let active = true;
    void loadCustomCssNote(app, options.customCssNote || "").then((css) => {
      if (active && mountedRef.current) setCustomCss(css);
    });
    return () => {
      active = false;
    };
  }, [app, options.customCssNote, refreshSignal]);

  const activeFile = useMemo(
    () => (activeFilePath ? app.vault.getFileByPath(activeFilePath) : null),
    [app, activeFilePath]
  );

  // Render WeChat HTML (also used by 贴图 MdToImageConverter) or Zhihu/Toutiao/Twitter HTML
  useEffect(() => {
    let cancelled = false;
    if (!markdown.trim()) {
      setWechatRender(EMPTY_RENDER);
      setPlatformRender(EMPTY_RENDER);
      return;
    }
    if (activeTab === "wechat" || activeTab === "redbook") {
      void renderVaultNoteForWeChat(app, activeFile, markdown, themeId, options, customCss).then(
        (res) => {
          if (!cancelled && mountedRef.current) setWechatRender(res);
        }
      );
    } else {
      void renderPlatformHtml(app, activeFile, markdown, activeTab).then((res) => {
        if (!cancelled && mountedRef.current) setPlatformRender(res);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [app, activeFile, markdown, themeId, options, customCss, activeTab]);

  // Mount DOM cleanly via sanitizeHTMLToDom
  useEffect(() => {
    if (activeTab === "wechat") {
      if (wechatStyleRef.current) wechatStyleRef.current.textContent = wechatRender.scopedCss;
      if (wechatBodyRef.current) {
        wechatBodyRef.current.replaceChildren(
          sanitizeHTMLToDom(wechatRender.inlinedHtml || wechatRender.scopedHtml)
        );
      }
    } else if (activeTab === "zhihu" || activeTab === "toutiao" || activeTab === "twitter") {
      if (cleanStyleRef.current) cleanStyleRef.current.textContent = platformRender.scopedCss;
      if (cleanBodyRef.current) {
        cleanBodyRef.current.replaceChildren(
          sanitizeHTMLToDom(platformRender.inlinedHtml || platformRender.scopedHtml)
        );
      }
    }
  }, [activeTab, wechatRender, platformRender]);

  const persistOptions = useCallback(
    (updater: (prev: WeChatOptions) => WeChatOptions) => {
      setOptions((prev) => {
        const next = updater(prev);
        plugin.settings.wechatOptions = next;
        void plugin.saveSettings().catch(() => new Notice("保存排版设置失败"));
        return next;
      });
    },
    [plugin]
  );

  const selectTheme = (id: WeChatThemeId) => {
    setThemeId(id);
    plugin.settings.wechatTheme = id;
    void plugin.saveSettings().catch(() => new Notice("保存主题失败"));
  };

  const selectHighlight = (id: WeChatHighlightId) => {
    persistOptions((prev) => ({ ...prev, highlightTheme: id }));
  };

  const accounts = options.accounts;
  const fmAppid = wechatRender.meta.appid;
  const resolvedAccount =
    (fmAppid ? accounts.find((a) => a.appid === fmAppid || a.id === fmAppid) : undefined) ??
    accounts.find((a) => a.id === options.activeAccountId) ??
    accounts[0] ??
    null;

  const fmCoverRaw = wechatRender.meta.cover.trim();
  const frontmatterCoverUrl = useMemo(() => {
    if (!fmCoverRaw) return "";
    if (/^https?:\/\//i.test(fmCoverRaw)) return fmCoverRaw;
    const f =
      app.metadataCache.getFirstLinkpathDest(
        fmCoverRaw.replace(/^\[\[|\]\]$/g, ""),
        activeFilePath
      ) ?? app.vault.getFileByPath(fmCoverRaw);
    return f ? app.vault.getResourcePath(f) : "";
  }, [app, activeFilePath, fmCoverRaw]);

  const hasFrontmatterTheme = Boolean(
    activeFile &&
      (() => {
        const fm = app.metadataCache.getFileCache(activeFile)?.frontmatter;
        return Boolean(fm && (fm.theme || fm["样式"]));
      })()
  );

  const handleManualLocalFile = (file: File) => {
    if (manualCoverBlobUrl) URL.revokeObjectURL(manualCoverBlobUrl);
    setManualCoverFile(file);
    setManualCoverVaultFile(null);
    setManualCoverBlobUrl(URL.createObjectURL(file));
  };

  const handleManualVaultFile = (file: TFile) => {
    if (manualCoverBlobUrl) URL.revokeObjectURL(manualCoverBlobUrl);
    setManualCoverFile(null);
    setManualCoverVaultFile(file);
    setManualCoverBlobUrl(app.vault.getResourcePath(file));
  };

  const clearManualCover = () => {
    if (manualCoverBlobUrl) URL.revokeObjectURL(manualCoverBlobUrl);
    setManualCoverFile(null);
    setManualCoverVaultFile(null);
    setManualCoverBlobUrl("");
  };

  const handleRefresh = async () => {
    await loadNoteByPath(activeFilePath || undefined);
    const css = await loadCustomCssNote(app, options.customCssNote || "");
    if (mountedRef.current) setCustomCss(css);
    new Notice("刷新成功");
  };

  const handleCopyWeChat = uiAction(async () => {
    if (!wechatRender.inlinedHtml) {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }
    setBusyMessage("正在处理图片与样式…");
    try {
      const prepared = await prepareWeChatHtmlForClipboard(
        app,
        wechatRender.inlinedHtml,
        wechatRender.localImages
      );
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([prepared], { type: "text/html" }),
            "text/plain": new Blob([markdown], { type: "text/plain" }),
          }),
        ]);
        new Notice("复制成功，快去粘贴吧！");
      } catch {
        await navigator.clipboard.writeText(prepared);
        new Notice("已复制内联 HTML 源码");
      }
    } finally {
      if (mountedRef.current) setBusyMessage(null);
    }
  }, "复制失败");

  const handleCopyPlatform = uiAction(async () => {
    if (!platformRender.inlinedHtml) {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }
    const prepared = await prepareWeChatHtmlForClipboard(
      app,
      platformRender.inlinedHtml,
      platformRender.localImages
    );
    const plain = extractPlainArticleText(platformRender.scopedHtml || prepared);
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([prepared], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
      new Notice("复制成功，快去粘贴吧！");
    } catch {
      await navigator.clipboard.writeText(prepared);
      new Notice("复制成功");
    }
  }, "复制失败");

  const handlePublishArticle = uiAction(async () => {
    if (!resolvedAccount) {
      new Notice("请先在设置中配置至少一个公众号账号");
      return;
    }
    if (!wechatRender.inlinedHtml) {
      new Notice("当前没有可发布的笔记内容");
      return;
    }
    const effectiveMeta = {
      ...wechatRender.meta,
      cover: manualCoverVaultFile?.path ?? wechatRender.meta.cover,
    };
    setBusyMessage("正在上传并创建草稿…");
    try {
      const res = await publishNoteToWeChatDraft(
        app,
        resolvedAccount,
        effectiveMeta,
        wechatRender.inlinedHtml,
        wechatRender.localImages,
        (step) => {
          if (mountedRef.current) setBusyMessage(step);
        },
        {
          coverFile: manualCoverFile,
          imageFrameConfig: options.imageFrameConfig,
          watermarkImage: options.watermarkImage,
        }
      );
      if (activeFile && options.postPublishChoice?.trim()) {
        void runPostPublishQuickAdd(
          app,
          activeFile,
          resolveWeChatAccountName(accounts, resolvedAccount.appid),
          res.mediaId,
          res.thumbMediaId,
          options.postPublishChoice
        );
      }
    } finally {
      if (mountedRef.current) setBusyMessage(null);
    }
  }, "发布失败");

  const handlePublishNewspicFromWeChat = uiAction(async () => {
    if (!resolvedAccount) {
      new Notice("请先在设置中配置公众号账号");
      return;
    }
    if (!wechatRender.localImages.length) {
      new Notice("没有图片需要发布，请切换至「贴图」页生成并发布卡片");
      return;
    }
    setBusyMessage("正在上传图片贴图…");
    try {
      const files: { bytes: ArrayBuffer; filename: string; mime: string }[] = [];
      for (const ref of wechatRender.localImages) {
        const f = app.vault.getFileByPath(ref.path);
        if (!f) continue;
        const bytes = await app.vault.readBinary(f);
        const ext = f.extension.toLowerCase();
        const mime =
          ext === "png"
            ? "image/png"
            : ext === "gif"
            ? "image/gif"
            : ext === "webp"
            ? "image/webp"
            : "image/jpeg";
        files.push({ bytes, filename: f.name, mime });
      }
      const desc = extractPlainArticleText(wechatRender.inlinedHtml);
      await publishImagesToWeChatDraft(
        resolvedAccount,
        {
          title: wechatRender.meta.title,
          digest: desc,
          needOpenComment: wechatRender.meta.needOpenComment,
          onlyFansCanComment: wechatRender.meta.onlyFansCanComment,
        },
        files
      );
    } finally {
      if (mountedRef.current) setBusyMessage(null);
    }
  }, "发布失败");

  const platformButtonInfo = useMemo(() => {
    if (activeTab === "zhihu") {
      return { title: "去知乎", url: "https://zhuanlan.zhihu.com/write" };
    }
    if (activeTab === "toutiao") {
      return {
        title: "去头条",
        url: "https://mp.toutiao.com/profile_v4/graphic/publish",
      };
    }
    return { title: "去 𝕏", url: "https://x.com/compose/articles" };
  }, [activeTab]);

  return (
    <div className={`nmp-root ${panelCollapsed ? "is-collapsed" : ""}`}>
      {panelCollapsed && (
        <button
          type="button"
          className="nmp-collapse-float"
          title="展开"
          onClick={() => setPanelCollapsed(false)}
        >
          <Icon name="chevrons-down" size={14} />
        </button>
      )}

      {!panelCollapsed && (
        <div className="nmp-tabs-header">
          <div className="nmp-tabs-list" role="tablist">
            {PLATFORM_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`nmp-tab-btn ${activeTab === tab.id ? "is-active" : ""}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="nmp-collapse-btn"
            title="折叠"
            onClick={() => setPanelCollapsed(true)}
          >
            <Icon name="chevrons-up" size={14} />
          </button>
        </div>
      )}

      {/* Tab 1: 公众号 (Wechat.tsx) */}
      {activeTab === "wechat" && (
        <div className="nmp-tab-body">
          {!panelCollapsed && (
            <div className="nmp-panel">
              <div className="nmp-panel-left">
                <CoverPicker
                  app={app}
                  readOnly={Boolean(fmCoverRaw)}
                  frontmatterCoverUrl={frontmatterCoverUrl}
                  manualCoverUrl={manualCoverBlobUrl}
                  manualCoverLabel={manualCoverFile?.name || manualCoverVaultFile?.path || ""}
                  onSelectLocalFile={handleManualLocalFile}
                  onSelectVaultFile={handleManualVaultFile}
                  onClearManual={clearManualCover}
                />
              </div>
              <div className="nmp-panel-right">
                <select
                  className="nmp-select"
                  disabled={Boolean(fmAppid)}
                  value={resolvedAccount?.id ?? ""}
                  aria-label="选择公众号"
                  onChange={(e) => {
                    const nextId = e.target.value;
                    persistOptions((prev) => ({ ...prev, activeAccountId: nextId }));
                  }}
                >
                  {accounts.length === 0 ? (
                    <option value="">请在设置添加公众号</option>
                  ) : (
                    accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  className="nmp-btn"
                  onClick={() => window.open("https://mp.weixin.qq.com", "_blank")}
                >
                  去公众号后台
                </button>
                <button
                  type="button"
                  className="nmp-btn"
                  onClick={uiAction(handleRefresh, "刷新失败")}
                >
                  刷新
                </button>
                <div className="nmp-line-break" />
                <button type="button" className="nmp-btn" onClick={handlePublishArticle}>
                  发文章
                </button>
                <button
                  type="button"
                  className="nmp-btn"
                  onClick={handlePublishNewspicFromWeChat}
                >
                  发贴图
                </button>
                <button type="button" className="nmp-btn" onClick={handleCopyWeChat}>
                  复制
                </button>
                <ThemeMenuDropdown
                  disabled={hasFrontmatterTheme}
                  themeId={themeId}
                  highlightId={options.highlightTheme}
                  onSelectTheme={selectTheme}
                  onSelectHighlight={selectHighlight}
                />
                <button
                  type="button"
                  className="nmp-btn"
                  onClick={() => {
                    if (!wechatRender.inlinedHtml) {
                      new Notice("请先打开一篇笔记");
                      return;
                    }
                    exportWeChatStandaloneHtml(
                      wechatRender.meta.title,
                      wechatRender.inlinedHtml
                    );
                    new Notice("导出成功");
                  }}
                >
                  导出
                </button>
              </div>
            </div>
          )}

          <div className="nmp-render-wrapper">
            <div className="nmp-render-root">
              <style ref={wechatStyleRef} />
              <div ref={wechatBodyRef} className="nmp-render-container" />
            </div>
          </div>
        </div>
      )}

      {/* Tabs 2–4: 知乎 / 头条 / 𝕏 文章 (NoteRender.tsx) */}
      {(activeTab === "zhihu" || activeTab === "toutiao" || activeTab === "twitter") && (
        <div className="nmp-tab-body">
          {!panelCollapsed && (
            <div className="nmp-note-panel">
              <button type="button" className="nmp-btn" onClick={handleCopyPlatform}>
                复制
              </button>
              <button
                type="button"
                className="nmp-btn"
                onClick={() => window.open(platformButtonInfo.url, "_blank")}
              >
                {platformButtonInfo.title}
              </button>
              <button
                type="button"
                className="nmp-btn"
                onClick={uiAction(handleRefresh, "刷新失败")}
              >
                刷新
              </button>
            </div>
          )}

          <div className="nmp-render-wrapper">
            <div className="nmp-render-root">
              <style ref={cleanStyleRef} />
              <div ref={cleanBodyRef} className="nmp-render-container" />
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: 贴图 (RedBook + MdToImageConverter) */}
      {activeTab === "redbook" && (
        <div className="nmp-tab-body">
          <MdToImageConverter
            activeFile={activeFile}
            htmlContent={wechatRender.scopedHtml}
            scopedCss={wechatRender.scopedCss}
            meta={wechatRender.meta}
            options={options}
            customCss={customCss}
            accounts={accounts}
            activeAccountId={resolvedAccount?.id ?? ""}
            onSelectAccount={(nextId) => {
              persistOptions((prev) => ({ ...prev, activeAccountId: nextId }));
            }}
            onRefresh={handleRefresh}
          />
        </div>
      )}

      {/* Centered 120×120 White Loading Overlay (NoteToMP Wechat.tsx / Loading.tsx) */}
      {busyMessage && (
        <div className="nmp-loading-overlay">
          <div className="nmp-loading-box" title={busyMessage}>
            <span className="nmp-spinner" />
            <span className="nmp-loading-label">{busyMessage}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export class WeChatPublisherView extends ItemView {
  private root: Root | null = null;
  private refreshSignal = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_WECHAT_PUBLISHER;
  }

  getDisplayText(): string {
    return "VaultPilot 公众号排版";
  }

  getIcon(): string {
    return "send";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.render();
  }

  render(): void {
    this.refreshSignal++;
    this.root?.render(
      <NoteToMPApp plugin={this.plugin} refreshSignal={this.refreshSignal} />
    );
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
