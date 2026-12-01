import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RssFeedFetchState } from "../../core/RssService";
import { formatRelativeTime, RssItem } from "../../core/RssParser";
import { RssGroupConfig, RssGroupStyle } from "../../settings/types";
import { Icon } from "./Icon";
import { RssVirtualList } from "./RssVirtualList";

export interface RssSourceFilterOption {
  url: string;
  name: string;
  count: number;
  unreadCount: number;
  isWechat?: boolean;
}

interface RssFeedGroupCardProps {
  group: RssGroupConfig;
  items: RssItem[];
  readSet: Set<string>;
  starredSet: Set<string>;
  feedStates: Record<string, RssFeedFetchState>;
  isRefreshing: boolean;
  activeItemId: string | null;
  wideMode?: boolean;
  hideStyleSwitch?: boolean;
  preferZhTitle?: boolean;
  virtualized?: boolean;
  sourceFilterOptions?: RssSourceFilterOption[];
  selectedSourceUrl?: string | null;
  onSelectSourceUrl?: (url: string | null) => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalHint?: number;
  onLoadMore?: () => void;
  onSelectItem: (item: RssItem) => void;
  onToggleRead: (item: RssItem) => void;
  onToggleStar: (item: RssItem) => void;
  onRefreshGroup: (groupId: string) => void;
  onMarkGroupRead: (items: RssItem[]) => void;
  onChangeStyle: (groupId: string, style: RssGroupStyle) => void;
  onResolveImage?: (imageUrl: string, refererPageUrl?: string) => Promise<string | null>;
}

const STYLE_LABELS: { id: RssGroupStyle; icon: string; title: string }[] = [
  { id: "list", icon: "list", title: "紧凑列表" },
  { id: "detailed-list", icon: "layout-list", title: "图文详单" },
  { id: "cards", icon: "gallery-horizontal-end", title: "横滑卡片" },
];

const SIDEBAR_MIN_WIDTH_PX = 920;

const CardCoverThumb: React.FC<{
  src: string;
  referer?: string;
  onResolveImage?: (url: string, referer?: string) => Promise<string | null>;
}> = ({ src, referer, onResolveImage }) => {
  const [broken, setBroken] = useState(false);
  const [resolvedSrc, setResolvedSrc] = useState(src);
  const triedProxyRef = useRef(false);

  useEffect(() => {
    triedProxyRef.current = false;
    setBroken(false);
    setResolvedSrc(src);
  }, [src]);

  if (!src || broken) {
    return (
      <div className="vp-gl-thumb-placeholder">
        <Icon name="image" size={18} />
      </div>
    );
  }
  return (
    <img
      src={resolvedSrc}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className="vp-gl-thumb-img"
      onError={() => {
        if (onResolveImage && !triedProxyRef.current && /^https?:\/\//i.test(src)) {
          triedProxyRef.current = true;
          void onResolveImage(src, referer).then((blob) => {
            if (blob) setResolvedSrc(blob);
            else setBroken(true);
          });
          return;
        }
        setBroken(true);
      }}
    />
  );
};

const DetailedThumb: React.FC<{
  src: string;
  referer?: string;
  onResolveImage?: (url: string, referer?: string) => Promise<string | null>;
}> = ({ src, referer, onResolveImage }) => {
  const [broken, setBroken] = useState(false);
  const [resolvedSrc, setResolvedSrc] = useState(src);
  const triedProxyRef = useRef(false);

  useEffect(() => {
    triedProxyRef.current = false;
    setBroken(false);
    setResolvedSrc(src);
  }, [src]);

  if (!src || broken) return null;
  return (
    <div className="vp-gl-detailed-thumb">
      <img
        src={resolvedSrc}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        className="vp-gl-thumb-img"
        onError={() => {
          if (onResolveImage && !triedProxyRef.current && /^https?:\/\//i.test(src)) {
            triedProxyRef.current = true;
            void onResolveImage(src, referer).then((blob) => {
              if (blob) setResolvedSrc(blob);
              else setBroken(true);
            });
            return;
          }
          setBroken(true);
        }}
      />
    </div>
  );
};

const GlanceItemMeta: React.FC<{
  item: RssItem;
  isStarred: boolean;
  wideMode: boolean;
}> = ({ item, isStarred, wideMode }) => {
  const hasHnStats = item.points !== undefined || item.commentsCount !== undefined;
  return (
    <ul className="vp-gl-list-horizontal-text">
      <li>{formatRelativeTime(item.publishedAt)}</li>
      {hasHnStats ? (
        <>
          {item.points !== undefined && <li>{item.points} points</li>}
          {item.commentsCount !== undefined && <li>{item.commentsCount} comments</li>}
          {item.domain && <li className="vp-gl-meta-domain">{item.domain} ↗</li>}
        </>
      ) : (
        <>
          <li className="vp-gl-meta-channel">{item.channelName}</li>
          {wideMode && item.domain && !item.channelName.toLowerCase().includes(item.domain) && (
            <li className="vp-gl-meta-domain">{item.domain} ↗</li>
          )}
        </>
      )}
      {item.audioUrl && (
        <li className="vp-gl-meta-audio" title="含播客音频">
          <Icon name="headphones" size={10} />
        </li>
      )}
      {item.rewriteReady && (
        <li className="vp-gl-badge-zh" title="支持云端中文精读">
          精读
        </li>
      )}
      {isStarred && (
        <li className="vp-gl-star-inline" title="已收藏">
          <Icon name="star" size={10} />
        </li>
      )}
    </ul>
  );
};

export const RssFeedGroupCard: React.FC<RssFeedGroupCardProps> = ({
  group,
  items,
  readSet,
  starredSet,
  feedStates,
  isRefreshing,
  activeItemId,
  wideMode = false,
  hideStyleSwitch = false,
  preferZhTitle = true,
  virtualized = false,
  sourceFilterOptions,
  selectedSourceUrl = null,
  onSelectSourceUrl,
  hasMore = false,
  isLoadingMore = false,
  totalHint,
  onLoadMore,
  onSelectItem,
  onToggleRead,
  onToggleStar,
  onRefreshGroup,
  onMarkGroupRead,
  onChangeStyle,
  onResolveImage,
}) => {
  const widgetRef = useRef<HTMLElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const [expanded, setExpanded] = useState(false);
  const [isWideForSidebar, setIsWideForSidebar] = useState(true);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [sourceQuery, setSourceQuery] = useState("");

  useEffect(() => {
    const el = widgetRef.current;
    if (!el) return;
    const syncWidth = () => {
      if (el.clientWidth > 0) {
        setIsWideForSidebar(el.clientWidth >= SIDEBAR_MIN_WIDTH_PX);
      }
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => syncWidth());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (dropdownRef.current && target && !dropdownRef.current.contains(target)) {
        setDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDropdownOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dropdownOpen]);

  const unreadCount = items.reduce((acc, it) => (readSet.has(it.id) ? acc : acc + 1), 0);
  const failedFeeds = group.feeds
    .filter((f) => f.enabled !== false && feedStates[f.url]?.lastError)
    .map((f) => `${f.title || f.url}: ${feedStates[f.url]?.lastError}`);

  const collapseLimit =
    virtualized || group.collapseAfter === -1
      ? items.length
      : Math.max(1, group.collapseAfter || 5);
  const canCollapse = !virtualized && group.collapseAfter !== -1 && items.length > collapseLimit;
  const visibleItems = canCollapse && !expanded ? items.slice(0, collapseLimit) : items;

  const isFrameless = group.style === "cards" && visibleItems.length > 0;
  const useVirtual =
    group.style !== "cards" && Boolean(virtualized || (expanded && visibleItems.length > 20));

  const hasSourceFilter = Boolean(
    sourceFilterOptions && sourceFilterOptions.length > 1 && onSelectSourceUrl
  );
  const useLeftSidebar = hasSourceFilter && isWideForSidebar;

  const filteredSourceOptions = useMemo(() => {
    if (!sourceFilterOptions) return [];
    const q = sourceQuery.trim().toLowerCase();
    if (!q) return sourceFilterOptions;
    return sourceFilterOptions.filter((opt) =>
      `${opt.name} ${opt.url}`.toLowerCase().includes(q)
    );
  }, [sourceFilterOptions, sourceQuery]);

  const selectedSourceOption = useMemo(() => {
    if (!sourceFilterOptions || !selectedSourceUrl) return null;
    return sourceFilterOptions.find((o) => o.url === selectedSourceUrl) || null;
  }, [sourceFilterOptions, selectedSourceUrl]);

  const renderCompactItem = useCallback(
    (item: RssItem) => {
      const isRead = readSet.has(item.id);
      const isStarred = starredSet.has(item.id);
      const isActive = activeItemId === item.id;
      const displayTitle = preferZhTitle && item.titleZh ? item.titleZh : item.title;
      return (
        <div
          key={item.id}
          role="listitem"
          className={`vp-gl-item vp-gl-compact-item ${isRead ? "is-read" : ""} ${
            isActive ? "is-active" : ""
          }`}
          onClick={() => onSelectItem(item)}
        >
          <div className="vp-gl-item-head-row">
            <span
              className="vp-gl-item-title"
              title={displayTitle !== item.title ? item.title : undefined}
            >
              {displayTitle}
            </span>
            <div
              className="vp-gl-item-hover-ops"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className={`vp-gl-micro-btn ${isStarred ? "is-starred" : ""}`}
                title={isStarred ? "取消收藏" : "收藏"}
                onClick={() => onToggleStar(item)}
              >
                <Icon name="star" size={11} />
              </button>
              <button
                type="button"
                className="vp-gl-micro-btn"
                title={isRead ? "标为未读" : "标为已读"}
                onClick={() => onToggleRead(item)}
              >
                <Icon name={isRead ? "circle-dot" : "check"} size={11} />
              </button>
            </div>
          </div>
          <GlanceItemMeta item={item} isStarred={isStarred} wideMode={wideMode} />
        </div>
      );
    },
    [readSet, starredSet, activeItemId, preferZhTitle, wideMode, onSelectItem, onToggleStar, onToggleRead]
  );

  const renderDetailedItem = useCallback(
    (item: RssItem) => {
      const isRead = readSet.has(item.id);
      const isStarred = starredSet.has(item.id);
      const isActive = activeItemId === item.id;
      const displayTitle = preferZhTitle && item.titleZh ? item.titleZh : item.title;
      const displaySummary = preferZhTitle && item.summaryZh ? item.summaryZh : item.summary;
      return (
        <div
          key={item.id}
          role="listitem"
          className={`vp-gl-item vp-gl-detailed-item ${isRead ? "is-read" : ""} ${
            isActive ? "is-active" : ""
          }`}
          onClick={() => onSelectItem(item)}
        >
          <DetailedThumb
            src={item.imageUrl}
            referer={item.link || item.channelUrl}
            onResolveImage={onResolveImage}
          />
          <div className="vp-gl-detailed-content">
            <div className="vp-gl-item-head-row">
              <span
                className="vp-gl-item-title"
                title={displayTitle !== item.title ? item.title : undefined}
              >
                {displayTitle}
              </span>
              <div
                className="vp-gl-item-hover-ops"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className={`vp-gl-micro-btn ${isStarred ? "is-starred" : ""}`}
                  title={isStarred ? "取消收藏" : "收藏"}
                  onClick={() => onToggleStar(item)}
                >
                  <Icon name="star" size={11} />
                </button>
                <button
                  type="button"
                  className="vp-gl-micro-btn"
                  title={isRead ? "标为未读" : "标为已读"}
                  onClick={() => onToggleRead(item)}
                >
                  <Icon name={isRead ? "circle-dot" : "check"} size={11} />
                </button>
              </div>
            </div>
            <GlanceItemMeta item={item} isStarred={isStarred} wideMode={wideMode} />
            {displaySummary && (
              <p className="vp-gl-item-summary vp-gl-clamp-2">{displaySummary}</p>
            )}
            {item.categories.length > 0 && (
              <div className="vp-gl-item-tags">
                {item.categories.map((cat) => (
                  <span key={cat} className="vp-gl-tag-pill">
                    {cat}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    },
    [
      readSet,
      starredSet,
      activeItemId,
      preferZhTitle,
      wideMode,
      onSelectItem,
      onToggleStar,
      onToggleRead,
      onResolveImage,
    ]
  );

  const renderSourceOptionRows = (onPicked?: () => void) => {
    if (!sourceFilterOptions || !onSelectSourceUrl) return null;
    const totalCount = sourceFilterOptions.reduce((sum, opt) => sum + opt.count, 0);
    const totalUnread = sourceFilterOptions.reduce((sum, opt) => sum + opt.unreadCount, 0);

    return (
      <>
        <button
          type="button"
          className={`vp-gl-account-vitem ${!selectedSourceUrl ? "is-active" : ""}`}
          onClick={() => {
            onSelectSourceUrl(null);
            onPicked?.();
          }}
        >
          <span className="vp-gl-account-vname">全部来源</span>
          <span className="vp-gl-account-count">
            {totalUnread > 0 ? `${totalUnread}/${totalCount}` : totalCount}
          </span>
        </button>

        {filteredSourceOptions.length === 0 ? (
          <div className="vp-gl-account-empty">无匹配来源</div>
        ) : (
          filteredSourceOptions.map((opt) => {
            const isSelected = selectedSourceUrl === opt.url;
            return (
              <button
                key={opt.url}
                type="button"
                className={`vp-gl-account-vitem ${isSelected ? "is-active" : ""}`}
                title={`${opt.name} · 共 ${opt.count} 篇（未读 ${opt.unreadCount}）`}
                onClick={() => {
                  onSelectSourceUrl(isSelected ? null : opt.url);
                  onPicked?.();
                }}
              >
                {opt.isWechat && <span className="vp-gl-wechat-dot" aria-hidden="true" />}
                <span className="vp-gl-account-vname">{opt.name}</span>
                <span className="vp-gl-account-count">
                  {opt.unreadCount > 0 ? `${opt.unreadCount}/${opt.count}` : opt.count}
                </span>
              </button>
            );
          })
        )}
      </>
    );
  };

  const renderSourceDropdown = () => {
    if (!hasSourceFilter || useLeftSidebar || !sourceFilterOptions || !onSelectSourceUrl) {
      return null;
    }
    const totalCount = sourceFilterOptions.reduce((sum, opt) => sum + opt.count, 0);
    const totalUnread = sourceFilterOptions.reduce((sum, opt) => sum + opt.unreadCount, 0);
    const countLabel = selectedSourceOption
      ? selectedSourceOption.unreadCount > 0
        ? `${selectedSourceOption.unreadCount}/${selectedSourceOption.count}`
        : String(selectedSourceOption.count)
      : totalUnread > 0
      ? `${totalUnread}/${totalCount}`
      : String(totalCount);

    return (
      <div ref={dropdownRef} className="vp-gl-account-dropdown-bar">
        <div className="vp-gl-account-dropdown-row">
          <button
            type="button"
            className="vp-gl-account-dropdown-trigger"
            onClick={() => setDropdownOpen((v) => !v)}
            aria-expanded={dropdownOpen}
          >
            {selectedSourceOption?.isWechat && (
              <span className="vp-gl-wechat-dot" aria-hidden="true" />
            )}
            <span className="vp-gl-account-dropdown-label">
              {selectedSourceOption
                ? selectedSourceOption.name
                : `全部来源 (${sourceFilterOptions.length})`}
            </span>
            <span className="vp-gl-account-count">{countLabel}</span>
            <Icon name={dropdownOpen ? "chevron-up" : "chevron-down"} size={13} />
          </button>

          {selectedSourceOption && (
            <button
              type="button"
              className="vp-gl-icon-btn"
              title="清除来源筛选"
              onClick={() => onSelectSourceUrl(null)}
            >
              <Icon name="x" size={12} />
            </button>
          )}
        </div>

        {dropdownOpen && (
          <div className="vp-gl-account-popover">
            {sourceFilterOptions.length > 6 && (
              <div className="vp-gl-account-search">
                <Icon name="search" size={11} />
                <input
                  type="text"
                  placeholder="搜索公众号 / 来源…"
                  value={sourceQuery}
                  onChange={(e) => setSourceQuery(e.target.value)}
                />
              </div>
            )}
            <div className="vp-gl-account-vlist" role="tablist" aria-label="来源下拉筛选">
              {renderSourceOptionRows(() => setDropdownOpen(false))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderMainBody = () => (
    <>
      {visibleItems.length === 0 ? (
        <div className="vp-gl-empty">
          {isRefreshing ? "正在拉取订阅源…" : "暂无符合条件的条目"}
        </div>
      ) : group.style === "cards" ? (
        <>
          <div className="vp-gl-cards-container">
            <div className="vp-gl-hcards">
              {visibleItems.map((item) => {
                const isRead = readSet.has(item.id);
                const isStarred = starredSet.has(item.id);
                const isActive = activeItemId === item.id;
                const displayTitle = preferZhTitle && item.titleZh ? item.titleZh : item.title;
                return (
                  <article
                    key={item.id}
                    className={`vp-gl-hcard ${isRead ? "is-read" : ""} ${
                      isActive ? "is-active" : ""
                    }`}
                    onClick={() => onSelectItem(item)}
                  >
                    <div className="vp-gl-hcard-cover">
                      <CardCoverThumb
                        src={item.imageUrl}
                        referer={item.link || item.channelUrl}
                        onResolveImage={onResolveImage}
                      />
                    </div>
                    <div className="vp-gl-hcard-body">
                      <div
                        className="vp-gl-item-title vp-gl-clamp-2"
                        title={displayTitle !== item.title ? item.title : undefined}
                      >
                        {displayTitle}
                      </div>
                      <ul className="vp-gl-list-horizontal-text">
                        <li>{formatRelativeTime(item.publishedAt)}</li>
                        <li className="vp-gl-meta-channel">{item.channelName}</li>
                        {item.rewriteReady && <li className="vp-gl-badge-zh">精读</li>}
                        {isStarred && (
                          <li className="vp-gl-star-inline">
                            <Icon name="star" size={10} />
                          </li>
                        )}
                      </ul>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
          {hasMore && onLoadMore && (
            <div className="vp-gl-loadmore-bar">
              <button
                type="button"
                className="vp-gl-loadmore-btn"
                disabled={isLoadingMore}
                onClick={onLoadMore}
              >
                <span>{isLoadingMore ? "正在加载更早内容…" : "继续加载更早内容"}</span>
                {!isLoadingMore && <Icon name="chevron-down" size={12} />}
              </button>
            </div>
          )}
        </>
      ) : useVirtual ? (
        <RssVirtualList
          items={visibleItems}
          estimatedRowHeight={group.style === "detailed-list" ? 128 : 60}
          gap={group.style === "detailed-list" ? 10 : 6}
          className={group.style === "detailed-list" ? "vp-gl-detailed-list" : "vp-gl-list"}
          viewportClassName={
            virtualized ? "vp-gl-virtual-viewport is-full" : "vp-gl-virtual-viewport is-bounded"
          }
          activeItemId={activeItemId}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          totalHint={totalHint}
          scrollResetKey={`${group.id}::${selectedSourceUrl || "all"}`}
          onLoadMore={onLoadMore}
          renderItem={(item) =>
            group.style === "detailed-list" ? renderDetailedItem(item) : renderCompactItem(item)
          }
        />
      ) : group.style === "detailed-list" ? (
        <div role="list" className="vp-gl-detailed-list">
          {visibleItems.map(renderDetailedItem)}
        </div>
      ) : (
        <div role="list" className="vp-gl-list">
          {visibleItems.map(renderCompactItem)}
        </div>
      )}

      {canCollapse && (
        <button
          type="button"
          className="vp-gl-show-more"
          onClick={() => setExpanded((v) => !v)}
        >
          <span>{expanded ? "SHOW LESS" : "SHOW MORE"}</span>
          <Icon name={expanded ? "chevron-up" : "chevron-down"} size={11} />
        </button>
      )}
    </>
  );

  return (
    <section
      ref={widgetRef}
      className={`vp-gl-widget ${useVirtual ? "is-virtualized" : ""}`}
    >
      <header className="vp-gl-widget-header">
        <div className="vp-gl-widget-title-wrap">
          <h2 className="vp-gl-widget-title">{group.name}</h2>
          {failedFeeds.length > 0 && (
            <span
              className="vp-gl-notice-dot"
              title={`部分订阅源拉取失败：\n${failedFeeds.join("\n")}`}
            />
          )}
        </div>

        <div className="vp-gl-widget-ops">
          {!hideStyleSwitch && (
            <div className="vp-gl-style-switch" role="group" aria-label="分组样式">
              {STYLE_LABELS.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={`vp-gl-icon-btn ${group.style === st.id ? "is-active" : ""}`}
                  title={st.title}
                  onClick={() => onChangeStyle(group.id, st.id)}
                >
                  <Icon name={st.icon} size={12} />
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className="vp-gl-icon-btn"
            title="本组全部标为已读"
            disabled={unreadCount === 0}
            onClick={() => onMarkGroupRead(items)}
          >
            <Icon name="check-check" size={12} />
          </button>

          <button
            type="button"
            className={`vp-gl-icon-btn ${isRefreshing ? "is-spinning" : ""}`}
            title="刷新本组"
            onClick={() => onRefreshGroup(group.id)}
          >
            <Icon name="refresh-cw" size={12} />
          </button>
        </div>
      </header>

      {useLeftSidebar && sourceFilterOptions ? (
        <div className={`vp-gl-stream-split ${useVirtual ? "is-virtualized" : ""}`}>
          <aside className="vp-gl-account-sidebar vp-gl-widget-frame">
            <div className="vp-gl-account-sidebar-head">
              <span>订阅来源</span>
              <span className="vp-gl-account-total">{sourceFilterOptions.length}</span>
            </div>
            {sourceFilterOptions.length > 6 && (
              <div className="vp-gl-account-search">
                <Icon name="search" size={11} />
                <input
                  type="text"
                  placeholder="搜索公众号 / 来源…"
                  value={sourceQuery}
                  onChange={(e) => setSourceQuery(e.target.value)}
                />
              </div>
            )}
            <div className="vp-gl-account-vlist" role="tablist" aria-label="来源左侧筛选栏">
              {renderSourceOptionRows()}
            </div>
          </aside>

          <div
            className={`vp-gl-stream-main ${
              isFrameless ? "vp-gl-widget-frame-frameless" : "vp-gl-widget-frame"
            }`}
          >
            {renderMainBody()}
          </div>
        </div>
      ) : (
        <div className={isFrameless ? "vp-gl-widget-frame-frameless" : "vp-gl-widget-frame"}>
          {renderSourceDropdown()}
          {renderMainBody()}
        </div>
      )}
    </section>
  );
};
