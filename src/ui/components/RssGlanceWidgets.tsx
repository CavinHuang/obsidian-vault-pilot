import React, { useMemo, useState } from "react";
import { extractDomain, formatRelativeTime, RssItem } from "../../core/RssParser";
import { RssFeedFetchState } from "../../core/RssService";
import { RssGroupConfig } from "../../settings/types";
import { Icon } from "./Icon";

function toDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getIsoWeek(date: Date): number {
  const tmp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  return Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

interface RssCalendarWidgetProps {
  items: RssItem[];
  selectedDate: string | null;
  onSelectDate: (dateKey: string | null) => void;
}

export const RssCalendarWidget: React.FC<RssCalendarWidgetProps> = ({
  items,
  selectedDate,
  onSelectDate,
}) => {
  const now = useMemo(() => new Date(), []);
  const [cursorYear, setCursorYear] = useState(now.getFullYear());
  const [cursorMonth, setCursorMonth] = useState(now.getMonth());

  const todayKey = toDateKey(now.getTime());
  const currentWeek = getIsoWeek(now);

  const countByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      const k = toDateKey(it.publishedAt);
      map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [items]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(cursorYear, cursorMonth, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(cursorYear, cursorMonth + 1, 0).getDate();
    const prevMonthDays = new Date(cursorYear, cursorMonth, 0).getDate();

    const cells: {
      dateKey: string;
      day: number;
      inCurrentMonth: boolean;
    }[] = [];

    for (let i = startOffset - 1; i >= 0; i--) {
      const day = prevMonthDays - i;
      const d = new Date(cursorYear, cursorMonth - 1, day);
      cells.push({ dateKey: toDateKey(d.getTime()), day, inCurrentMonth: false });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(cursorYear, cursorMonth, day);
      cells.push({ dateKey: toDateKey(d.getTime()), day, inCurrentMonth: true });
    }
    const trailing = (7 - (cells.length % 7)) % 7;
    for (let day = 1; day <= trailing; day++) {
      const d = new Date(cursorYear, cursorMonth + 1, day);
      cells.push({ dateKey: toDateKey(d.getTime()), day, inCurrentMonth: false });
    }
    return cells;
  }, [cursorYear, cursorMonth]);

  const shiftMonth = (delta: number) => {
    const d = new Date(cursorYear, cursorMonth + delta, 1);
    setCursorYear(d.getFullYear());
    setCursorMonth(d.getMonth());
  };

  return (
    <section className="vp-gl-widget">
      <header className="vp-gl-widget-header">
        <h2 className="vp-gl-widget-title">CALENDAR</h2>
        <div className="vp-gl-widget-ops">
          {selectedDate && (
            <button
              type="button"
              className="vp-gl-micro-link"
              onClick={() => onSelectDate(null)}
              title="清除日期筛选"
            >
              RESET
            </button>
          )}
          <button
            type="button"
            className="vp-gl-icon-btn"
            onClick={() => shiftMonth(-1)}
            title="上个月"
          >
            <Icon name="chevron-left" size={12} />
          </button>
          <button
            type="button"
            className="vp-gl-icon-btn"
            onClick={() => shiftMonth(1)}
            title="下个月"
          >
            <Icon name="chevron-right" size={12} />
          </button>
        </div>
      </header>

      <div className="vp-gl-widget-frame">
        <div className="vp-gl-cal-head">
          <span className="vp-gl-cal-month">{MONTH_NAMES[cursorMonth]}</span>
          <span className="vp-gl-cal-week">
            Week {currentWeek} · {cursorYear}
          </span>
        </div>

        <div className="vp-gl-cal-weekdays">
          <span>Mo</span>
          <span>Tu</span>
          <span>We</span>
          <span>Th</span>
          <span>Fr</span>
          <span>Sa</span>
          <span>Su</span>
        </div>

        <div className="vp-gl-cal-dates">
          {calendarCells.map((cell) => {
            const count = countByDate.get(cell.dateKey) || 0;
            const isToday = cell.dateKey === todayKey;
            const isSelected = cell.dateKey === selectedDate;
            return (
              <button
                key={cell.dateKey}
                type="button"
                className={[
                  "vp-gl-cal-date",
                  !cell.inCurrentMonth ? "vp-gl-cal-spillover" : "",
                  isToday ? "vp-gl-cal-today" : "",
                  isSelected ? "is-selected" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={count > 0 ? `${cell.dateKey} · ${count} 篇` : cell.dateKey}
                onClick={() =>
                  onSelectDate(selectedDate === cell.dateKey ? null : cell.dateKey)
                }
              >
                <span>{cell.day}</span>
                {count > 0 && !isToday && <span className="vp-gl-cal-dot" />}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};

interface RssActivityWidgetProps {
  items: RssItem[];
  readSet: Set<string>;
  starredSet: Set<string>;
  lastUpdatedAt: number;
}

export const RssActivityWidget: React.FC<RssActivityWidgetProps> = ({
  items,
  readSet,
  starredSet,
  lastUpdatedAt,
}) => {
  const stats = useMemo(() => {
    const now = new Date();
    const days: { key: string; label: string; count: number; isToday: boolean }[] = [];
    const counts = new Map<string, number>();
    for (const it of items) {
      const k = toDateKey(it.publishedAt);
      counts.set(k, (counts.get(k) || 0) + 1);
    }

    let maxCount = 1;
    for (let offset = 9; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const key = toDateKey(d.getTime());
      const count = counts.get(key) || 0;
      if (count > maxCount) maxCount = count;
      days.push({
        key,
        label: offset === 0 ? "今日" : offset === 4 ? "4d前" : offset === 9 ? "9d前" : "",
        count,
        isToday: offset === 0,
      });
    }

    const unreadCount = items.reduce((acc, it) => (readSet.has(it.id) ? acc : acc + 1), 0);
    const todayCount = days[days.length - 1]?.count || 0;
    const starredCount = items.reduce((acc, it) => (starredSet.has(it.id) ? acc + 1 : acc), 0);

    return { days, maxCount, unreadCount, todayCount, starredCount };
  }, [items, readSet, starredSet]);

  return (
    <section className="vp-gl-widget">
      <header className="vp-gl-widget-header">
        <h2 className="vp-gl-widget-title">READING PULSE</h2>
      </header>

      <div className="vp-gl-widget-frame">
        <div className="vp-gl-weather-summary">
          <div className="vp-gl-weather-main">
            {stats.unreadCount > 0 ? `${stats.unreadCount} Unread` : "All Caught Up"}
          </div>
          <div className="vp-gl-weather-sub">
            今日更新 {stats.todayCount} · 收藏 {stats.starredCount}
          </div>
        </div>

        <div className="vp-gl-weather-columns" aria-label="近 10 天更新分布">
          {stats.days.map((d) => {
            const ratio = Math.min(1, d.count / stats.maxCount);
            return (
              <div
                key={d.key}
                className={`vp-gl-weather-col ${d.isToday ? "is-current" : ""}`}
                title={`${d.key} · ${d.count} 篇`}
              >
                <span className="vp-gl-weather-val">{d.count}</span>
                <div
                  className="vp-gl-weather-bar"
                  style={{ "--bar-height": ratio.toFixed(3) } as React.CSSProperties}
                />
                <span className="vp-gl-weather-tick">{d.label}</span>
              </div>
            );
          })}
        </div>

        <div className="vp-gl-weather-foot">
          <Icon name="clock" size={11} />
          <span>
            {lastUpdatedAt > 0
              ? `Synced ${formatRelativeTime(lastUpdatedAt)}`
              : "Awaiting sync"}
          </span>
        </div>
      </div>
    </section>
  );
};

interface RssSourcesWidgetProps {
  groups: RssGroupConfig[];
  allItems: RssItem[];
  itemsByFeed?: Record<string, RssItem[]>;
  feedStates: Record<string, RssFeedFetchState>;
  refreshingUrls: Set<string>;
  selectedFeedUrl: string | null;
  onSelectFeed: (url: string | null) => void;
  onRefreshFeed?: (url: string) => void;
}

function buildSparklinePoints(buckets: number[]): string {
  const max = Math.max(1, ...buckets);
  const w = 62;
  const h = 18;
  const padY = 2;
  return buckets
    .map((val, idx) => {
      const x = buckets.length > 1 ? (idx / (buckets.length - 1)) * w : w / 2;
      const y = h - padY - (val / max) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export const RssSourcesWidget: React.FC<RssSourcesWidgetProps> = ({
  groups,
  allItems,
  itemsByFeed,
  feedStates,
  refreshingUrls,
  selectedFeedUrl,
  onSelectFeed,
  onRefreshFeed,
}) => {
  const [expanded, setExpanded] = useState(false);

  const feedRows = useMemo(() => {
    const now = new Date();
    const dayKeys: string[] = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      dayKeys.push(toDateKey(d.getTime()));
    }
    const dayIndex = new Map(dayKeys.map((k, idx) => [k, idx]));

    const fallbackByFeed = new Map<string, RssItem[]>();
    if (!itemsByFeed) {
      for (const it of allItems) {
        const list = fallbackByFeed.get(it.feedUrl) || [];
        list.push(it);
        fallbackByFeed.set(it.feedUrl, list);
      }
    }

    const seen = new Set<string>();
    const rows: {
      url: string;
      name: string;
      domain: string;
      count: number;
      sparkline: string;
      error?: string;
      lastFetchedAt: number;
      refreshing: boolean;
    }[] = [];

    for (const g of groups) {
      for (const f of g.feeds) {
        if (f.enabled === false || seen.has(f.url)) continue;
        seen.add(f.url);
        const st = feedStates[f.url];
        const feedItems = itemsByFeed ? itemsByFeed[f.url] || [] : fallbackByFeed.get(f.url) || [];
        const buckets = [0, 0, 0, 0, 0, 0, 0];
        for (const it of feedItems) {
          const idx = dayIndex.get(toDateKey(it.publishedAt));
          if (idx !== undefined) buckets[idx]++;
        }
        rows.push({
          url: f.url,
          name: f.title?.trim() || st?.channelTitle || f.url,
          domain: extractDomain(st?.channelUrl || f.url),
          count: feedItems.length,
          sparkline: buildSparklinePoints(buckets),
          error: st?.lastError,
          lastFetchedAt: st?.lastFetchedAt || 0,
          refreshing: refreshingUrls.has(f.url),
        });
      }
    }
    return rows;
  }, [groups, allItems, itemsByFeed, feedStates, refreshingUrls]);

  const collapseAt = 6;
  const canCollapse = feedRows.length > collapseAt;
  const visibleRows = canCollapse && !expanded ? feedRows.slice(0, collapseAt) : feedRows;

  return (
    <section className="vp-gl-widget">
      <header className="vp-gl-widget-header">
        <h2 className="vp-gl-widget-title">CHANNELS</h2>
        {selectedFeedUrl && (
          <div className="vp-gl-widget-ops is-visible">
            <button
              type="button"
              className="vp-gl-micro-link"
              onClick={() => onSelectFeed(null)}
            >
              ALL
            </button>
          </div>
        )}
      </header>

      <div className="vp-gl-widget-frame">
        {visibleRows.length === 0 ? (
          <div className="vp-gl-empty">暂无启用订阅源</div>
        ) : (
          <ul className="vp-gl-markets-list">
            {visibleRows.map((row) => {
              const isSelected = selectedFeedUrl === row.url;
              const hasSoftWarn = Boolean(row.error) && row.count > 0;
              const hasHardError = Boolean(row.error) && row.count === 0;
              const strokeColor = hasHardError
                ? "var(--gl-negative)"
                : hasSoftWarn
                ? "var(--gl-warning, #e09f3e)"
                : row.count > 0
                ? "var(--gl-positive)"
                : "var(--gl-text-subdue)";
              const deltaClass = hasHardError
                ? "is-negative"
                : hasSoftWarn
                ? "is-warning"
                : row.refreshing
                ? "is-syncing"
                : "is-positive";
              const tooltip = hasSoftWarn
                ? `${row.name} — 已有 ${row.count} 篇缓存（最近同步失败: ${row.error}）`
                : hasHardError
                ? `${row.name} — 错误: ${row.error}`
                : row.url;
              return (
                <li
                  key={row.url}
                  className={`vp-gl-market-row ${isSelected ? "is-selected" : ""}`}
                  title={tooltip}
                  onClick={() => onSelectFeed(isSelected ? null : row.url)}
                >
                  <div className="vp-gl-market-meta">
                    <div className="vp-gl-market-name">{row.name}</div>
                    <div className="vp-gl-market-sub">{row.domain}</div>
                  </div>

                  <div className="vp-gl-sparkline-box" aria-hidden="true">
                    <svg className="vp-gl-sparkline" viewBox="0 0 62 18" preserveAspectRatio="none">
                      <polyline
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={row.sparkline}
                      />
                    </svg>
                  </div>

                  <div className="vp-gl-market-values">
                    <div className={`vp-gl-market-delta ${deltaClass}`}>
                      {row.refreshing ? "SYNC" : hasHardError ? "ERR" : `+${row.count}`}
                    </div>
                    <div className="vp-gl-market-time">
                      {row.lastFetchedAt > 0 ? formatRelativeTime(row.lastFetchedAt) : "--"}
                    </div>
                  </div>
                  {onRefreshFeed && (
                    <button
                      type="button"
                      className={`vp-gl-market-retry ${hasHardError || hasSoftWarn ? "is-needed" : ""}`}
                      title={`立即重试：${row.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRefreshFeed(row.url);
                      }}
                    >
                      <Icon name="refresh-cw" size={11} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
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
      </div>
    </section>
  );
};

interface RssFollowingWidgetProps {
  groups: RssGroupConfig[];
  allItems: RssItem[];
  selectedFeedUrl: string | null;
  onSelectFeed: (url: string | null) => void;
}

const AVATAR_TONES = [
  "hsl(172, 42%, 34%)",
  "hsl(214, 46%, 38%)",
  "hsl(268, 38%, 40%)",
  "hsl(28, 50%, 38%)",
  "hsl(148, 40%, 33%)",
  "hsl(345, 42%, 40%)",
];

function avatarToneFor(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

export const RssFollowingWidget: React.FC<RssFollowingWidgetProps> = ({
  groups,
  allItems,
  selectedFeedUrl,
  onSelectFeed,
}) => {
  const [expanded, setExpanded] = useState(false);

  const entries = useMemo(() => {
    const byFeed = new Map<string, { count: number; latest?: RssItem }>();
    for (const it of allItems) {
      const cur = byFeed.get(it.feedUrl) || { count: 0 };
      cur.count++;
      if (!cur.latest || it.publishedAt > cur.latest.publishedAt) {
        cur.latest = it;
      }
      byFeed.set(it.feedUrl, cur);
    }

    const seen = new Set<string>();
    const list: {
      url: string;
      name: string;
      monogram: string;
      tone: string;
      latestTitle: string;
      latestAt: number;
      count: number;
      isFresh: boolean;
    }[] = [];

    const now = Date.now();
    for (const g of groups) {
      for (const f of g.feeds) {
        if (f.enabled === false || seen.has(f.url)) continue;
        seen.add(f.url);
        const info = byFeed.get(f.url);
        const name = f.title?.trim() || info?.latest?.channelName || extractDomain(f.url) || f.url;
        const latestAt = info?.latest?.publishedAt || 0;
        list.push({
          url: f.url,
          name,
          monogram: Array.from(name.trim())[0]?.toUpperCase() || "R",
          tone: avatarToneFor(name),
          latestTitle: info?.latest?.title || extractDomain(f.url),
          latestAt,
          count: info?.count || 0,
          isFresh: latestAt > 0 && now - latestAt < 86_400_000,
        });
      }
    }

    list.sort((a, b) => b.latestAt - a.latestAt);
    return list;
  }, [groups, allItems]);

  const collapseAt = 4;
  const canCollapse = entries.length > collapseAt;
  const visible = canCollapse && !expanded ? entries.slice(0, collapseAt) : entries;

  return (
    <section className="vp-gl-widget">
      <header className="vp-gl-widget-header">
        <h2 className="vp-gl-widget-title">FOLLOWING</h2>
        {selectedFeedUrl && (
          <div className="vp-gl-widget-ops is-visible">
            <button
              type="button"
              className="vp-gl-micro-link"
              onClick={() => onSelectFeed(null)}
            >
              ALL
            </button>
          </div>
        )}
      </header>

      <div className="vp-gl-widget-frame">
        {visible.length === 0 ? (
          <div className="vp-gl-empty">暂无订阅源</div>
        ) : (
          <ul className="vp-gl-following-list">
            {visible.map((entry) => {
              const isSelected = selectedFeedUrl === entry.url;
              return (
                <li
                  key={entry.url}
                  className={`vp-gl-following-row ${isSelected ? "is-selected" : ""}`}
                  onClick={() => onSelectFeed(isSelected ? null : entry.url)}
                >
                  <div className="vp-gl-following-avatar-wrap">
                    <div
                      className="vp-gl-following-avatar"
                      style={{ backgroundColor: entry.tone }}
                    >
                      {entry.monogram}
                    </div>
                    {entry.isFresh && <span className="vp-gl-following-badge">NEW</span>}
                  </div>
                  <div className="vp-gl-following-info">
                    <div className="vp-gl-following-name">{entry.name}</div>
                    <div className="vp-gl-following-sub">{entry.latestTitle}</div>
                    <div className="vp-gl-following-meta">
                      {entry.latestAt > 0 ? formatRelativeTime(entry.latestAt) : "--"} · {entry.count} 篇
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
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
      </div>
    </section>
  );
};
