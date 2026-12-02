import { ItemView, Notice, WorkspaceLeaf } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { extractDomain, getRssItemDedupKey, RssItem } from "../core/RssParser";
import { isWechatFeedUrl, parseQiaomuSourceUrl, RssSnapshot } from "../core/RssService";
import { RssFeedConfig, RssGroupConfig, RssGroupStyle, RssThemeId } from "../settings/types";
import { Icon } from "./components/Icon";
import { RssArticleDrawer } from "./components/RssArticleDrawer";
import { RssFeedGroupCard, RssSourceFilterOption } from "./components/RssFeedGroupCard";
import {
  RssActivityWidget,
  RssCalendarWidget,
  RssFollowingWidget,
  RssSourcesWidget,
} from "./components/RssGlanceWidgets";
import { RssManageModal } from "./components/RssManageModal";

export const VIEW_TYPE_RSS = "vault-pilot-rss";

const GLANCE_THEMES: {
  id: RssThemeId;
  label: string;
  bg: string;
  accent: string;
}[] = [
  { id: "nordic-teal", label: "北欧青石 (默认)", bg: "#1c282b", accent: "#c7dcd9" },
  { id: "indigo-dark", label: "暗夜靛蓝", bg: "#17171c", accent: "#95a6ff" },
  { id: "warm-paper", label: "暖沙纸墨", bg: "#e2d2bb", accent: "#8a4f2b" },
  { id: "mint-dark", label: "薄荷暗夜", bg: "#141c1a", accent: "#6ee2a4" },
  { id: "amber-dark", label: "琥珀深黑", bg: "#111113", accent: "#f09a36" },
  { id: "crisp-light", label: "极简素白", bg: "#f4f5f7", accent: "#3f50c2" },
  { id: "obsidian", label: "跟随 Obsidian", bg: "var(--background-primary)", accent: "var(--vp-accent)" },
];

function toDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

interface RssReaderAppProps {
  plugin: VaultPilotPlugin;
  refreshSignal: number;
}

const RssReaderApp: React.FC<RssReaderAppProps> = ({ plugin, refreshSignal }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [snap, setSnap] = useState<RssSnapshot>(() => plugin.rssService.getSnapshot());
  const [activePage, setActivePage] = useState<string>("home");
  const [wechatStyle, setWechatStyle] = useState<RssGroupStyle>("list");
  const [theme, setTheme] = useState<RssThemeId>(
    () => plugin.settings.rss.theme || "nordic-teal"
  );
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedFeedUrl, setSelectedFeedUrl] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [clipItems, setClipItems] = useState<RssItem[]>([]);
  const [clipReadSet, setClipReadSet] = useState<Set<string>>(() => new Set());
  const [clipLimit, setClipLimit] = useState<number>(60);
  const [clipHasMore, setClipHasMore] = useState<boolean>(false);
  const [clipTotalCount, setClipTotalCount] = useState<number>(0);
  const [clipLoadingMore, setClipLoadingMore] = useState<boolean>(false);
  const preferZhTitle = plugin.settings.rss.preferZhTitle !== false;

  const clipLimitRef = useRef(clipLimit);
  const clipRequestRef = useRef(0);
  const mountedRef = useRef(false);
  useEffect(() => { clipLimitRef.current = clipLimit; }, [clipLimit]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const refreshClips = useCallback(async (limitOverride?: number) => {
    const request = ++clipRequestRef.current;
    const targetLimit = limitOverride ?? clipLimitRef.current;
    try {
      const state = await plugin.rssService.getVaultClipState(targetLimit);
      // 翻页、外部刷新和剪藏更新可交错，过期扫描不得回写。
      if (!mountedRef.current || request !== clipRequestRef.current) return;
      setClipItems(state.items);
      setClipReadSet(state.readIds);
      setClipHasMore(state.hasMore);
      setClipTotalCount(state.totalCount);
    } catch {
      if (mountedRef.current && request === clipRequestRef.current) new Notice("加载剪藏失败，请重试");
    }
  }, [plugin.rssService]);

  const handleLoadMoreClips = async () => {
    if (clipLoadingMore || !clipHasMore) return;
    const nextLimit = clipLimit + 60;
    setClipLoadingMore(true);
    setClipLimit(nextLimit);
    try {
      await refreshClips(nextLimit);
    } finally {
      if (mountedRef.current) setClipLoadingMore(false);
    }
  };

  useEffect(() => {
    setSnap(plugin.rssService.getSnapshot());
    const unsub = plugin.rssService.subscribe(() => {
      setSnap(plugin.rssService.getSnapshot());
    });
    void plugin.rssService.refreshOutdated(false).catch(() => {
      if (mountedRef.current) new Notice("刷新订阅失败，请重试");
    });
    void refreshClips();
    return unsub;
  }, [plugin.rssService, refreshClips]);

  useEffect(() => {
    if (refreshSignal > 0) {
      setSnap(plugin.rssService.getSnapshot());
    }
  }, [refreshSignal, plugin.rssService]);

  useEffect(() => {
    if (activePage === "clips") {
      void refreshClips();
    }
  }, [activePage, refreshClips]);

  const wechatFeeds = useMemo(() => {
    const seen = new Set<string>();
    const list: RssFeedConfig[] = [];
    for (const g of snap.groups) {
      for (const f of g.feeds) {
        if (f.enabled === false || !isWechatFeedUrl(f.url) || seen.has(f.url)) continue;
        seen.add(f.url);
        list.push(f);
      }
    }
    return list;
  }, [snap.groups]);

  useEffect(() => {
    if (
      activePage !== "home" &&
      activePage !== "wechat" &&
      activePage !== "starred" &&
      activePage !== "clips" &&
      !snap.groups.some((g) => g.id === activePage)
    ) {
      setActivePage("home");
    } else if (activePage === "wechat" && wechatFeeds.length === 0) {
      setActivePage("home");
    }
  }, [activePage, snap.groups, wechatFeeds.length]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const combinedReadSet = useMemo(() => {
    const merged = new Set(snap.readSet);
    for (const id of clipReadSet) merged.add(id);
    return merged;
  }, [snap.readSet, clipReadSet]);

  const matchesItemFilters = useCallback((
    item: RssItem,
    q: string,
    ignoreFeedFilter = false
  ): boolean => {
    if (unreadOnly && combinedReadSet.has(item.id)) return false;
    if (!ignoreFeedFilter && selectedFeedUrl && item.feedUrl !== selectedFeedUrl) return false;
    if (selectedDate && toDateKey(item.publishedAt) !== selectedDate) return false;
    if (q) {
      const hay = `${item.title} ${item.titleZh || ""} ${item.channelName} ${item.domain || ""} ${item.summary} ${item.summaryZh || ""} ${item.categories.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }, [unreadOnly, combinedReadSet, selectedFeedUrl, selectedDate]);

  const switchPage = (nextPage: string, preserveFeedUrl = false) => {
    setActivePage(nextPage);
    if (preserveFeedUrl || !selectedFeedUrl) return;
    if (nextPage === "home") return;
    if (nextPage === "wechat") {
      if (!isWechatFeedUrl(selectedFeedUrl)) setSelectedFeedUrl(null);
      return;
    }
    if (nextPage === "starred" || nextPage === "clips") {
      setSelectedFeedUrl(null);
      return;
    }
    const targetGroup = snap.groups.find((g) => g.id === nextPage);
    if (!targetGroup || !targetGroup.feeds.some((f) => f.url === selectedFeedUrl)) {
      setSelectedFeedUrl(null);
    }
  };

  const handleFocusSelectedFeed = () => {
    if (!selectedFeedUrl) return;
    if (isWechatFeedUrl(selectedFeedUrl)) {
      switchPage("wechat", true);
      return;
    }
    const owner = snap.groups.find((g) => g.feeds.some((f) => f.url === selectedFeedUrl));
    if (owner) {
      switchPage(owner.id, true);
    }
  };

  const filteredByGroupHome = useMemo(() => {
    const out: Record<string, RssItem[]> = {};
    const hasFilter = Boolean(selectedFeedUrl || selectedDate || normalizedQuery);
    for (const g of snap.groups) {
      if (selectedFeedUrl) {
        const ownsFeed = g.feeds.some((f) => f.enabled !== false && f.url === selectedFeedUrl);
        out[g.id] = ownsFeed
          ? (snap.itemsByFeed[selectedFeedUrl] || []).filter((it) =>
              matchesItemFilters(it, normalizedQuery)
            )
          : [];
      } else {
        const base = hasFilter
          ? snap.itemsByGroupAll[g.id] || []
          : snap.itemsByGroup[g.id] || [];
        out[g.id] = base.filter((it) => matchesItemFilters(it, normalizedQuery));
      }
    }
    return out;
  }, [snap, selectedFeedUrl, selectedDate, normalizedQuery, matchesItemFilters]);

  const wechatAllItems = useMemo(() => {
    const seen = new Set<string>();
    const list: RssItem[] = [];
    for (const f of wechatFeeds) {
      for (const it of snap.itemsByFeed[f.url] || []) {
        const key = getRssItemDedupKey(it);
        if (seen.has(key)) continue;
        seen.add(key);
        list.push(it);
      }
    }
    list.sort((a, b) => b.publishedAt - a.publishedAt);
    return list;
  }, [wechatFeeds, snap.itemsByFeed]);

  const wechatUnreadTotal = useMemo(
    () => wechatAllItems.reduce((acc, it) => (snap.readSet.has(it.id) ? acc : acc + 1), 0),
    [wechatAllItems, snap.readSet]
  );

  const wechatSourceOptions = useMemo<RssSourceFilterOption[]>(() => {
    return wechatFeeds.map((f) => {
      const feedItems = snap.itemsByFeed[f.url] || [];
      const scoped = feedItems.filter((it) =>
        (!selectedDate || toDateKey(it.publishedAt) === selectedDate) &&
        (!normalizedQuery ||
          `${it.title} ${it.titleZh || ""} ${it.channelName} ${it.summary} ${it.summaryZh || ""}`
            .toLowerCase()
            .includes(normalizedQuery))
      );
      const unreadCount = scoped.reduce((acc, it) => (snap.readSet.has(it.id) ? acc : acc + 1), 0);
      return {
        url: f.url,
        name: f.title?.trim() || snap.feedStates[f.url]?.channelTitle || f.url,
        count: scoped.length,
        unreadCount,
        isWechat: true,
      };
    });
  }, [wechatFeeds, snap.itemsByFeed, snap.feedStates, snap.readSet, selectedDate, normalizedQuery]);

  const filteredWechatItems = useMemo(() => {
    const base =
      selectedFeedUrl && isWechatFeedUrl(selectedFeedUrl)
        ? snap.itemsByFeed[selectedFeedUrl] || []
        : wechatAllItems;
    return base.filter((it) => matchesItemFilters(it, normalizedQuery, true));
  }, [wechatAllItems, snap.itemsByFeed, selectedFeedUrl, normalizedQuery, matchesItemFilters]);

  const activeWechatUrls = useMemo(() => {
    if (selectedFeedUrl && isWechatFeedUrl(selectedFeedUrl)) return [selectedFeedUrl];
    return wechatFeeds.map((f) => f.url);
  }, [selectedFeedUrl, wechatFeeds]);

  const focusedGroup = useMemo(() => {
    if (
      activePage === "home" ||
      activePage === "wechat" ||
      activePage === "starred" ||
      activePage === "clips"
    ) {
      return null;
    }
    return snap.groups.find((g) => g.id === activePage) || null;
  }, [activePage, snap.groups]);

  const focusedGroupSourceOptions = useMemo<RssSourceFilterOption[]>(() => {
    if (!focusedGroup) return [];
    const seen = new Set<string>();
    const opts: RssSourceFilterOption[] = [];
    for (const f of focusedGroup.feeds) {
      if (f.enabled === false || seen.has(f.url)) continue;
      seen.add(f.url);
      const feedItems = snap.itemsByFeed[f.url] || [];
      const unreadCount = feedItems.reduce(
        (acc, it) => (snap.readSet.has(it.id) ? acc : acc + 1),
        0
      );
      opts.push({
        url: f.url,
        name:
          f.title?.trim() ||
          snap.feedStates[f.url]?.channelTitle ||
          extractDomain(f.url) ||
          f.url,
        count: feedItems.length,
        unreadCount,
        isWechat: isWechatFeedUrl(f.url),
      });
    }
    return opts;
  }, [focusedGroup, snap.itemsByFeed, snap.feedStates, snap.readSet]);

  const filteredFocusedGroupItems = useMemo(() => {
    if (!focusedGroup) return [];
    const base =
      selectedFeedUrl && focusedGroup.feeds.some((f) => f.url === selectedFeedUrl)
        ? snap.itemsByFeed[selectedFeedUrl] || []
        : snap.itemsByGroupAll[focusedGroup.id] || [];
    return base.filter((it) => matchesItemFilters(it, normalizedQuery, true));
  }, [
    focusedGroup,
    selectedFeedUrl,
    snap.itemsByFeed,
    snap.itemsByGroupAll,
    normalizedQuery,
    matchesItemFilters,
  ]);

  const activeGroupRemoteUrls = useMemo(() => {
    if (!focusedGroup) return [];
    if (selectedFeedUrl && focusedGroup.feeds.some((f) => f.url === selectedFeedUrl)) {
      return [selectedFeedUrl];
    }
    return focusedGroup.feeds
      .filter((f) => f.enabled !== false)
      .map((f) => f.url);
  }, [focusedGroup, selectedFeedUrl]);

  const columnGroups = useMemo(() => {
    const left: RssGroupConfig[] = [];
    const center: RssGroupConfig[] = [];
    const right: RssGroupConfig[] = [];

    const hasExplicitLeft = snap.groups.some((g) => g.column === "left");
    let autoLeftAssigned = false;

    for (const g of snap.groups) {
      if (g.column === "left") {
        left.push(g);
      } else if (g.column === "right") {
        right.push(g);
      } else if (g.column === "center") {
        center.push(g);
      } else if (!hasExplicitLeft && !autoLeftAssigned && snap.groups.length >= 2 && g.style === "list") {
        left.push(g);
        autoLeftAssigned = true;
      } else {
        center.push(g);
      }
    }

    return { left, center, right };
  }, [snap.groups]);

  const unreadClipCount = useMemo(
    () => clipItems.reduce((acc, it) => (clipReadSet.has(it.id) ? acc : acc + 1), 0),
    [clipItems, clipReadSet]
  );

  const allFeedItemsById = useMemo(() => {
    const map = new Map<string, RssItem>();
    for (const it of snap.allItems) map.set(it.id, it);
    for (const list of Object.values(snap.itemsByFeed)) {
      for (const it of list) {
        if (!map.has(it.id)) map.set(it.id, it);
      }
    }
    for (const it of clipItems) map.set(it.id, it);
    return map;
  }, [snap.allItems, snap.itemsByFeed, clipItems]);

  const flatVisibleItems = useMemo(() => {
    if (activePage === "clips") {
      return clipItems.filter((it) => matchesItemFilters(it, normalizedQuery));
    }
    if (activePage === "starred") {
      return Array.from(allFeedItemsById.values())
        .filter(
          (it) =>
            !it.isVaultClip &&
            snap.starredSet.has(it.id) &&
            matchesItemFilters(it, normalizedQuery)
        )
        .sort((a, b) => b.publishedAt - a.publishedAt);
    }
    if (activePage === "wechat") {
      return filteredWechatItems;
    }
    if (activePage !== "home") {
      return filteredFocusedGroupItems;
    }
    const ordered: RssItem[] = [];
    const seen = new Set<string>();
    for (const grp of [...columnGroups.center, ...columnGroups.left, ...columnGroups.right]) {
      for (const it of filteredByGroupHome[grp.id] || []) {
        if (!seen.has(it.id)) {
          seen.add(it.id);
          ordered.push(it);
        }
      }
    }
    return ordered;
  }, [
    activePage,
    clipItems,
    allFeedItemsById,
    snap.starredSet,
    filteredWechatItems,
    filteredFocusedGroupItems,
    filteredByGroupHome,
    columnGroups,
    normalizedQuery,
    matchesItemFilters,
  ]);

  const selectedItem = useMemo(() => {
    if (!selectedItemId) return null;
    return allFeedItemsById.get(selectedItemId) || null;
  }, [selectedItemId, allFeedItemsById]);

  const setClipReadLocal = (itemId: string, read: boolean) => {
    setClipReadSet((prev) => {
      const next = new Set(prev);
      if (read) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  };

  const openArticle = (item: RssItem) => {
    setSelectedItemId(item.id);
    setActiveItemId(item.id);
    if (item.isVaultClip && item.vaultFilePath) {
      if (!clipReadSet.has(item.id)) {
        setClipReadLocal(item.id, true);
        void plugin.rssService.setVaultClipReadStatus(item.vaultFilePath, true);
      }
      return;
    }
    if (!snap.readSet.has(item.id)) {
      plugin.rssService.markRead(item.id, true);
    }
  };

  const toggleRead = (item: RssItem) => {
    if (item.isVaultClip && item.vaultFilePath) {
      const nextRead = !clipReadSet.has(item.id);
      setClipReadLocal(item.id, nextRead);
      void plugin.rssService.setVaultClipReadStatus(item.vaultFilePath, nextRead);
      return;
    }
    plugin.rssService.markRead(item.id, !snap.readSet.has(item.id));
  };

  const toggleStar = (item: RssItem) => {
    const starred = plugin.rssService.toggleStar(item.id);
    new Notice(starred ? "已收藏文章" : "已取消收藏");
  };

  const handleChangeGroupStyle = async (groupId: string, style: RssGroupStyle) => {
    const updated = snap.groups.map((g) => (g.id === groupId ? { ...g, style } : g));
    await plugin.rssService.saveGroups(updated, false);
  };

  const handleSelectTheme = async (nextTheme: RssThemeId) => {
    setTheme(nextTheme);
    setThemeMenuOpen(false);
    plugin.settings.rss.theme = nextTheme;
    await plugin.saveSettings();
  };

  const selectedIndex = useMemo(() => {
    if (!selectedItem) return -1;
    return flatVisibleItems.findIndex((it) => it.id === selectedItem.id);
  }, [selectedItem, flatVisibleItems]);

  const navigateItem = (delta: number) => {
    if (flatVisibleItems.length === 0) return;
    const refId = selectedItemId || activeItemId;
    const curIdx = refId ? flatVisibleItems.findIndex((it) => it.id === refId) : -1;
    const nextIdx =
      curIdx === -1
        ? delta > 0
          ? 0
          : flatVisibleItems.length - 1
        : Math.min(flatVisibleItems.length - 1, Math.max(0, curIdx + delta));
    const nextItem = flatVisibleItems[nextIdx];
    if (!nextItem) return;
    setActiveItemId(nextItem.id);
    if (selectedItemId) {
      openArticle(nextItem);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const rootEl = containerRef.current;
    if (!rootEl) return;
    if (rootEl.ownerDocument.querySelector(".modal-container")) return;
    const leafEl = rootEl.closest(".workspace-leaf");
    if (leafEl && !leafEl.classList.contains("mod-active")) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      if (e.key === "Escape" && searchOpen && !searchQuery) {
        setSearchOpen(false);
      }
      return;
    }

    if (e.key === "Escape") {
      if (themeMenuOpen) {
        setThemeMenuOpen(false);
        return;
      }
      if (selectedItemId) {
        e.preventDefault();
        setSelectedItemId(null);
        return;
      }
    }
    if (e.key === "j") {
      e.preventDefault();
      navigateItem(1);
    } else if (e.key === "k") {
      e.preventDefault();
      navigateItem(-1);
    } else if ((e.key === "o" || e.key === "Enter") && activeItemId && !selectedItemId) {
      const hit = flatVisibleItems.find((it) => it.id === activeItemId);
      if (hit) {
        e.preventDefault();
        openArticle(hit);
      }
    } else if (e.key === "m") {
      const targetItem =
        selectedItem || flatVisibleItems.find((it) => it.id === activeItemId);
      if (targetItem) {
        e.preventDefault();
        toggleRead(targetItem);
      }
    } else if (e.key === "s") {
      const targetItem =
        selectedItem || flatVisibleItems.find((it) => it.id === activeItemId);
      if (targetItem) {
        e.preventDefault();
        toggleStar(targetItem);
      }
    } else if (e.key === "r" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      void plugin.rssService.refreshOutdated(true).catch(() => {
        if (mountedRef.current) new Notice("刷新订阅失败，请重试");
      });
    }
  };

  const keyHandlerRef = useRef(onKeyDown);
  // 先提交最新选择和过滤条件，再由稳定监听器读取，避免重新注册和旧闭包。
  useEffect(() => { keyHandlerRef.current = onKeyDown; });
  useEffect(() => {
    const viewWindow = containerRef.current?.ownerDocument.defaultView ?? window;
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event);
    viewWindow.addEventListener("keydown", listener);
    return () => viewWindow.removeEventListener("keydown", listener);
  }, []);

  const selectedFeedName = useMemo(() => {
    if (!selectedFeedUrl) return "";
    for (const g of snap.groups) {
      const hit = g.feeds.find((f) => f.url === selectedFeedUrl);
      if (hit) return hit.title || snap.feedStates[hit.url]?.channelTitle || hit.url;
    }
    return selectedFeedUrl;
  }, [selectedFeedUrl, snap.groups, snap.feedStates]);

  const activeThemeEntry = GLANCE_THEMES.find((t) => t.id === theme) || GLANCE_THEMES[0];
  const isStreamPage = activePage !== "home";
  const hasStreamSidebar =
    (activePage === "wechat" && wechatSourceOptions.length > 1) ||
    (focusedGroup !== null && focusedGroupSourceOptions.length > 1);

  const refreshAllWechat = async () => {
    await plugin.rssService.refreshFeeds(wechatFeeds, true);
  };

  const resolveProxiedImage = (imgUrl: string, refUrl?: string) =>
    plugin.rssService.fetchProxiedImageUrl(imgUrl, refUrl);

  return (
    <div
      ref={containerRef}
      className={`vp-gl-root ${isStreamPage ? "is-stream-page" : ""}`}
      data-gl-theme={theme}
    >
      <div className="vp-gl-bounds">
        <div className="vp-gl-header-container">
          <header className="vp-gl-header vp-gl-widget-frame">
            <div className="vp-gl-logo" aria-hidden="true" title="VaultPilot Glance Reader">
              <svg viewBox="0 0 108 108" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect fill="var(--gl-text-subdue)" width="50" height="108" rx="7" />
                <path
                  fill="var(--gl-primary)"
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M64.875 0C61.078 0 58 3.07804 58 6.875V43.125C58 46.922 61.078 50 64.875 50H101.125C104.922 50 108 46.922 108 43.125V6.875C108 3.07804 104.922 0 101.125 0H64.875ZM75.7545 11L71.3078 15.6814H85.2233C85.9209 15.6814 86.5835 15.6633 87.2113 15.627C87.839 15.5544 88.3273 15.4093 88.6761 15.1915L70 34.5706L73.4004 38L91.8149 18.7843C91.6056 19.1835 91.4487 19.7097 91.3441 20.3629C91.2743 20.9798 91.2394 21.5968 91.2394 22.2137V37.1835L96 32.2843V11H75.7545Z"
                />
                <rect fill="var(--gl-text-base)" x="58" y="58" width="50" height="50" rx="7" />
              </svg>
            </div>

            <nav className="vp-gl-nav" aria-label="RSS 页面导航">
              <button
                type="button"
                className={`vp-gl-nav-item ${activePage === "home" ? "is-active" : ""}`}
                onClick={() => switchPage("home")}
              >
                首页
              </button>
              {wechatFeeds.length > 0 && (
                <button
                  type="button"
                  className={`vp-gl-nav-item ${activePage === "wechat" ? "is-active" : ""}`}
                  onClick={() => switchPage("wechat")}
                >
                  <span>公众号</span>
                  {wechatUnreadTotal > 0 && (
                    <span className="vp-gl-nav-badge">{wechatUnreadTotal}</span>
                  )}
                </button>
              )}
              {snap.groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`vp-gl-nav-item ${activePage === g.id ? "is-active" : ""}`}
                  onClick={() => switchPage(g.id)}
                >
                  {g.name}
                </button>
              ))}
              <button
                type="button"
                className={`vp-gl-nav-item ${activePage === "starred" ? "is-active" : ""}`}
                onClick={() => switchPage("starred")}
              >
                收藏夹
              </button>
              <button
                type="button"
                className={`vp-gl-nav-item ${activePage === "clips" ? "is-active" : ""}`}
                onClick={() => switchPage("clips")}
              >
                <span>待读剪藏</span>
                {unreadClipCount > 0 && (
                  <span className="vp-gl-nav-badge">{unreadClipCount}</span>
                )}
              </button>
            </nav>

            <div className="vp-gl-header-right">
              {searchOpen || searchQuery ? (
                <div className="vp-gl-search-wrap">
                  <Icon name="search" size={12} />
                  <input
                    ref={searchInputRef}
                    type="text"
                    className="vp-gl-search-input"
                    placeholder="过滤标题/源…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onBlur={() => {
                      if (!searchQuery) setSearchOpen(false);
                    }}
                  />
                  <button
                    type="button"
                    className="vp-gl-icon-btn"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchOpen(false);
                    }}
                  >
                    <Icon name="x" size={11} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="vp-gl-icon-btn"
                  title="搜索过滤"
                  onClick={() => setSearchOpen(true)}
                >
                  <Icon name="search" size={13} />
                </button>
              )}

              <button
                type="button"
                className={`vp-gl-pill-btn ${unreadOnly ? "is-active" : ""}`}
                onClick={() => setUnreadOnly((v) => !v)}
                title="仅显示未读"
              >
                未读
              </button>

              <button
                type="button"
                className={`vp-gl-icon-btn ${snap.isRefreshing ? "is-spinning" : ""}`}
                title="刷新订阅源（Shift+点击强制全量刷新）"
                onClick={(e) =>
                  void plugin.rssService.refreshOutdated(e.shiftKey || !snap.isRefreshing)
                }
              >
                <Icon name="refresh-cw" size={13} />
              </button>

              <div className="vp-gl-theme-picker-wrap">
                <button
                  type="button"
                  className="vp-gl-theme-trigger"
                  title={`配色：${activeThemeEntry.label}`}
                  onClick={() => setThemeMenuOpen((v) => !v)}
                >
                  <span
                    className="vp-gl-theme-dot-main"
                    style={{ background: activeThemeEntry.accent }}
                  />
                </button>
                {themeMenuOpen && (
                  <div className="vp-gl-theme-popover">
                    <div className="vp-gl-theme-popover-title">GLANCE THEMES</div>
                    {GLANCE_THEMES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`vp-gl-theme-opt ${theme === t.id ? "is-active" : ""}`}
                        onClick={() => void handleSelectTheme(t.id)}
                      >
                        <span
                          className="vp-gl-theme-swatch"
                          style={{ background: t.bg, borderColor: t.accent }}
                        >
                          <span
                            className="vp-gl-theme-swatch-dot"
                            style={{ background: t.accent }}
                          />
                        </span>
                        <span>{t.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="vp-gl-icon-btn"
                title="打开 Vault 订阅源配置笔记"
                onClick={() => void plugin.rssService.createOrOpenConfigFile(false)}
              >
                <Icon name="file-code" size={13} />
              </button>

              <button
                type="button"
                className="vp-gl-icon-btn"
                title="管理订阅源与分栏"
                onClick={() => new RssManageModal(plugin).open()}
              >
                <Icon name="sliders-horizontal" size={13} />
              </button>
            </div>
          </header>
        </div>

        {snap.configError && (
          <div className="vp-gl-alert-bar">
            <Icon name="alert-triangle" size={13} />
            <span>{snap.configError}</span>
          </div>
        )}

        {(selectedDate || selectedFeedUrl) && (
          <div className="vp-gl-active-filters">
            {selectedDate && (
              <button
                type="button"
                className="vp-gl-filter-tag"
                onClick={() => setSelectedDate(null)}
              >
                <span>日期：{selectedDate}</span>
                <Icon name="x" size={11} />
              </button>
            )}
            {selectedFeedUrl && (
              <>
                <button
                  type="button"
                  className="vp-gl-filter-tag"
                  onClick={() => setSelectedFeedUrl(null)}
                >
                  <span>来源：{selectedFeedName}</span>
                  <Icon name="x" size={11} />
                </button>
                {activePage === "home" && (
                  <button
                    type="button"
                    className="vp-gl-filter-tag vp-gl-filter-focus"
                    onClick={handleFocusSelectedFeed}
                  >
                    <span>聚焦查看全部 &amp; 滚动加载</span>
                    <Icon name="arrow-right" size={11} />
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {activePage === "home" ? (
          <main className="vp-gl-columns">
            <aside className="vp-gl-col-small">
              <RssCalendarWidget
                items={snap.allItems}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
              />

              {columnGroups.left.map((group) => (
                <RssFeedGroupCard
                  key={group.id}
                  group={group}
                  items={filteredByGroupHome[group.id] || []}
                  readSet={snap.readSet}
                  starredSet={snap.starredSet}
                  feedStates={snap.feedStates}
                  isRefreshing={group.feeds.some((f) => snap.refreshingUrls.has(f.url))}
                  activeItemId={activeItemId}
                  preferZhTitle={preferZhTitle}
                  onSelectItem={openArticle}
                  onToggleRead={toggleRead}
                  onToggleStar={toggleStar}
                  onRefreshGroup={(gid) => void plugin.rssService.refreshGroup(gid, true)}
                  onMarkGroupRead={(items) =>
                    plugin.rssService.markAllRead(items.map((it) => it.id))
                  }
                  onChangeStyle={(gid, st) => void handleChangeGroupStyle(gid, st)}
                  onResolveImage={resolveProxiedImage}
                />
              ))}

              <RssFollowingWidget
                groups={snap.groups}
                allItems={snap.allItems}
                selectedFeedUrl={selectedFeedUrl}
                onSelectFeed={setSelectedFeedUrl}
              />
            </aside>

            <section className="vp-gl-col-full">
              {columnGroups.center.length === 0 ? (
                <div className="vp-gl-widget-frame vp-gl-empty">
                  中栏暂无分组，可在「管理订阅源」中将分组设为 center。
                </div>
              ) : (
                columnGroups.center.map((group) => (
                  <RssFeedGroupCard
                    key={group.id}
                    group={group}
                    items={filteredByGroupHome[group.id] || []}
                    readSet={snap.readSet}
                    starredSet={snap.starredSet}
                    feedStates={snap.feedStates}
                    isRefreshing={group.feeds.some((f) => snap.refreshingUrls.has(f.url))}
                    activeItemId={activeItemId}
                    wideMode
                    preferZhTitle={preferZhTitle}
                    onSelectItem={openArticle}
                    onToggleRead={toggleRead}
                    onToggleStar={toggleStar}
                    onRefreshGroup={(gid) => void plugin.rssService.refreshGroup(gid, true)}
                    onMarkGroupRead={(items) =>
                      plugin.rssService.markAllRead(items.map((it) => it.id))
                    }
                    onChangeStyle={(gid, st) => void handleChangeGroupStyle(gid, st)}
                    onResolveImage={resolveProxiedImage}
                  />
                ))
              )}
            </section>

            <aside className="vp-gl-col-small">
              <RssActivityWidget
                items={snap.allItems}
                readSet={snap.readSet}
                starredSet={snap.starredSet}
                lastUpdatedAt={snap.lastUpdatedAt}
              />

              <RssSourcesWidget
                groups={snap.groups}
                allItems={snap.allItems}
                itemsByFeed={snap.itemsByFeed}
                feedStates={snap.feedStates}
                refreshingUrls={snap.refreshingUrls}
                selectedFeedUrl={selectedFeedUrl}
                onSelectFeed={setSelectedFeedUrl}
                onRefreshFeed={(feedUrl) => {
                  for (const g of snap.groups) {
                    const hit = g.feeds.find((f) => f.url === feedUrl);
                    if (hit) {
                      void plugin.rssService.refreshSingleFeed(hit, true);
                      return;
                    }
                  }
                }}
              />

              {columnGroups.right.map((group) => (
                <RssFeedGroupCard
                  key={group.id}
                  group={group}
                  items={filteredByGroupHome[group.id] || []}
                  readSet={snap.readSet}
                  starredSet={snap.starredSet}
                  feedStates={snap.feedStates}
                  isRefreshing={group.feeds.some((f) => snap.refreshingUrls.has(f.url))}
                  activeItemId={activeItemId}
                  preferZhTitle={preferZhTitle}
                  onSelectItem={openArticle}
                  onToggleRead={toggleRead}
                  onToggleStar={toggleStar}
                  onRefreshGroup={(gid) => void plugin.rssService.refreshGroup(gid, true)}
                  onMarkGroupRead={(items) =>
                    plugin.rssService.markAllRead(items.map((it) => it.id))
                  }
                  onChangeStyle={(gid, st) => void handleChangeGroupStyle(gid, st)}
                  onResolveImage={resolveProxiedImage}
                />
              ))}
            </aside>
          </main>
        ) : (
          <main className={`vp-gl-single-col ${hasStreamSidebar ? "has-account-sidebar" : ""}`}>
            {activePage === "wechat" ? (
              <RssFeedGroupCard
                group={{
                  id: "__wechat",
                  name: `WECHAT · 微信公众号 (${wechatFeeds.length} 账号)`,
                  style: wechatStyle,
                  collapseAfter: -1,
                  limit: 400,
                  cacheMinutes: 90,
                  feeds: wechatFeeds,
                }}
                items={filteredWechatItems}
                readSet={snap.readSet}
                starredSet={snap.starredSet}
                feedStates={snap.feedStates}
                isRefreshing={wechatFeeds.some((f) => snap.refreshingUrls.has(f.url))}
                activeItemId={activeItemId}
                wideMode
                preferZhTitle={preferZhTitle}
                virtualized
                sourceFilterOptions={wechatSourceOptions}
                selectedSourceUrl={
                  selectedFeedUrl && isWechatFeedUrl(selectedFeedUrl) ? selectedFeedUrl : null
                }
                onSelectSourceUrl={(url) => setSelectedFeedUrl(url)}
                hasMore={plugin.rssService.hasMoreForFeeds(activeWechatUrls)}
                isLoadingMore={activeWechatUrls.some((u) => snap.loadingMoreUrls.has(u))}
                onLoadMore={() => void plugin.rssService.loadMoreForFeeds(activeWechatUrls)}
                onSelectItem={openArticle}
                onToggleRead={toggleRead}
                onToggleStar={toggleStar}
                onRefreshGroup={() => void refreshAllWechat()}
                onMarkGroupRead={(items) =>
                  plugin.rssService.markAllRead(items.map((it) => it.id))
                }
                onChangeStyle={(_gid, st) => setWechatStyle(st)}
                onResolveImage={resolveProxiedImage}
              />
            ) : activePage === "starred" ? (
              <RssFeedGroupCard
                group={{
                  id: "__starred",
                  name: "STARRED · 收藏文章",
                  style: "detailed-list",
                  collapseAfter: -1,
                  limit: 200,
                  cacheMinutes: 120,
                  feeds: [],
                }}
                items={flatVisibleItems}
                readSet={snap.readSet}
                starredSet={snap.starredSet}
                feedStates={snap.feedStates}
                isRefreshing={snap.isRefreshing}
                activeItemId={activeItemId}
                wideMode
                hideStyleSwitch
                preferZhTitle={preferZhTitle}
                virtualized
                onSelectItem={openArticle}
                onToggleRead={toggleRead}
                onToggleStar={toggleStar}
                onRefreshGroup={() => void plugin.rssService.refreshOutdated(true)}
                onMarkGroupRead={(items) =>
                  plugin.rssService.markAllRead(items.map((it) => it.id))
                }
                onChangeStyle={() => {}}
                onResolveImage={resolveProxiedImage}
              />
            ) : activePage === "clips" ? (
              <RssFeedGroupCard
                group={{
                  id: "__clips",
                  name: `VAULT CLIPS · 待读剪藏 (${unreadClipCount} 未读)`,
                  style: "detailed-list",
                  collapseAfter: -1,
                  limit: 200,
                  cacheMinutes: 120,
                  feeds: [],
                }}
                items={flatVisibleItems}
                readSet={clipReadSet}
                starredSet={snap.starredSet}
                feedStates={snap.feedStates}
                isRefreshing={false}
                activeItemId={activeItemId}
                wideMode
                hideStyleSwitch
                preferZhTitle={preferZhTitle}
                virtualized
                hasMore={clipHasMore}
                isLoadingMore={clipLoadingMore}
                totalHint={clipTotalCount}
                onLoadMore={() => void handleLoadMoreClips()}
                onSelectItem={openArticle}
                onToggleRead={toggleRead}
                onToggleStar={toggleStar}
                onRefreshGroup={() => void refreshClips()}
                onMarkGroupRead={(items) => {
                  for (const it of items) {
                    if (it.vaultFilePath && !clipReadSet.has(it.id)) {
                      setClipReadLocal(it.id, true);
                      void plugin.rssService.setVaultClipReadStatus(it.vaultFilePath, true);
                    }
                  }
                }}
                onChangeStyle={() => {}}
              />
            ) : focusedGroup ? (
              <RssFeedGroupCard
                group={{ ...focusedGroup, collapseAfter: -1 }}
                items={filteredFocusedGroupItems}
                readSet={snap.readSet}
                starredSet={snap.starredSet}
                feedStates={snap.feedStates}
                isRefreshing={focusedGroup.feeds.some((f) => snap.refreshingUrls.has(f.url))}
                activeItemId={activeItemId}
                wideMode
                preferZhTitle={preferZhTitle}
                virtualized
                sourceFilterOptions={focusedGroupSourceOptions}
                selectedSourceUrl={
                  selectedFeedUrl &&
                  focusedGroup.feeds.some((f) => f.url === selectedFeedUrl)
                    ? selectedFeedUrl
                    : null
                }
                onSelectSourceUrl={(url) => setSelectedFeedUrl(url)}
                hasMore={plugin.rssService.hasMoreForFeeds(activeGroupRemoteUrls)}
                isLoadingMore={activeGroupRemoteUrls.some((u) => snap.loadingMoreUrls.has(u))}
                onLoadMore={() => void plugin.rssService.loadMoreForFeeds(activeGroupRemoteUrls)}
                onSelectItem={openArticle}
                onToggleRead={toggleRead}
                onToggleStar={toggleStar}
                onRefreshGroup={(gid) => void plugin.rssService.refreshGroup(gid, true)}
                onMarkGroupRead={(items) =>
                  plugin.rssService.markAllRead(items.map((it) => it.id))
                }
                onChangeStyle={(gid, st) => void handleChangeGroupStyle(gid, st)}
                onResolveImage={resolveProxiedImage}
              />
            ) : null}
          </main>
        )}

        <footer className="vp-gl-kbd-hint">
          <code>j/k</code> 移动 · <code>o/Enter</code> 阅读 · <code>m</code> 已读 ·{" "}
          <code>s</code> 收藏 · <code>r</code> 刷新 · <code>Esc</code> 关闭
        </footer>
      </div>

      <RssArticleDrawer
        plugin={plugin}
        item={selectedItem}
        isRead={selectedItem ? combinedReadSet.has(selectedItem.id) : false}
        isStarred={selectedItem ? snap.starredSet.has(selectedItem.id) : false}
        preferZhTitle={preferZhTitle}
        onClose={() => setSelectedItemId(null)}
        onToggleRead={toggleRead}
        onToggleStar={toggleStar}
        onClipUpdated={() => void refreshClips()}
        onPrev={selectedIndex > 0 ? () => navigateItem(-1) : undefined}
        onNext={
          selectedIndex >= 0 && selectedIndex < flatVisibleItems.length - 1
            ? () => navigateItem(1)
            : undefined
        }
      />
    </div>
  );
};

export class RssReaderView extends ItemView {
  private root: Root | null = null;
  private refreshSignal = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_RSS;
  }

  getDisplayText(): string {
    return "RSS 阅读器";
  }

  getIcon(): string {
    return "newspaper";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("vp-gl-leaf-content");
    this.root = createRoot(this.contentEl);
    this.render();
  }

  render(): void {
    this.refreshSignal++;
    this.root?.render(<RssReaderApp plugin={this.plugin} refreshSignal={this.refreshSignal} />);
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
