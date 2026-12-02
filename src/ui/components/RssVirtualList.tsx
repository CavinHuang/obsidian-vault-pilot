import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface RssVirtualListProps<T extends { id: string }> {
  items: T[];
  estimatedRowHeight: number;
  gap?: number;
  overscan?: number;
  className?: string;
  viewportClassName?: string;
  activeItemId?: string | null;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalHint?: number;
  scrollResetKey?: string;
  onLoadMore?: () => void;
  renderItem: (item: T, index: number) => React.ReactNode;
}

interface VirtualRowProps {
  itemKey: string;
  onMeasure: (key: string, height: number) => void;
  children: React.ReactNode;
}

const VirtualRow: React.FC<VirtualRowProps> = ({ itemKey, onMeasure, children }) => {
  const rowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;

    const measure = () => {
      const h = el.offsetHeight;
      if (h > 0) onMeasure(itemKey, h);
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [itemKey, onMeasure]);

  return (
    <div ref={rowRef} className="vp-gl-virtual-row">
      {children}
    </div>
  );
};

function findStartIndex(offsets: number[], targetTop: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] <= targetTop) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function RssVirtualList<T extends { id: string }>({
  items,
  estimatedRowHeight,
  gap = 6,
  overscan = 6,
  className = "vp-gl-list",
  viewportClassName = "vp-gl-virtual-viewport",
  activeItemId,
  hasMore = false,
  isLoadingMore = false,
  totalHint,
  scrollResetKey,
  onLoadMore,
  renderItem,
}: RssVirtualListProps<T>): React.ReactElement {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const heightMapRef = useRef<Map<string, number>>(new Map());
  const rafMeasureRef = useRef<number | null>(null);
  const lastLoadMoreAtRef = useRef<number>(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const prevActiveIdRef = useRef<string | null | undefined>(activeItemId);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [measureTick, setMeasureTick] = useState(0);

  const handleMeasure = useCallback((key: string, nextHeight: number) => {
    const prev = heightMapRef.current.get(key);
    if (prev !== undefined && Math.abs(prev - nextHeight) < 1) return;
    heightMapRef.current.set(key, nextHeight);
    if (rafMeasureRef.current === null) {
      rafMeasureRef.current = window.requestAnimationFrame(() => {
        rafMeasureRef.current = null;
        setMeasureTick((v) => v + 1);
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      if (rafMeasureRef.current !== null) {
        window.cancelAnimationFrame(rafMeasureRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const syncHeight = () => {
      if (vp.clientHeight > 0) setViewportHeight(vp.clientHeight);
    };
    syncHeight();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => syncHeight());
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const actualScrollTop = vp.scrollTop;
    setScrollTop((current) => Math.abs(actualScrollTop - current) > 4 ? actualScrollTop : current);
  }, [items.length]);

  useEffect(() => {
    if (scrollResetKey === undefined) return;
    const vp = viewportRef.current;
    if (vp) vp.scrollTop = 0;
    setScrollTop(0);
  }, [scrollResetKey]);

  const layout = useMemo(() => {
    // 高度缓存在 ref 内原地更新，测量版本显式驱动布局重算。
    void measureTick;
    const count = items.length;
    const offsets = new Array<number>(count);
    const heights = new Array<number>(count);
    let y = 0;
    for (let i = 0; i < count; i++) {
      offsets[i] = y;
      const h = heightMapRef.current.get(items[i].id) ?? estimatedRowHeight;
      heights[i] = h;
      y += h + (i < count - 1 ? gap : 0);
    }
    return { offsets, heights, totalHeight: y };
  }, [items, estimatedRowHeight, gap, measureTick]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const triggerLoadMore = useCallback(() => {
    if (!hasMore || isLoadingMore || !onLoadMore) return;
    const now = Date.now();
    if (now - lastLoadMoreAtRef.current < 350) return;
    lastLoadMoreAtRef.current = now;
    onLoadMore();
  }, [hasMore, isLoadingMore, onLoadMore]);

  useEffect(() => {
    const vp = viewportRef.current;
    const sentinel = sentinelRef.current;
    if (!vp || !sentinel || !hasMore || typeof IntersectionObserver === "undefined") return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          triggerLoadMore();
        }
      },
      { root: vp, rootMargin: "240px 0px" }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [hasMore, triggerLoadMore, items.length]);

  useEffect(() => {
    if (!activeItemId || activeItemId === prevActiveIdRef.current) {
      prevActiveIdRef.current = activeItemId;
      return;
    }
    prevActiveIdRef.current = activeItemId;
    const vp = viewportRef.current;
    if (!vp) return;
    const currentItems = itemsRef.current;
    const currentLayout = layoutRef.current;
    const idx = currentItems.findIndex((it) => it.id === activeItemId);
    if (idx === -1) return;
    const itemTop = currentLayout.offsets[idx];
    const itemBottom = itemTop + currentLayout.heights[idx];
    const viewTop = vp.scrollTop;
    const viewBottom = viewTop + vp.clientHeight;
    if (itemTop < viewTop) {
      vp.scrollTo({ top: Math.max(0, itemTop - 8), behavior: "smooth" });
    } else if (itemBottom > viewBottom) {
      vp.scrollTo({
        top: Math.max(0, itemBottom - vp.clientHeight + 16),
        behavior: "smooth",
      });
    }
  }, [activeItemId]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    setScrollTop(el.scrollTop);
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 260) {
      triggerLoadMore();
    }
  };

  if (items.length === 0) {
    return (
      <div ref={viewportRef} className={viewportClassName}>
        <div role="list" className={className} />
      </div>
    );
  }

  const rawStart = findStartIndex(layout.offsets, Math.max(0, scrollTop));
  const rawEnd = findStartIndex(layout.offsets, scrollTop + Math.max(200, viewportHeight));
  const startIndex = Math.max(0, rawStart - overscan);
  const endIndex = Math.min(items.length - 1, rawEnd + overscan);

  const topSpacerHeight =
    startIndex > 0 ? Math.max(0, layout.offsets[startIndex] - gap) : 0;
  const endBottom = layout.offsets[endIndex] + layout.heights[endIndex];
  const bottomSpacerHeight =
    endIndex < items.length - 1
      ? Math.max(0, layout.totalHeight - endBottom - gap)
      : 0;

  const visibleSlice = items.slice(startIndex, endIndex + 1);

  return (
    <div ref={viewportRef} className={viewportClassName} onScroll={handleScroll}>
      <div role="list" className={className}>
        {startIndex > 0 && (
          <div
            className="vp-gl-virtual-spacer"
            aria-hidden="true"
            style={{ height: `${topSpacerHeight}px` }}
          />
        )}

        {visibleSlice.map((item, offset) => (
          <VirtualRow key={item.id} itemKey={item.id} onMeasure={handleMeasure}>
            {renderItem(item, startIndex + offset)}
          </VirtualRow>
        ))}

        {endIndex < items.length - 1 && (
          <div
            className="vp-gl-virtual-spacer"
            aria-hidden="true"
            style={{ height: `${bottomSpacerHeight}px` }}
          />
        )}
      </div>

      <div ref={sentinelRef} className="vp-gl-loadmore-bar">
        {isLoadingMore ? (
          <span className="vp-gl-loadmore-status">
            <Icon name="loader-2" size={12} className="vp-gl-spin-inline" />
            <span>正在加载更早内容…</span>
          </span>
        ) : hasMore && onLoadMore ? (
          <button type="button" className="vp-gl-loadmore-btn" onClick={triggerLoadMore}>
            <span>继续加载更早内容</span>
            <Icon name="chevron-down" size={12} />
          </button>
        ) : (
          <span className="vp-gl-loadmore-end">
            已加载全部 · 共 {totalHint && totalHint > items.length ? totalHint : items.length} 篇
          </span>
        )}
      </div>
    </div>
  );
}
