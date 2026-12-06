import { uiAction } from "../../utils/uiAction";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type VaultPilotPlugin from "../../main";
import {
  PulseAnalyticsDay,
  PulseMetricKey,
  PulseRangeKey,
  PulseScope,
} from "../../core/TelemetryService";
import { FocusTimerState } from "../../core/FocusTimer";
import { Icon } from "./Icon";
import { PixelTomato } from "./PixelScenery";

interface PulsePanelProps {
  plugin: VaultPilotPlugin;
  refreshSignal: number;
  onOpenFile: (path: string) => void;
  subTab?: PulseSubTab;
  onSubTabChange?: (next: PulseSubTab) => void;
  scope?: PulseScope;
  onScopeChange?: (next: PulseScope) => void;
  hideTopbar?: boolean;
}

export type PulseSubTab = "board" | "analytics" | "review";

export const PULSE_SUB_TABS: { id: PulseSubTab; label: string }[] = [
  { id: "board", label: "看板视图" },
  { id: "review", label: "知识复盘" },
  { id: "analytics", label: "数据分析" },
];

const RANGE_PILLS: { key: PulseRangeKey; label: string }[] = [
  { key: "7d", label: "近 7 天" },
  { key: "30d", label: "近 30 天" },
  { key: "90d", label: "近 90 天" },
  { key: "ytd", label: "今年" },
  { key: "365d", label: "近一年" },
];

const METRIC_TABS: { key: PulseMetricKey; label: string }[] = [
  { key: "score", label: "贡献分" },
  { key: "words", label: "字数" },
  { key: "notes", label: "笔记" },
  { key: "tasks", label: "任务" },
  { key: "focus", label: "专注" },
];

const RHYTHM_COLORS: Record<string, string> = {
  words: "#5264d8",
  notes: "#22a06b",
  tasks: "#d97706",
  focus: "#d95b38",
  active: "#7c5ce6",
  sessions: "#0ea5e9",
};

const PALETTE_PROJECTS = [
  "#5264d8",
  "#389e7a",
  "#d96b43",
  "#8b62e0",
  "#2f89c8",
  "#c95b8b",
  "#b58a2d",
];

const WEEKDAY_SHORT = ["一", "二", "三", "四", "五", "六", "日"];

function metricValue(d: PulseAnalyticsDay, key: PulseMetricKey): number {
  switch (key) {
    case "score":
      return d.score;
    case "words":
      return d.words;
    case "notes":
      return d.notes;
    case "tasks":
      return d.tasks;
    case "focus":
      return d.focusMinutes;
  }
}

function quantileForMetric(val: number, sortedPositive: number[]): 0 | 1 | 2 | 3 | 4 {
  if (val <= 0 || sortedPositive.length === 0) return 0;
  const pick = (p: number) =>
    sortedPositive[Math.min(sortedPositive.length - 1, Math.floor((sortedPositive.length - 1) * p))];
  if (val <= pick(0.25)) return 1;
  if (val <= pick(0.5)) return 2;
  if (val <= pick(0.75)) return 3;
  return 4;
}

function shortMD(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

function buildSmoothSpline(
  pts: { x: number; y: number }[],
  clampMinY?: number,
  clampMaxY?: number
): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  const clampSeg = (val: number, a: number, b: number) => {
    const lo = clampMinY !== undefined ? Math.max(clampMinY, Math.min(a, b)) : Math.min(a, b);
    const hi = clampMaxY !== undefined ? Math.min(clampMaxY, Math.max(a, b)) : Math.max(a, b);
    return Math.max(lo, Math.min(hi, val));
  };
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampSeg(p1.y + (p2.y - p0.y) / 6, p1.y, p2.y);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampSeg(p2.y - (p3.y - p1.y) / 6, p1.y, p2.y);
    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(
      1
    )} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

function buildSegmentedPath(pts: { x: number; y: number; active: boolean }[]): string {
  let d = "";
  let inSeg = false;
  for (const pt of pts) {
    if (!pt.active) {
      inSeg = false;
      continue;
    }
    d += `${inSeg ? " L" : " M"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    inSeg = true;
  }
  return d.trim();
}

function parseHHMMToHour(hhmm: string): number {
  const parts = (hhmm || "").split(":").map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return 9;
  return parts[0] + parts[1] / 60;
}

/* Golden SVG Lunar Phase Glyph (0..4) */
const LunarMoonGlyph: React.FC<{ phase: 0 | 1 | 2 | 3 | 4; selected?: boolean }> = ({
  phase,
  selected,
}) => {
  const gold = "#e5b84b";
  const ring = selected ? "var(--vp-accent)" : "var(--vp-hairline-strong)";
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle
        cx="10"
        cy="10"
        r="7.5"
        fill={phase === 0 ? "transparent" : "rgba(229,184,75,0.12)"}
        stroke={phase === 0 ? ring : gold}
        strokeWidth={selected ? "1.6" : "1.1"}
      />
      {phase === 1 && (
        <path d="M10 2.5 A7.5 7.5 0 0 1 10 17.5 A4.5 7.5 0 0 0 10 2.5 Z" fill={gold} />
      )}
      {phase === 2 && <path d="M10 2.5 A7.5 7.5 0 0 1 10 17.5 Z" fill={gold} />}
      {phase === 3 && (
        <path d="M10 2.5 A7.5 7.5 0 1 1 10 17.5 A3.8 7.5 0 0 1 10 2.5 Z" fill={gold} />
      )}
      {phase === 4 && <circle cx="10" cy="10" r="6.8" fill={gold} />}
    </svg>
  );
};

export const PulsePanel: React.FC<PulsePanelProps> = ({
  plugin,
  refreshSignal,
  onOpenFile,
  subTab: controlledSubTab,
  onSubTabChange,
  scope: controlledScope,
  onScopeChange,
  hideTopbar = false,
}) => {
  const [internalSubTab, setInternalSubTab] = useState<PulseSubTab>("board");
  const [rangeKey, setRangeKey] = useState<PulseRangeKey>("30d");
  const [internalScope, setInternalScope] = useState<PulseScope>("all");
  const subTab = controlledSubTab ?? internalSubTab;
  const setSubTab = onSubTabChange ?? setInternalSubTab;
  const scope = controlledScope ?? internalScope;
  const setScope = onScopeChange ?? setInternalScope;
  const [metric, setMetric] = useState<PulseMetricKey>("score");
  const [localRefresh, setLocalRefresh] = useState(0);

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [hoveredOverviewIdx, setHoveredOverviewIdx] = useState<number | null>(null);
  const [hoveredHeat, setHoveredHeat] = useState<{
    day: PulseAnalyticsDay;
    x: number;
    y: number;
  } | null>(null);
  const [hoveredBarIdx, setHoveredBarIdx] = useState<number | null>(null);
  const [hoveredRhythmDayIdx, setHoveredRhythmDayIdx] = useState<number | null>(null);
  const [hoveredCircadian, setHoveredCircadian] = useState<{
    weekdayLabel: string;
    hour: number;
    val: number;
  } | null>(null);
  const [hoveredStrataWeek, setHoveredStrataWeek] = useState<number | null>(null);

  const [showOverviewTable, setShowOverviewTable] = useState(false);
  const [showDailyBarTable, setShowDailyBarTable] = useState(false);
  const [showTimeTable, setShowTimeTable] = useState(false);

  const [timerState, setTimerState] = useState<FocusTimerState>(() =>
    plugin.focusTimer.getState()
  );

  const heatShellRef = useRef<HTMLDivElement | null>(null);
  const dailyDetailRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setTimerState(plugin.focusTimer.getState());
    return plugin.focusTimer.subscribe((next) => setTimerState(next));
  }, [plugin.focusTimer]);

  const analytics = useMemo(
    () => {
      // 服务数据原地更新，刷新信号负责使缓存失效。
      void refreshSignal;
      void localRefresh;
      return plugin.telemetryService.buildPulseAnalytics(rangeKey, scope);
    },
    [plugin.telemetryService, rangeKey, scope, refreshSignal, localRefresh]
  );

  const selectedDay = useMemo(() => {
    if (!selectedDate) return analytics.overview.today;
    return (
      analytics.allDays.find((d) => d.date === selectedDate) ?? analytics.overview.today
    );
  }, [analytics, selectedDate]);

  const jumpToDay = (dateStr: string) => {
    setSelectedDate(dateStr);
    if (subTab !== "board") {
      setSubTab("board");
    }
    window.setTimeout(() => {
      dailyDetailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  };

  /* ---- Board 1: Overview Spline & Score Stats ---- */
  const overviewStats = useMemo(() => {
    const days = analytics.windowDays;
    const totalScore = Number(days.reduce((a, d) => a + d.score, 0).toFixed(1));
    const activeScoreDays = days.filter((d) => d.score > 0);
    const avgActiveScore =
      activeScoreDays.length > 0
        ? Number((totalScore / activeScoreDays.length).toFixed(1))
        : 0;
    const meanScore =
      days.length > 0 ? Number((totalScore / days.length).toFixed(1)) : 0;

    // Compare previous window score delta
    const all = analytics.allDays;
    const prevSlice = all.slice(
      Math.max(0, all.length - days.length * 2),
      Math.max(0, all.length - days.length)
    );
    const prevScore = prevSlice.reduce((a, d) => a + d.score, 0);
    const scoreDeltaPct =
      prevScore > 0 ? Math.round(((totalScore - prevScore) / prevScore) * 100) : null;

    const maxScore = Math.max(1, ...days.map((d) => d.score));
    const w = 480;
    const h = 152;
    const padX = 12;
    const padTop = 22;
    const padBot = 16;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBot;

    const pts = days.map((d, i) => ({
      x: days.length <= 1 ? padX + innerW / 2 : padX + (i / (days.length - 1)) * innerW,
      y: padTop + innerH - (d.score / maxScore) * innerH,
      day: d,
    }));
    const baselineY = padTop + innerH;
    const linePath = buildSmoothSpline(pts, padTop, baselineY);
    const areaPath =
      pts.length > 0
        ? `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${baselineY.toFixed(
            1
          )} L${pts[0].x.toFixed(1)},${baselineY.toFixed(1)} Z`
        : "";
    const meanY = padTop + innerH - (meanScore / maxScore) * innerH;
    let peakPt = pts[0] ?? null;
    for (const pt of pts) {
      if (!peakPt || pt.day.score > peakPt.day.score) peakPt = pt;
    }

    return {
      totalScore,
      avgActiveScore,
      meanScore,
      scoreDeltaPct,
      maxScore,
      w,
      h,
      padTop,
      baselineY,
      meanY,
      pts,
      linePath,
      areaPath,
      peakPt: peakPt && peakPt.day.score > 0 ? peakPt : null,
    };
  }, [analytics.windowDays, analytics.allDays]);

  const activeOverviewPt =
    hoveredOverviewIdx !== null && overviewStats.pts[hoveredOverviewIdx]
      ? overviewStats.pts[hoveredOverviewIdx]
      : null;

  /* ---- Board 2: 53-Week Heatmap Matrix ---- */
  const heatmapData = useMemo(() => {
    const raw = analytics.allDays;
    if (raw.length === 0) {
      return {
        cells: [] as (PulseAnalyticsDay | null)[],
        weeks: 0,
        monthMarkers: [] as { col: number; label: string }[],
        positiveSorted: [] as number[],
      };
    }
    const leadingPads = raw[0].weekday; // 0=Mon..6=Sun
    const cells: (PulseAnalyticsDay | null)[] = [
      ...Array.from({ length: leadingPads }, () => null),
      ...raw,
    ];
    while (cells.length % 7 !== 0) cells.push(null);

    const weeks = cells.length / 7;
    const monthMarkers: { col: number; label: string }[] = [];
    let lastM = "";
    for (let col = 0; col < weeks; col++) {
      const first = cells.slice(col * 7, col * 7 + 7).find((c) => c !== null);
      if (first) {
        const mKey = first.date.slice(0, 7);
        if (mKey !== lastM) {
          if (monthMarkers.length === 0 || col - monthMarkers[monthMarkers.length - 1].col >= 3) {
            monthMarkers.push({ col, label: `${Number(first.date.slice(5, 7))}月` });
          }
          lastM = mKey;
        }
      }
    }

    const positiveSorted = raw
      .map((d) => metricValue(d, metric))
      .filter((v) => v > 0)
      .sort((a, b) => a - b);

    return { cells, weeks, monthMarkers, positiveSorted };
  }, [analytics.allDays, metric]);

  /* ---- Board 3 & 4: Today Pomodoros + Selected Day Breakdown ---- */
  const todayPomos = analytics.overview.today.pomodoros.filter((p) => p.type !== "break");
  const completedTodayPomos = todayPomos.filter((p) => p.completed).length;
  const todayFocusMin = analytics.overview.today.focusMinutes;

  const selectedDayFiles = useMemo(() => {
    const resolved = plugin.app.metadataCache.resolvedLinks;
    const list = selectedDay.files.slice(0, 10).map((f) => {
      const linksObj = resolved[f.path];
      const linkCount = linksObj ? Object.keys(linksObj).length : 0;
      const parts = f.path.split("/");
      const fileName = (parts[parts.length - 1] || f.path).replace(/\.md$/i, "");
      const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "根目录";
      return { ...f, fileName, folder, linkCount };
    });
    const totalWords = Math.max(
      1,
      list.reduce((acc, f) => acc + Math.max(60, f.words), 0)
    );
    return { list, totalWords };
  }, [selectedDay.files, plugin.app.metadataCache]);

  const selectedDayScoreParts = useMemo(() => {
    const wordScore = selectedDay.words > 0 ? Math.min(25, Math.sqrt(selectedDay.words) * 0.45) : 0;
    const noteScore = Math.min(30, selectedDay.notes * 3.5);
    const taskScore = selectedDay.tasks * 4;
    const focusScore = selectedDay.focusMinutes * 0.35;
    const sum = Math.max(0.1, wordScore + noteScore + taskScore + focusScore);
    return {
      wordPct: Math.round((wordScore / sum) * 100),
      notePct: Math.round((noteScore / sum) * 100),
      taskPct: Math.round((taskScore / sum) * 100),
      focusPct: Math.round((focusScore / sum) * 100),
      hasAny: selectedDay.score > 0,
    };
  }, [selectedDay]);

  /* ---- Analytics 1: Month Pace Cumulative Curves ---- */
  const monthPaceChart = useMemo(() => {
    const today = new Date();
    const y = today.getFullYear();
    const m = today.getMonth();
    const daysInMonth = analytics.monthPace.daysInMonth;
    const dom = analytics.monthPace.dayOfMonth;
    const curPrefix = `${y}-${String(m + 1).padStart(2, "0")}-`;
    const prevDate = new Date(y, m - 1, 1);
    const prevPrefix = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(
      2,
      "0"
    )}-`;

    const curByDay = new Array<number>(daysInMonth).fill(0);
    const prevByDay = new Array<number>(daysInMonth).fill(0);
    for (const d of analytics.allDays) {
      if (d.date.startsWith(curPrefix)) {
        const idx = Number(d.date.slice(8, 10)) - 1;
        if (idx >= 0 && idx < daysInMonth) curByDay[idx] += d.words;
      } else if (d.date.startsWith(prevPrefix)) {
        const idx = Number(d.date.slice(8, 10)) - 1;
        if (idx >= 0 && idx < daysInMonth) prevByDay[idx] += d.words;
      }
    }

    const curCum: number[] = [];
    const prevCum: number[] = [];
    const projCum: number[] = [];
    let cSum = 0;
    let pSum = 0;
    for (let i = 0; i < daysInMonth; i++) {
      pSum += prevByDay[i];
      prevCum.push(pSum);
      if (i < dom) {
        cSum += curByDay[i];
        curCum.push(cSum);
        projCum.push(cSum);
      } else {
        projCum.push(cSum + analytics.monthPace.recent7dAvgWords * (i - dom + 1));
      }
    }

    const maxY = Math.max(100, ...prevCum, ...projCum);
    const w = 520;
    const h = 156;
    const padX = 14;
    const padTop = 14;
    const padBot = 20;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBot;

    const toX = (idx: number) =>
      padX + (idx / Math.max(1, daysInMonth - 1)) * innerW;
    const toY = (val: number) => padTop + innerH - (val / maxY) * innerH;

    const curPath = buildSmoothSpline(
      curCum.map((v, i) => ({ x: toX(i), y: toY(v) })),
      padTop,
      padTop + innerH
    );
    const prevPath = buildSmoothSpline(
      prevCum.map((v, i) => ({ x: toX(i), y: toY(v) })),
      padTop,
      padTop + innerH
    );
    const projPts = projCum
      .slice(Math.max(0, dom - 1))
      .map((v, offset) => ({ x: toX(Math.max(0, dom - 1) + offset), y: toY(v) }));
    const projPath = buildSmoothSpline(projPts, padTop, padTop + innerH);
    const todayX = toX(Math.max(0, dom - 1));

    return { w, h, padTop, baselineY: padTop + innerH, curPath, prevPath, projPath, todayX };
  }, [analytics.allDays, analytics.monthPace]);

  /* ---- Analytics 5: Interactive vs Focus Gap-Aware Dual Lines ---- */
  const timeChart = useMemo(() => {
    const days = analytics.windowDays;
    const maxVal = Math.max(
      10,
      ...days.map((d) => Math.max(d.activeMinutes, d.focusMinutes))
    );
    const w = 520;
    const h = 146;
    const padX = 12;
    const padTop = 14;
    const padBot = 18;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBot;

    const activePts = days.map((d, i) => ({
      x: days.length <= 1 ? padX + innerW / 2 : padX + (i / (days.length - 1)) * innerW,
      y: padTop + innerH - (d.activeMinutes / maxVal) * innerH,
      active: d.activeMinutes > 0,
      day: d,
    }));
    const focusPts = days.map((d, i) => ({
      x: days.length <= 1 ? padX + innerW / 2 : padX + (i / (days.length - 1)) * innerW,
      y: padTop + innerH - (d.focusMinutes / maxVal) * innerH,
      active: d.focusMinutes > 0,
      day: d,
    }));

    return {
      w,
      h,
      padTop,
      baselineY: padTop + innerH,
      maxVal,
      activePath: buildSegmentedPath(activePts),
      focusPath: buildSegmentedPath(focusPts),
      activePts,
      focusPts,
    };
  }, [analytics.windowDays]);

  /* ---- Review 2: Knowledge Strata 12-Week Stacked Organic Stream ---- */
  const strataGeometry = useMemo(() => {
    const { projects, weeks, maxWeekTotal } = analytics.knowledgeStrata;
    const w = 560;
    const h = 188;
    const padX = 16;
    const padTop = 16;
    const padBot = 24;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBot;
    const baseY = padTop + innerH;
    const denom = Math.max(1, maxWeekTotal);

    const xs = weeks.map((_, i) =>
      weeks.length <= 1 ? padX + innerW / 2 : padX + (i / (weeks.length - 1)) * innerW
    );

    // Cumulative stack heights per week
    const cumBottom = new Array<number>(weeks.length).fill(0);
    const layers = projects.map((proj, pIdx) => {
      const topPts: { x: number; y: number }[] = [];
      const botPts: { x: number; y: number }[] = [];

      for (let wi = 0; wi < weeks.length; wi++) {
        const val = weeks[wi].byProject[proj] ?? 0;
        const b = cumBottom[wi];
        const t = b + val;
        cumBottom[wi] = t;
        botPts.push({ x: xs[wi], y: baseY - (b / denom) * innerH });
        topPts.push({ x: xs[wi], y: baseY - (t / denom) * innerH });
      }

      const topCurve = buildSmoothSpline(topPts, padTop, baseY);
      const revBot = [...botPts].reverse();
      const botCurve = buildSmoothSpline(revBot, padTop, baseY).replace(/^M/, "L");
      const areaD = `${topCurve} ${botCurve} Z`;

      return {
        project: proj,
        color: PALETTE_PROJECTS[pIdx % PALETTE_PROJECTS.length],
        areaD,
      };
    });

    return { w, h, xs, baseY, padTop, layers };
  }, [analytics.knowledgeStrata]);

  const strataTotalNoteDays = useMemo(
    () => analytics.knowledgeStrata.weeks.reduce((acc, wk) => acc + wk.totalNoteDays, 0),
    [analytics.knowledgeStrata.weeks]
  );

  const handleHeatEnter = (
    day: PulseAnalyticsDay,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    const shell = heatShellRef.current;
    if (!shell) return;
    const sRect = shell.getBoundingClientRect();
    const cRect = e.currentTarget.getBoundingClientRect();
    const rawX = cRect.left - sRect.left + cRect.width / 2;
    const clampedX = Math.max(115, Math.min(sRect.width - 115, rawX));
    const y = cRect.top - sRect.top;
    setHoveredHeat({ day, x: clampedX, y });
  };

  const activePct = Math.min(
    100,
    Math.round(
      (analytics.overview.activeDays / Math.max(1, analytics.overview.totalWindowDays)) * 100
    )
  );
  const ringCircum = 2 * Math.PI * 18;
  const ringDash = (activePct / 100) * ringCircum;

  const focusVsActiveMax = Math.max(
    1,
    analytics.overview.totalActiveMinutes,
    analytics.overview.totalFocusMinutes
  );

  return (
    <div className="vp-stack-lg vp-pulse-root">
      {/* Top Sub-Navigation & Scope Controls (hidden when hosted in Workbench single-row dock) */}
      {!hideTopbar && (
        <div className="vp-pulse-topbar">
          <div className="vp-segmented" role="tablist" aria-label="脉搏子视图">
            {PULSE_SUB_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`vp-segmented-btn ${subTab === t.id ? "is-active" : ""}`}
                onClick={() => setSubTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="vp-inline-flex">
            <div className="vp-segmented" role="tablist" aria-label="统计口径">
              <button
                type="button"
                className={`vp-segmented-btn ${scope === "reliable" ? "is-active" : ""}`}
                onClick={() => setScope("reliable")}
                title="仅统计插件实时监测到的可靠交互与写入记录"
              >
                范围: 可靠记录
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${scope === "all" ? "is-active" : ""}`}
                onClick={() => setScope("all")}
                title="包含基于文件历史修改时间补全的全量历史活动"
              >
                全部历史
              </button>
            </div>

            <button
              type="button"
              className="vp-btn vp-btn-xs"
              onClick={uiAction(() =>
                plugin.openAICopilot({
                  prompt:
                    "请基于我近期与今日的写作字数、专注番茄和完成任务，生成一份结构化的复盘洞察与明日改进建议。",
                  autoSend: true,
                  attachMit: true,
                }), "操作失败，请重试并确认更改已保存")
              }
            >
              <Icon name="sparkles" size={12} />
              <span>AI 复盘</span>
            </button>

            <button
              type="button"
              className="vp-btn vp-btn-xs"
              onClick={() => setLocalRefresh((n) => n + 1)}
              title="刷新脉搏统计"
            >
              <Icon name="refresh-cw" size={12} />
              <span>刷新</span>
            </button>
          </div>
        </div>
      )}

      {/* Right-aligned Time Range Pills */}
      <div className="vp-pulse-rangebar">
        {RANGE_PILLS.map((r) => (
          <button
            key={r.key}
            type="button"
            className={`vp-pulse-range-pill ${rangeKey === r.key ? "is-active" : ""}`}
            onClick={() => {
              setRangeKey(r.key);
              setHoveredOverviewIdx(null);
              setHoveredBarIdx(null);
            }}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* ====================================================================
          SUB-TAB 1: 看板视图 (Board)
         ==================================================================== */}
      {subTab === "board" && (
        <>
          {/* 1. 知识脉冲概览 (Double-Shell 55/45) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="activity" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h2 className="vp-shell-title">知识脉冲概览</h2>
                <span className="vp-shell-desc">
                  自动汇总写作增量、触达笔记、完成任务与番茄专注，呈现真实复利轨迹
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-badge vp-badge-accent vp-num">
                  连续 {analytics.overview.currentStreak} 天
                </span>
              </div>
            </div>

            <div className="vp-inner-card">
              <div className="vp-pulse-overview-split">
                {/* Left 55%: Hero Score + Spline Chart + Collapsible Table */}
                <div className="vp-pulse-overview-left">
                  <div className="vp-pulse-hero-metric-row">
                    <div className="vp-pulse-hero-metric vp-num">
                      {overviewStats.totalScore.toLocaleString()}
                      <span className="vp-unit"> 分</span>
                    </div>
                    {overviewStats.scoreDeltaPct !== null && (
                      <span
                        className={`vp-pulse-delta-pill vp-num ${
                          overviewStats.scoreDeltaPct >= 0 ? "is-up" : "is-down"
                        }`}
                      >
                        {overviewStats.scoreDeltaPct >= 0 ? "+" : ""}
                        {overviewStats.scoreDeltaPct}% 较上周期
                      </span>
                    )}
                  </div>
                  <div className="vp-meta vp-num">
                    有记录日均 {overviewStats.avgActiveScore} 分 · 日均写入{" "}
                    {analytics.overview.avgWordsPerActiveDay.toLocaleString()} 字
                  </div>

                  <div className="vp-spline-wrap">
                    <svg
                      viewBox={`0 0 ${overviewStats.w} ${overviewStats.h}`}
                      className="vp-spline-svg"
                      onMouseLeave={() => setHoveredOverviewIdx(null)}
                    >
                      <defs>
                        <linearGradient id="vpPulseOverviewGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--vp-accent)" stopOpacity="0.28" />
                          <stop offset="85%" stopColor="var(--vp-accent)" stopOpacity="0.03" />
                          <stop offset="100%" stopColor="var(--vp-accent)" stopOpacity="0" />
                        </linearGradient>
                      </defs>

                      {/* Daily average dashed reference line */}
                      <line
                        x1={12}
                        x2={overviewStats.w - 12}
                        y1={overviewStats.meanY}
                        y2={overviewStats.meanY}
                        stroke="var(--vp-hairline-strong)"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={overviewStats.w - 14}
                        y={Math.max(12, overviewStats.meanY - 4)}
                        textAnchor="end"
                        className="vp-svg-axis-lbl vp-num"
                      >
                        日均 {overviewStats.meanScore}
                      </text>

                      {overviewStats.areaPath && (
                        <path d={overviewStats.areaPath} fill="url(#vpPulseOverviewGrad)" />
                      )}
                      {overviewStats.linePath && (
                        <path
                          d={overviewStats.linePath}
                          fill="none"
                          stroke="var(--vp-accent)"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                        />
                      )}

                      {/* Peak callout badge */}
                      {overviewStats.peakPt && (
                        <g>
                          <circle
                            cx={overviewStats.peakPt.x}
                            cy={overviewStats.peakPt.y}
                            r="3.2"
                            fill="var(--vp-accent)"
                          />
                          <text
                            x={Math.min(
                              overviewStats.w - 46,
                              Math.max(46, overviewStats.peakPt.x)
                            )}
                            y={Math.max(11, overviewStats.peakPt.y - 7)}
                            textAnchor="middle"
                            className="vp-svg-peak-lbl vp-num"
                          >
                            峰值 {overviewStats.peakPt.day.score}
                          </text>
                        </g>
                      )}

                      {/* Active hover guide */}
                      {activeOverviewPt && (
                        <g>
                          <line
                            x1={activeOverviewPt.x}
                            x2={activeOverviewPt.x}
                            y1={overviewStats.padTop}
                            y2={overviewStats.baselineY}
                            className="vp-spline-crosshair"
                          />
                          <circle
                            cx={activeOverviewPt.x}
                            cy={activeOverviewPt.y}
                            r="6"
                            className="vp-spline-dot-halo"
                          />
                          <circle
                            cx={activeOverviewPt.x}
                            cy={activeOverviewPt.y}
                            r="3.4"
                            className="vp-spline-dot"
                          />
                        </g>
                      )}

                      {/* Hover slices */}
                      {overviewStats.pts.map((pt, idx) => {
                        const step =
                          overviewStats.pts.length > 1
                            ? (overviewStats.w - 24) / (overviewStats.pts.length - 1)
                            : overviewStats.w - 24;
                        return (
                          <rect
                            key={pt.day.date}
                            x={Math.max(0, pt.x - step / 2)}
                            y={0}
                            width={step}
                            height={overviewStats.h}
                            fill="transparent"
                            style={{ cursor: "pointer" }}
                            onMouseEnter={() => setHoveredOverviewIdx(idx)}
                            onClick={() => jumpToDay(pt.day.date)}
                          />
                        );
                      })}
                    </svg>
                  </div>

                  <div className="vp-hover-readout vp-meta vp-num">
                    {activeOverviewPt ? (
                      <>
                        <strong>{activeOverviewPt.day.date}</strong> · 贡献{" "}
                        {activeOverviewPt.day.score} 分 · 写作 +{activeOverviewPt.day.words} 字 ·
                        笔记 {activeOverviewPt.day.notes} 篇 · 专注{" "}
                        {activeOverviewPt.day.focusMinutes}m
                      </>
                    ) : (
                      "悬停曲线节点查看当日详情，点击跳转单日复盘"
                    )}
                  </div>

                  <div className="vp-pulse-trend-foot vp-num">
                    <span>{analytics.windowDays[0]?.date ?? "--"}</span>
                    <button
                      type="button"
                      className="vp-collapse-table-btn"
                      onClick={() => setShowOverviewTable((v) => !v)}
                    >
                      <Icon name={showOverviewTable ? "chevron-down" : "chevron-right"} size={12} />
                      <span>以表格查看</span>
                    </button>
                    <span>今天</span>
                  </div>
                </div>

                {/* Right 45%: 2x2 Soft Bento Mini-Tiles */}
                <div className="vp-pulse-bento2x2">
                  {/* Tile 1: Active Days Ring */}
                  <div className="vp-pulse-mini-tile">
                    <div className="vp-pulse-mini-head">
                      <span className="vp-meta">活跃天数</span>
                      <svg width="42" height="42" viewBox="0 0 44 44" aria-hidden="true">
                        <circle
                          cx="22"
                          cy="22"
                          r="18"
                          fill="none"
                          stroke="var(--vp-hairline)"
                          strokeWidth="4"
                        />
                        <circle
                          cx="22"
                          cy="22"
                          r="18"
                          fill="none"
                          stroke="var(--vp-accent)"
                          strokeWidth="4"
                          strokeDasharray={`${ringDash} ${ringCircum}`}
                          strokeLinecap="round"
                          transform="rotate(-90 22 22)"
                        />
                        <text
                          x="22"
                          y="25"
                          textAnchor="middle"
                          className="vp-svg-ring-pct vp-num"
                        >
                          {activePct}%
                        </text>
                      </svg>
                    </div>
                    <div className="vp-tile-val vp-num">
                      {analytics.overview.activeDays}
                      <span className="vp-unit"> / {analytics.overview.totalWindowDays} 天</span>
                    </div>
                  </div>

                  {/* Tile 2: Current / Longest Streak */}
                  <div className="vp-pulse-mini-tile">
                    <span className="vp-meta">连续记录</span>
                    <div className="vp-tile-val vp-num">
                      {analytics.overview.currentStreak}
                      <span className="vp-unit"> 天</span>
                    </div>
                    <div className="vp-meta vp-num">
                      历史最长 {analytics.overview.longestStreak} 天
                    </div>
                  </div>

                  {/* Tile 3: Interaction vs Focus Bar */}
                  <div className="vp-pulse-mini-tile">
                    <span className="vp-meta">交互 vs 专注</span>
                    <div className="vp-pulse-dual-stat vp-num">
                      <span>交互 {analytics.overview.totalActiveMinutes}m</span>
                      <span>专注 {analytics.overview.totalFocusMinutes}m</span>
                    </div>
                    <div className="vp-pulse-dual-bars">
                      <div className="vp-underline-bar">
                        <div
                          className="vp-underline-bar-fill"
                          style={{
                            width: `${Math.max(
                              6,
                              Math.round(
                                (analytics.overview.totalActiveMinutes / focusVsActiveMax) * 100
                              )
                            )}%`,
                          }}
                        />
                      </div>
                      <div className="vp-underline-bar">
                        <div
                          className="vp-underline-bar-fill is-focus"
                          style={{
                            width: `${Math.max(
                              6,
                              Math.round(
                                (analytics.overview.totalFocusMinutes / focusVsActiveMax) * 100
                              )
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Tile 4: Peak Day (Click to jump to Daily Detail) */}
                  <button
                    type="button"
                    className="vp-pulse-mini-tile is-clickable"
                    disabled={!analytics.overview.peakDay}
                    onClick={() => {
                      if (analytics.overview.peakDay) jumpToDay(analytics.overview.peakDay.date);
                    }}
                  >
                    <div className="vp-pulse-mini-head">
                      <span className="vp-meta">最高的一天</span>
                      <Icon name="arrow-up-right" size={13} className="vp-muted-icon" />
                    </div>
                    <div className="vp-tile-val vp-num">
                      {analytics.overview.peakDay ? analytics.overview.peakDay.score : "--"}
                      <span className="vp-unit"> 分</span>
                    </div>
                    <div className="vp-meta vp-num">
                      {analytics.overview.peakDay
                        ? `${analytics.overview.peakDay.date} · 点击下钻`
                        : "区间内暂无记录"}
                    </div>
                  </button>
                </div>
              </div>

              {/* Collapsible Overview Data Table */}
              {showOverviewTable && (
                <div className="vp-pulse-table-wrap">
                  <table className="vp-pulse-data-table">
                    <thead>
                      <tr>
                        <th>日期</th>
                        <th>贡献分</th>
                        <th>新增字数</th>
                        <th>触达笔记</th>
                        <th>任务</th>
                        <th>专注(分)</th>
                        <th>交互(分)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...analytics.windowDays].reverse().slice(0, 30).map((d) => (
                        <tr key={d.date} onClick={() => jumpToDay(d.date)}>
                          <td className="vp-num">{d.date}</td>
                          <td className="vp-num">{d.score}</td>
                          <td className="vp-num">+{d.words}</td>
                          <td className="vp-num">{d.notes}</td>
                          <td className="vp-num">{d.tasks}</td>
                          <td className="vp-num">{d.focusMinutes}</td>
                          <td className="vp-num">{Math.round(d.activeMinutes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* 2. 年度知识活跃脉冲 (53-Week Quantile Heatmap with Out-of-Window Dimming) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="calendar" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">年度知识活跃脉冲</h3>
                <span className="vp-shell-desc">
                  按个人分位数自动分阶（53 周），当前区间外日期柔和淡化；点击任意格联动下方单日明细
                </span>
              </div>
              <div className="vp-shell-right">
                <div className="vp-segmented" role="tablist" aria-label="热力图指标">
                  {METRIC_TABS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      className={`vp-segmented-btn ${metric === t.key ? "is-active" : ""}`}
                      onClick={() => setMetric(t.key)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="vp-inner-card">
              <div
                className="vp-pulse-heatmap-outer"
                ref={heatShellRef}
                onMouseLeave={() => setHoveredHeat(null)}
              >
                {hoveredHeat && (
                  <div
                    className="vp-pulse-tooltip"
                    style={{
                      left: `${hoveredHeat.x}px`,
                      top: `${Math.max(0, hoveredHeat.y - 8)}px`,
                    }}
                  >
                    <div className="vp-pulse-tooltip-head">
                      <span className="vp-num">{hoveredHeat.day.date}</span>
                      <span className="vp-pulse-tooltip-score vp-num">
                        {hoveredHeat.day.score} 分
                      </span>
                    </div>
                    <div className="vp-pulse-tooltip-metrics vp-num">
                      <span>字数 +{hoveredHeat.day.words}</span>
                      <span>笔记 {hoveredHeat.day.notes}</span>
                      <span>任务 {hoveredHeat.day.tasks}</span>
                      <span>专注 {hoveredHeat.day.focusMinutes}m</span>
                    </div>
                  </div>
                )}

                <div className="vp-pulse-heatmap-wrap">
                  <div className="vp-heatmap-matrix">
                    <div className="vp-heatmap-weekdays" aria-hidden="true">
                      <span>一</span>
                      <span />
                      <span>三</span>
                      <span />
                      <span>五</span>
                      <span />
                      <span>日</span>
                    </div>

                    <div className="vp-heatmap-scroller">
                      <div
                        className="vp-heatmap-months"
                        style={{
                          gridTemplateColumns: `repeat(${heatmapData.weeks}, minmax(10px, 1fr))`,
                        }}
                      >
                        {heatmapData.monthMarkers.map((mk) => (
                          <span
                            key={`${mk.col}-${mk.label}`}
                            className="vp-heatmap-month-lbl"
                            style={{ gridColumnStart: mk.col + 1 }}
                          >
                            {mk.label}
                          </span>
                        ))}
                      </div>

                      <div
                        className="vp-pulse-heat-cells"
                        style={{
                          gridTemplateColumns: `repeat(${heatmapData.weeks}, minmax(10px, 1fr))`,
                        }}
                      >
                        {heatmapData.cells.map((d, idx) => {
                          if (!d) {
                            return (
                              <span
                                key={`pad-${idx}`}
                                className="vp-pulse-heat-cell vp-heat-cell is-pad"
                              />
                            );
                          }
                          const lvl =
                            metric === "score"
                              ? d.quantileLevel
                              : quantileForMetric(
                                  metricValue(d, metric),
                                  heatmapData.positiveSorted
                                );
                          const isSel = selectedDay.date === d.date;
                          const isToday = d.date === analytics.overview.today.date;
                          return (
                            <button
                              key={d.date}
                              type="button"
                              className={`vp-pulse-heat-cell vp-heat-cell vp-heat-l${lvl} ${
                                !d.inWindow ? "is-dimmed" : ""
                              } ${isSel ? "is-selected" : ""} ${isToday ? "is-today" : ""}`}
                              onClick={() => setSelectedDate(d.date)}
                              onMouseEnter={(e) => handleHeatEnter(d, e)}
                              aria-label={`${d.date} 贡献 ${d.score} 分`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="vp-heatmap-legend">
                <span className="vp-meta">
                  已选：<strong className="vp-num">{selectedDay.date}</strong> ·{" "}
                  {selectedDay.reliable ? "真实记录" : "历史推断"} · Q{selectedDay.quantileLevel}
                </span>
                <div className="vp-inline-flex">
                  <span className="vp-meta">少</span>
                  {[0, 1, 2, 3, 4].map((l) => (
                    <span key={l} className={`vp-heat-swatch vp-heat-l${l}`} />
                  ))}
                  <span className="vp-meta">多</span>
                </div>
              </div>
            </div>
          </section>

          {/* 3. 今天的番茄 (8 PixelTomatoes + Terracotta Control Panel) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon is-focus">
                <Icon name="timer" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">今天的番茄</h3>
                <span className="vp-shell-desc">
                  每一颗成熟番茄自动同步脉搏与底部帆船进度，沉浸写作零打扰
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-badge vp-badge-focus vp-num">
                  {completedTodayPomos} / 8 颗
                </span>
              </div>
            </div>

            <div className="vp-inner-card">
              <div className="vp-pomo-layout">
                {/* Left: 8 Pixel Tomatoes + Quick Duration Launch */}
                <div className="vp-pomo-left">
                  <div className="vp-pomo-tomatoes">
                    {Array.from({ length: 8 }).map((_, idx) => {
                      const done = idx < completedTodayPomos;
                      const active =
                        timerState.running &&
                        timerState.mode === "focus" &&
                        idx === completedTodayPomos;
                      const state: "done" | "active" | "empty" = done
                        ? "done"
                        : active
                        ? "active"
                        : "empty";
                      return (
                        <PixelTomato
                          key={idx}
                          state={state}
                          size={36}
                          title={
                            done
                              ? `第 ${idx + 1} 颗番茄已完成`
                              : active
                              ? "当前正在专注中"
                              : `待完成番茄 #${idx + 1}`
                          }
                        />
                      );
                    })}
                  </div>

                  <div className="vp-pomo-foot-row">
                    <span className="vp-meta vp-num">
                      今天番茄专注 <strong>{todayFocusMin}</strong> 分钟
                    </span>
                    <div className="vp-inline-flex">
                      <button
                        type="button"
                        className="vp-btn vp-btn-xs"
                        disabled={timerState.running}
                        onClick={() => plugin.focusTimer.start("深度专注写作", undefined, 25)}
                      >
                        25m
                      </button>
                      <button
                        type="button"
                        className="vp-btn vp-btn-xs"
                        disabled={timerState.running}
                        onClick={() => plugin.focusTimer.start("长时沉浸创作", undefined, 45)}
                      >
                        45m
                      </button>
                      <button
                        type="button"
                        className="vp-btn vp-btn-xs"
                        disabled={timerState.running}
                        onClick={() => plugin.focusTimer.startBreak(5)}
                      >
                        5m 休息
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right: Soft Neutral Control Panel with Terracotta Primary CTA */}
                <div className="vp-pomo-control-panel">
                  <div className="vp-pomo-panel-meta">
                    <span className="vp-badge vp-num">
                      {timerState.running
                        ? timerState.mode === "break"
                          ? "短暂休息中"
                          : `第 ${Math.max(1, timerState.sessionIndex)} 轮专注`
                        : completedTodayPomos > 0
                        ? `已完成 ${completedTodayPomos} 轮`
                        : "准备开启专注"}
                    </span>
                    {timerState.running && timerState.estimatedEndTime && (
                      <span className="vp-meta vp-num">
                        {timerState.paused ? "已暂停" : `${timerState.estimatedEndTime} 结束`}
                      </span>
                    )}
                  </div>

                  <div className="vp-pomo-big-clock vp-num">
                    {timerState.running ? plugin.focusTimer.formatRemaining() : "25:00"}
                  </div>

                  <div className="vp-pomo-panel-actions">
                    {timerState.running ? (
                      <>
                        <button
                          type="button"
                          className="vp-pomo-btn-terracotta"
                          onClick={() => plugin.focusTimer.togglePause()}
                        >
                          <Icon name={timerState.paused ? "play" : "pause"} size={13} />
                          <span>{timerState.paused ? "继续专注" : "暂停"}</span>
                        </button>
                        <button
                          type="button"
                          className="vp-btn vp-btn-sm"
                          onClick={() => plugin.focusTimer.stop(false)}
                        >
                          <Icon name="square" size={12} />
                          <span>结束</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="vp-pomo-btn-terracotta"
                        onClick={() => plugin.focusTimer.start("深度专注写作", undefined, 25)}
                      >
                        <Icon name="play" size={13} />
                        <span>{completedTodayPomos > 0 ? "开始下一个" : "开始专注"}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 4. 单日明细 (Daily Deep Dive + 8-Tile Soft Grid + Gantt + File Bars) */}
          <section className="vp-shell" ref={dailyDetailRef}>
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="file-text" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">
                  <span className="vp-num">{selectedDay.date}</span> 单日明细
                </h3>
                <span className="vp-shell-desc">
                  {selectedDay.reliable ? "真实记录" : "历史推断"} · 强度分位 Q
                  {selectedDay.quantileLevel} · 综合贡献 {selectedDay.score} 分
                </span>
              </div>
              <div className="vp-shell-right">
                {selectedDate && selectedDate !== analytics.overview.today.date ? (
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() => setSelectedDate(null)}
                  >
                    回到今天
                  </button>
                ) : (
                  <span className="vp-badge vp-badge-accent">今天</span>
                )}
              </div>
            </div>

            <div className="vp-inner-card">
              {/* Top 50/50 Split: Score Composition (Left) + 24h Rhythm Micro-Bars (Right) */}
              <div className="vp-daily-top-split">
                <div className="vp-daily-left">
                  <div className="vp-pulse-mini-head">
                    <span className="vp-subblock-title">贡献得分构成</span>
                    <span className="vp-meta vp-num">{selectedDay.score} 分</span>
                  </div>
                  <div className="vp-score-comp-bar">
                    {selectedDayScoreParts.hasAny ? (
                      <>
                        {selectedDayScoreParts.wordPct > 0 && (
                          <span
                            style={{
                              width: `${selectedDayScoreParts.wordPct}%`,
                              background: "#5264d8",
                            }}
                            title={`写作 ${selectedDayScoreParts.wordPct}%`}
                          />
                        )}
                        {selectedDayScoreParts.notePct > 0 && (
                          <span
                            style={{
                              width: `${selectedDayScoreParts.notePct}%`,
                              background: "#22a06b",
                            }}
                            title={`笔记 ${selectedDayScoreParts.notePct}%`}
                          />
                        )}
                        {selectedDayScoreParts.taskPct > 0 && (
                          <span
                            style={{
                              width: `${selectedDayScoreParts.taskPct}%`,
                              background: "#d97706",
                            }}
                            title={`任务 ${selectedDayScoreParts.taskPct}%`}
                          />
                        )}
                        {selectedDayScoreParts.focusPct > 0 && (
                          <span
                            style={{
                              width: `${selectedDayScoreParts.focusPct}%`,
                              background: "#d95b38",
                            }}
                            title={`专注 ${selectedDayScoreParts.focusPct}%`}
                          />
                        )}
                      </>
                    ) : (
                      <span style={{ width: "100%", background: "var(--vp-hairline)" }} />
                    )}
                  </div>
                  <div className="vp-inline-flex vp-meta vp-num" style={{ flexWrap: "wrap", gap: 10 }}>
                    <span>
                      <i className="vp-legend-dot" style={{ background: "#5264d8" }} />
                      写作 {selectedDayScoreParts.hasAny ? `${selectedDayScoreParts.wordPct}%` : "0%"}
                    </span>
                    <span>
                      <i className="vp-legend-dot" style={{ background: "#22a06b" }} />
                      笔记 {selectedDayScoreParts.hasAny ? `${selectedDayScoreParts.notePct}%` : "0%"}
                    </span>
                    <span>
                      <i className="vp-legend-dot" style={{ background: "#d97706" }} />
                      任务 {selectedDayScoreParts.hasAny ? `${selectedDayScoreParts.taskPct}%` : "0%"}
                    </span>
                    <span>
                      <i className="vp-legend-dot" style={{ background: "#d95b38" }} />
                      专注 {selectedDayScoreParts.hasAny ? `${selectedDayScoreParts.focusPct}%` : "0%"}
                    </span>
                  </div>
                </div>

                {/* Right 50%: 24h Day Rhythm Micro-Histogram */}
                <div className="vp-daily-left">
                  <div className="vp-pulse-mini-head">
                    <span className="vp-subblock-title">当日 24 小时活跃节奏</span>
                    <span className="vp-meta vp-num">
                      活跃 {Math.round(selectedDay.activeMinutes)}m
                    </span>
                  </div>
                  <div className="vp-daily-hourly-bars">
                    {Array.from({ length: 24 }, (_, hr) => {
                      const hh = String(hr).padStart(2, "0");
                      const val = selectedDay.hourlyActive[hh] ?? 0;
                      const maxH = Math.max(
                        1,
                        ...Object.values(selectedDay.hourlyActive)
                      );
                      const pct = val > 0 ? Math.max(18, Math.round((val / maxH) * 100)) : 6;
                      return (
                        <div
                          key={hr}
                          className={`vp-daily-hour-bar ${val > 0 ? "is-active" : ""}`}
                          style={{ height: `${pct}%` }}
                          title={`${hh}:00 · ${val}m`}
                        />
                      );
                    })}
                  </div>
                  <div className="vp-daily-hour-axis vp-num">
                    <span>00</span>
                    <span>06</span>
                    <span>12</span>
                    <span>18</span>
                    <span>24</span>
                  </div>
                </div>
              </div>

              {/* Full-Width 4x2 Soft-Icon 8-Tile Metrics Grid */}
              <div className="vp-daily-metrics-grid">
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-indigo">
                      <Icon name="pen-tool" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">净增字数</div>
                      <div className="vp-tile-val-sm vp-num">+{selectedDay.words}</div>
                    </div>
                  </div>
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-blue">
                      <Icon name="keyboard" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">手打输入</div>
                      <div className="vp-tile-val-sm vp-num">{selectedDay.wordsTyped}</div>
                    </div>
                  </div>
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-green">
                      <Icon name="file-text" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">触达笔记</div>
                      <div className="vp-tile-val-sm vp-num">{selectedDay.notes} 篇</div>
                    </div>
                  </div>
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-amber">
                      <Icon name="check-square" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">完成任务</div>
                      <div className="vp-tile-val-sm vp-num">{selectedDay.tasks} 项</div>
                    </div>
                  </div>
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-focus">
                      <Icon name="flame" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">番茄专注</div>
                      <div className="vp-tile-val-sm vp-num">{selectedDay.focusMinutes} 分</div>
                    </div>
                  </div>
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-violet">
                      <Icon name="clock" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">活跃时长</div>
                      <div className="vp-tile-val-sm vp-num">
                        {Math.round(selectedDay.activeMinutes)} 分
                      </div>
                    </div>
                  </div>
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-teal">
                      <Icon name="layers" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">编辑节次</div>
                      <div className="vp-tile-val-sm vp-num">{selectedDay.editSessions} 次</div>
                    </div>
                  </div>
                  <div className="vp-daily-metric-tile">
                    <span className="vp-soft-icon is-rose">
                      <Icon name="eraser" size={13} />
                    </span>
                    <div>
                      <div className="vp-meta">删除重写</div>
                      <div className="vp-tile-val-sm vp-num">{selectedDay.wordsRewritten}</div>
                    </div>
                  </div>
                </div>

              {/* Focus Natural-Language Narrative + Pixel Progress + Horizontal Gantt Timeline */}
              <div className="vp-subblock">
                <div className="vp-focus-narrative">
                  <Icon name="compass" size={14} className="vp-title-icon" />
                  <span>
                    {selectedDay.focusMinutes > 0
                      ? `${selectedDay.date} 共沉浸专注 ${selectedDay.focusMinutes} 分钟（${
                          selectedDay.pomodoros.filter((p) => p.completed && p.type !== "break")
                            .length
                        } 轮番茄），触达 ${selectedDay.notes} 篇笔记，累计贡献 ${
                          selectedDay.score
                        } 分。`
                      : selectedDay.score > 0
                      ? `${selectedDay.date} 保持轻量写作节奏，触达 ${selectedDay.notes} 篇笔记（+${selectedDay.words} 字），可开启一轮 25 分钟番茄进入深度流状态。`
                      : `${selectedDay.date} 暂无记录，静待下一次知识脉冲。`}
                  </span>
                </div>

                {/* Pixel-Textured Focus Progress Bar */}
                <div className="vp-pixel-progress" title={`番茄目标进度 ${Math.min(100, Math.round((selectedDay.focusMinutes / 200) * 100))}%`}>
                  <div
                    className="vp-pixel-progress-fill"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(4, Math.round((selectedDay.focusMinutes / 200) * 100))
                      )}%`,
                    }}
                  />
                </div>

                {/* Horizontal Gantt Timeline (06:00 - 24:00) */}
                <div className="vp-subblock-title" style={{ marginTop: 6 }}>
                  当日横向甘特时间轴（06:00 — 24:00）
                </div>
                <div className="vp-gantt-track">
                  {/* Active hour blocks */}
                  {Object.entries(selectedDay.hourlyActive).map(([hh, mins]) => {
                    const hr = Number(hh);
                    if (Number.isNaN(hr) || hr < 6 || mins <= 0) return null;
                    const leftPct = ((hr - 6) / 18) * 100;
                    const widthPct = Math.max(2.2, Math.min(5.5, (mins / 60 / 18) * 100 + 2));
                    return (
                      <span
                        key={`h-${hh}`}
                        className="vp-gantt-block is-active"
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        title={`${hh}:00 活跃交互 ${mins} 分钟`}
                      />
                    );
                  })}
                  {/* Pomodoro blocks */}
                  {selectedDay.pomodoros.map((p, idx) => {
                    const startHr = parseHHMMToHour(p.startedAt);
                    if (startHr < 6) return null;
                    const leftPct = ((startHr - 6) / 18) * 100;
                    const widthPct = Math.max(2.4, ((p.durationMin / 60) / 18) * 100);
                    return (
                      <span
                        key={`p-${idx}`}
                        className={`vp-gantt-block ${
                          p.type === "break" ? "is-break" : "is-focus"
                        }`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        title={`${p.startedAt}${p.endedAt ? `-${p.endedAt}` : ""} · ${
                          p.label
                        } (${p.durationMin}m)`}
                      />
                    );
                  })}
                </div>
                <div className="vp-gantt-axis vp-num">
                  <span>06:00</span>
                  <span>10:00</span>
                  <span>14:00</span>
                  <span>18:00</span>
                  <span>22:00</span>
                  <span>24:00</span>
                </div>
              </div>

              {/* Contributed Files with Indigo Bottom Proportional Progress Bar */}
              <div className="vp-subblock">
                <div className="vp-subblock-title">
                  当日有贡献的笔记文件 ({selectedDayFiles.list.length})
                </div>
                {selectedDayFiles.list.length === 0 ? (
                  <div className="vp-empty-inline">当日暂无触达笔记文件</div>
                ) : (
                  <div className="vp-contrib-list">
                    {selectedDayFiles.list.map((f) => {
                      const sharePct = Math.max(
                        8,
                        Math.min(
                          100,
                          Math.round((Math.max(60, f.words) / selectedDayFiles.totalWords) * 100)
                        )
                      );
                      return (
                        <div
                          key={f.path}
                          className="vp-file-contrib-row"
                          onClick={() => onOpenFile(f.path)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onOpenFile(f.path);
                            }
                          }}
                        >
                          <div className="vp-contrib-row">
                            <div className="vp-contrib-main">
                              <Icon name="file-text" size={13} className="vp-muted-icon" />
                              <span className="vp-contrib-name">{f.fileName}</span>
                              <span className="vp-contrib-folder">{f.folder}</span>
                            </div>
                            <div className="vp-contrib-pills">
                              <span className="vp-pill-metric vp-num">
                                {f.created ? "新建" : "编辑"}
                                {f.words > 0 ? ` +${f.words}字` : ""}
                              </span>
                              {f.linkCount > 0 && (
                                <span className="vp-pill-link vp-num">
                                  <Icon name="link" size={11} />
                                  <span>{f.linkCount} 双链</span>
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="vp-file-contrib-bar">
                            <div
                              className="vp-file-contrib-bar-fill"
                              style={{ width: `${sharePct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      )}

      {/* ====================================================================
          SUB-TAB 2: 数据分析 (Analytics)
         ==================================================================== */}
      {subTab === "analytics" && (
        <>
          {/* 1. 月度累计对比与推算 */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="trending-up" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">
                  月度累计对比与推算 · {analytics.monthPace.monthLabel}
                </h3>
                <span className="vp-shell-desc">
                  实线为本月累计、虚线为上月同期、点线按近 7 日均值推算全月产出
                </span>
              </div>
              <div className="vp-shell-right">
                {analytics.monthPace.deltaPct !== null && (
                  <span
                    className={`vp-pulse-delta-pill vp-num ${
                      analytics.monthPace.deltaPct >= 0 ? "is-up" : "is-down"
                    }`}
                  >
                    较上月同期 {analytics.monthPace.deltaPct >= 0 ? "+" : ""}
                    {analytics.monthPace.deltaPct}%
                  </span>
                )}
              </div>
            </div>

            <div className="vp-inner-card">
              <div className="vp-pace-kpi-row">
                <div className="vp-pulse-mini-tile">
                  <span className="vp-meta">本月截至今日</span>
                  <strong className="vp-tile-val-sm vp-num">
                    {analytics.monthPace.monthToDateWords.toLocaleString()} 字
                  </strong>
                </div>
                <div className="vp-pulse-mini-tile">
                  <span className="vp-meta">上月同期</span>
                  <strong className="vp-tile-val-sm vp-num">
                    {analytics.monthPace.prevMonthSamePeriodWords.toLocaleString()} 字
                  </strong>
                </div>
                <div className="vp-pulse-mini-tile">
                  <span className="vp-meta">近 7 日日均</span>
                  <strong className="vp-tile-val-sm vp-num">
                    {analytics.monthPace.recent7dAvgWords.toLocaleString()} 字/天
                  </strong>
                </div>
                <div className="vp-pulse-mini-tile">
                  <span className="vp-meta">推算全月</span>
                  <strong className="vp-tile-val-sm vp-num">
                    {analytics.monthPace.projectedMonthWords.toLocaleString()} 字
                  </strong>
                </div>
              </div>

              <svg
                viewBox={`0 0 ${monthPaceChart.w} ${monthPaceChart.h}`}
                className="vp-analytics-svg"
              >
                {/* Previous month dashed curve */}
                {monthPaceChart.prevPath && (
                  <path
                    d={monthPaceChart.prevPath}
                    fill="none"
                    stroke="var(--text-muted)"
                    strokeWidth="1.6"
                    strokeDasharray="4 4"
                    opacity={0.55}
                  />
                )}
                {/* Projection dotted curve */}
                {monthPaceChart.projPath && (
                  <path
                    d={monthPaceChart.projPath}
                    fill="none"
                    stroke="var(--vp-accent)"
                    strokeWidth="1.8"
                    strokeDasharray="2 4"
                    opacity={0.75}
                  />
                )}
                {/* Current month solid curve */}
                {monthPaceChart.curPath && (
                  <path
                    d={monthPaceChart.curPath}
                    fill="none"
                    stroke="var(--vp-accent)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                )}
                {/* Vertical dashed today line */}
                <line
                  x1={monthPaceChart.todayX}
                  x2={monthPaceChart.todayX}
                  y1={monthPaceChart.padTop}
                  y2={monthPaceChart.baselineY}
                  stroke="var(--vp-focus)"
                  strokeWidth="1.2"
                  strokeDasharray="3 3"
                />
                <text
                  x={monthPaceChart.todayX}
                  y={monthPaceChart.h - 4}
                  textAnchor="middle"
                  className="vp-svg-axis-lbl vp-num"
                >
                  今天 ({analytics.monthPace.dayOfMonth}日)
                </text>
              </svg>
            </div>
          </section>

          {/* 2. 每日贡献 (Gradient Rounded Bars + Mean Line + Peak + Collapsible Table) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="bar-chart-2" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">每日贡献</h3>
                <span className="vp-shell-desc">
                  渐变圆角柱状图展示每日综合贡献，点击柱体可跳转对应单日明细
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-badge vp-badge-accent vp-num">
                  {hoveredBarIdx !== null && analytics.windowDays[hoveredBarIdx]
                    ? `${analytics.windowDays[hoveredBarIdx].date} · ${analytics.windowDays[hoveredBarIdx].score} 分`
                    : `日均 ${overviewStats.meanScore} 分`}
                </span>
              </div>
            </div>

            <div className="vp-inner-card">
              <svg
                viewBox="0 0 540 154"
                className="vp-analytics-svg"
                onMouseLeave={() => setHoveredBarIdx(null)}
              >
                <defs>
                  <linearGradient id="vpBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--vp-accent)" stopOpacity="0.95" />
                    <stop offset="100%" stopColor="var(--vp-accent)" stopOpacity="0.32" />
                  </linearGradient>
                </defs>

                {(() => {
                  const days = analytics.windowDays;
                  const maxS = Math.max(1, ...days.map((d) => d.score));
                  const meanS =
                    days.reduce((a, d) => a + d.score, 0) / Math.max(1, days.length);
                  const padX = 12;
                  const padTop = 20;
                  const padBot = 18;
                  const innerW = 540 - padX * 2;
                  const innerH = 154 - padTop - padBot;
                  const slotW = innerW / Math.max(1, days.length);
                  const barW = Math.max(2.5, Math.min(18, slotW * 0.68));
                  const meanY = padTop + innerH - (meanS / maxS) * innerH;
                  let peakIdx = 0;
                  days.forEach((d, idx) => {
                    if (d.score > days[peakIdx].score) peakIdx = idx;
                  });

                  return (
                    <>
                      <line
                        x1={padX}
                        x2={540 - padX}
                        y1={meanY}
                        y2={meanY}
                        stroke="var(--vp-hairline-strong)"
                        strokeDasharray="3 3"
                      />
                      {days.map((d, i) => {
                        const bh = d.score > 0 ? Math.max(3, (d.score / maxS) * innerH) : 1.5;
                        const x = padX + i * slotW + (slotW - barW) / 2;
                        const y = padTop + innerH - bh;
                        return (
                          <g key={d.date}>
                            <rect
                              x={x}
                              y={y}
                              width={barW}
                              height={bh}
                              rx={Math.min(4, barW / 2)}
                              fill={d.score > 0 ? "url(#vpBarGrad)" : "var(--vp-hairline)"}
                              opacity={
                                hoveredBarIdx === null || hoveredBarIdx === i ? 1 : 0.45
                              }
                              style={{ cursor: "pointer" }}
                              onMouseEnter={() => setHoveredBarIdx(i)}
                              onClick={() => jumpToDay(d.date)}
                            />
                            {i === peakIdx && d.score > 0 && (
                              <text
                                x={x + barW / 2}
                                y={Math.max(11, y - 5)}
                                textAnchor="middle"
                                className="vp-svg-peak-lbl vp-num"
                              >
                                {d.score}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </svg>

              <div className="vp-pulse-trend-foot">
                <span className="vp-meta vp-num">
                  区间共 {analytics.windowDays.length} 天
                </span>
                <button
                  type="button"
                  className="vp-collapse-table-btn"
                  onClick={() => setShowDailyBarTable((v) => !v)}
                >
                  <Icon
                    name={showDailyBarTable ? "chevron-down" : "chevron-right"}
                    size={12}
                  />
                  <span>以表格查看</span>
                </button>
              </div>

              {showDailyBarTable && (
                <div className="vp-pulse-table-wrap">
                  <table className="vp-pulse-data-table">
                    <thead>
                      <tr>
                        <th>日期</th>
                        <th>贡献分</th>
                        <th>净增字数</th>
                        <th>触达笔记</th>
                        <th>专注时长</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...analytics.windowDays].reverse().slice(0, 30).map((d) => (
                        <tr key={d.date} onClick={() => jumpToDay(d.date)}>
                          <td className="vp-num">{d.date}</td>
                          <td className="vp-num">{d.score}</td>
                          <td className="vp-num">+{d.words}</td>
                          <td className="vp-num">{d.notes}</td>
                          <td className="vp-num">{d.focusMinutes}m</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* 3. 投入节律 (6-Row Vertical Capsule Matrix) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="sliders" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">投入节律</h3>
                <span className="vp-shell-desc">
                  6 维每日彩色胶囊矩阵（缺失日以虚线空胶囊标识），至少 4 项超中位数计为全面投入日
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-badge vp-badge-accent vp-num">
                  全面投入 {analytics.rhythm.fullEngagementDays} /{" "}
                  {analytics.rhythm.windowDaysCount} 天
                </span>
              </div>
            </div>

            <div className="vp-inner-card">
              <div
                className="vp-rhythm-matrix"
                onMouseLeave={() => setHoveredRhythmDayIdx(null)}
              >
                {analytics.rhythm.dimensions.map((dim) => {
                  const color = RHYTHM_COLORS[dim.key] || "var(--vp-accent)";
                  return (
                    <div key={dim.key} className="vp-rhythm-row">
                      <div className="vp-rhythm-label">
                        <span>{dim.label}</span>
                        <span className="vp-meta vp-num">
                          中位 {dim.median}
                          {dim.unit}
                        </span>
                      </div>
                      <div className="vp-rhythm-pills">
                        {dim.dailyValues.map((dv, idx) => (
                          <button
                            key={`${dim.key}-${dv.date}`}
                            type="button"
                            className={`vp-rhythm-pill ${dv.value <= 0 ? "is-empty" : ""} ${
                              hoveredRhythmDayIdx === idx ? "is-hover" : ""
                            }`}
                            style={
                              dv.value > 0
                                ? {
                                    background: color,
                                    opacity: 0.25 + dv.level * 0.18,
                                  }
                                : undefined
                            }
                            onMouseEnter={() => setHoveredRhythmDayIdx(idx)}
                            onClick={() => jumpToDay(dv.date)}
                            title={`${dv.date} · ${dim.label}: ${dv.value}${dim.unit}`}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="vp-rhythm-hover-bar vp-num">
                {hoveredRhythmDayIdx !== null &&
                analytics.rhythm.dimensions[0]?.dailyValues[hoveredRhythmDayIdx] ? (
                  <>
                    <strong>
                      {analytics.rhythm.dimensions[0].dailyValues[hoveredRhythmDayIdx].date}
                    </strong>
                    {analytics.rhythm.dimensions.map((dim) => {
                      const dv = dim.dailyValues[hoveredRhythmDayIdx];
                      return (
                        <span key={dim.key}>
                          {dim.label} {dv?.value ?? 0}
                          {dim.unit}
                        </span>
                      );
                    })}
                  </>
                ) : (
                  <span className="vp-meta">
                    悬停任意日胶囊查看 6 维明细，点击跳转单日复盘
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* 4. 50/50 Dual Cards: 写作来源 & 投入去向 */}
          <div className="vp-pulse-analytics-row">
            {/* Left: 写作来源 */}
            <section className="vp-shell">
              <div className="vp-shell-header">
                <div className="vp-shell-icon">
                  <Icon name="feather" size={15} />
                </div>
                <div className="vp-shell-title-wrap">
                  <h3 className="vp-shell-title">写作来源</h3>
                  <span className="vp-shell-desc">区分手打创作与剪藏导入，诚实剔除非人工同步</span>
                </div>
              </div>

              <div className="vp-inner-card">
                <div className="vp-source-summary vp-num">
                  <div>
                    <span className="vp-meta">手打输入</span>
                    <div className="vp-tile-val-sm">
                      {analytics.writingSources.typedTotal.toLocaleString()} 字
                    </div>
                  </div>
                  <div>
                    <span className="vp-meta">整理/剪藏</span>
                    <div className="vp-tile-val-sm">
                      {analytics.writingSources.capturedTotal.toLocaleString()} 字
                    </div>
                  </div>
                  <div>
                    <span className="vp-meta">手打占比</span>
                    <div className="vp-tile-val-sm">
                      {Math.round(analytics.writingSources.typedRatio * 100)}%
                    </div>
                  </div>
                </div>

                {/* Stacked Source Bar */}
                <div className="vp-score-comp-bar">
                  <span
                    style={{
                      width: `${Math.round(analytics.writingSources.typedRatio * 100)}%`,
                      background: "var(--vp-accent)",
                    }}
                  />
                  <span
                    style={{
                      width: `${Math.max(
                        0,
                        100 - Math.round(analytics.writingSources.typedRatio * 100)
                      )}%`,
                      background: "#389e7a",
                    }}
                  />
                </div>

                {/* Honest External Exclusion Note */}
                <div className="vp-source-honest-note vp-num">
                  <Icon name="shield-check" size={13} className="vp-muted-icon" />
                  <span>
                    已诚实剔除{" "}
                    <strong>{analytics.writingSources.externalTotal.toLocaleString()}</strong>{" "}
                    字非人工/批量外部同步；区间删改重写{" "}
                    {analytics.writingSources.rewrittenTotal.toLocaleString()} 字
                  </span>
                </div>

                {/* 14-day Mini Sparkline */}
                <div className="vp-subblock-title">近 14 天手打 vs 整理微折线</div>
                <svg viewBox="0 0 280 56" className="vp-spark14-svg">
                  {(() => {
                    const sp = analytics.writingSources.spark14d;
                    const maxV = Math.max(
                      1,
                      ...sp.map((x) => Math.max(x.typed, x.captured))
                    );
                    const typedPts = sp.map((x, i) => ({
                      x: 6 + (i / Math.max(1, sp.length - 1)) * 268,
                      y: 50 - (x.typed / maxV) * 42,
                    }));
                    const capPts = sp.map((x, i) => ({
                      x: 6 + (i / Math.max(1, sp.length - 1)) * 268,
                      y: 50 - (x.captured / maxV) * 42,
                    }));
                    return (
                      <>
                        <path
                          d={buildSmoothSpline(capPts, 8, 50)}
                          fill="none"
                          stroke="#389e7a"
                          strokeWidth="1.5"
                          strokeDasharray="3 2"
                        />
                        <path
                          d={buildSmoothSpline(typedPts, 8, 50)}
                          fill="none"
                          stroke="var(--vp-accent)"
                          strokeWidth="2"
                        />
                      </>
                    );
                  })()}
                </svg>
              </div>
            </section>

            {/* Right: 投入去向 (Hollow Donut + Directory Breakdown) */}
            <section className="vp-shell">
              <div className="vp-shell-header">
                <div className="vp-shell-icon">
                  <Icon name="pie-chart" size={15} />
                </div>
                <div className="vp-shell-title-wrap">
                  <h3 className="vp-shell-title">投入去向</h3>
                  <span className="vp-shell-desc">按项目目录统计「一篇笔记一天算一次」去向分布</span>
                </div>
              </div>

              <div className="vp-inner-card">
                <div className="vp-donut-split">
                  <svg width="136" height="136" viewBox="0 0 136 136" className="vp-donut-svg">
                    <circle
                      cx="68"
                      cy="68"
                      r="48"
                      fill="none"
                      stroke="var(--vp-hairline)"
                      strokeWidth="14"
                    />
                    {(() => {
                      const circ = 2 * Math.PI * 48;
                      let offset = 0;
                      return analytics.destinations.items.map((item) => {
                        const seg = item.share * circ;
                        const el = (
                          <circle
                            key={item.project}
                            cx="68"
                            cy="68"
                            r="48"
                            fill="none"
                            stroke={PALETTE_PROJECTS[item.colorKey % PALETTE_PROJECTS.length]}
                            strokeWidth="14"
                            strokeDasharray={`${Math.max(1.5, seg - 1.5)} ${circ}`}
                            strokeDashoffset={-offset}
                            transform="rotate(-90 68 68)"
                          />
                        );
                        offset += seg;
                        return el;
                      });
                    })()}
                    <text x="68" y="65" textAnchor="middle" className="vp-donut-center-num vp-num">
                      {analytics.destinations.totalNoteDays}
                    </text>
                    <text x="68" y="81" textAnchor="middle" className="vp-donut-center-sub">
                      笔记×天
                    </text>
                  </svg>

                  <div className="vp-donut-legend">
                    {analytics.destinations.items.length === 0 ? (
                      <div className="vp-meta">当前区间暂无目录分布</div>
                    ) : (
                      analytics.destinations.items.slice(0, 6).map((item) => (
                        <div key={item.project} className="vp-donut-legend-row">
                          <span
                            className="vp-donut-dot"
                            style={{
                              background:
                                PALETTE_PROJECTS[item.colorKey % PALETTE_PROJECTS.length],
                            }}
                          />
                          <span className="vp-donut-name" title={item.project}>
                            {item.project}
                          </span>
                          <span className="vp-meta vp-num">
                            {item.noteDays} · {Math.round(item.share * 100)}%
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* 5. 时间投入 (Interactive vs Focus Gap-Aware Dual Lines) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="clock" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">时间投入</h3>
                <span className="vp-shell-desc">
                  交互活跃时长（靛蓝）与深度专注番茄（陶土橘）双曲线对比，缺失日自动断线不补零
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-meta vp-num">
                  交互 {analytics.overview.totalActiveMinutes}m · 专注{" "}
                  {analytics.overview.totalFocusMinutes}m
                </span>
              </div>
            </div>

            <div className="vp-inner-card">
              <svg viewBox={`0 0 ${timeChart.w} ${timeChart.h}`} className="vp-analytics-svg">
                <line
                  x1={12}
                  x2={timeChart.w - 12}
                  y1={timeChart.baselineY}
                  y2={timeChart.baselineY}
                  stroke="var(--vp-hairline)"
                />
                {timeChart.activePath && (
                  <path
                    d={timeChart.activePath}
                    fill="none"
                    stroke="var(--vp-accent)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                  />
                )}
                {timeChart.focusPath && (
                  <path
                    d={timeChart.focusPath}
                    fill="none"
                    stroke="var(--vp-focus)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                  />
                )}
                {timeChart.activePts.map(
                  (pt) =>
                    pt.active && (
                      <circle
                        key={`a-${pt.day.date}`}
                        cx={pt.x}
                        cy={pt.y}
                        r="2.4"
                        fill="var(--vp-accent)"
                      />
                    )
                )}
                {timeChart.focusPts.map(
                  (pt) =>
                    pt.active && (
                      <circle
                        key={`f-${pt.day.date}`}
                        cx={pt.x}
                        cy={pt.y}
                        r="2.6"
                        fill="var(--vp-focus)"
                      />
                    )
                )}
              </svg>

              <div className="vp-pulse-trend-foot">
                <div className="vp-inline-flex">
                  <span className="vp-meta">
                    <i className="vp-legend-dot" style={{ background: "var(--vp-accent)" }} />{" "}
                    交互时长
                  </span>
                  <span className="vp-meta">
                    <i className="vp-legend-dot" style={{ background: "var(--vp-focus)" }} />{" "}
                    专注番茄
                  </span>
                </div>
                <button
                  type="button"
                  className="vp-collapse-table-btn"
                  onClick={() => setShowTimeTable((v) => !v)}
                >
                  <Icon name={showTimeTable ? "chevron-down" : "chevron-right"} size={12} />
                  <span>以表格查看</span>
                </button>
              </div>

              {showTimeTable && (
                <div className="vp-pulse-table-wrap">
                  <table className="vp-pulse-data-table">
                    <thead>
                      <tr>
                        <th>日期</th>
                        <th>交互时长(分)</th>
                        <th>专注番茄(分)</th>
                        <th>编辑节次</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...analytics.windowDays].reverse().slice(0, 30).map((d) => (
                        <tr key={d.date} onClick={() => jumpToDay(d.date)}>
                          <td className="vp-num">{d.date}</td>
                          <td className="vp-num">{Math.round(d.activeMinutes)}</td>
                          <td className="vp-num">{d.focusMinutes}</td>
                          <td className="vp-num">{d.editSessions}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* 6. 活跃时段 (24h Golden Window Strip + 7x24 Circadian Matrix) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="sun" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">活跃时段</h3>
                <span className="vp-shell-desc">
                  24 小时黄金创作窗口（顶部加粗标出）与周一至周日 7×24 昼夜节律热力矩阵
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-badge vp-badge-accent vp-num">
                  黄金时段 {analytics.circadian.goldenWindow}
                </span>
                {analytics.circadian.peakCell && (
                  <span className="vp-badge vp-num">
                    最常写 {analytics.circadian.peakCell.weekdayLabel}{" "}
                    {String(analytics.circadian.peakCell.hour).padStart(2, "0")}:00
                  </span>
                )}
              </div>
            </div>

            <div className="vp-inner-card">
              {/* 24h Bar Strip with Golden Window Top Bracket */}
              <div className="vp-circadian-strip">
                {analytics.circadian.hourlyTotals.map((val, hr) => {
                  const maxH = Math.max(1, ...analytics.circadian.hourlyTotals);
                  const pct = val > 0 ? Math.max(12, Math.round((val / maxH) * 100)) : 5;
                  const [gStart, gEnd] = analytics.circadian.goldenHours;
                  const inGolden =
                    gStart <= gEnd
                      ? hr >= gStart && hr <= gEnd
                      : hr >= gStart || hr <= gEnd;
                  return (
                    <div
                      key={hr}
                      className={`vp-circadian-bar-col ${inGolden ? "is-golden" : ""}`}
                      title={`${String(hr).padStart(2, "0")}:00 · 累计 ${Math.round(val)}m`}
                    >
                      <div className="vp-circadian-bar-fill" style={{ height: `${pct}%` }} />
                    </div>
                  );
                })}
              </div>
              <div className="vp-daily-hour-axis vp-num">
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>23:00</span>
              </div>

              {/* 7x24 Weekday x Hour Matrix */}
              <div
                className="vp-circadian-grid"
                onMouseLeave={() => setHoveredCircadian(null)}
              >
                {analytics.circadian.matrix7x24.map((row, wd) => (
                  <div key={wd} className="vp-circadian-row">
                    <span className="vp-circadian-wd">{WEEKDAY_SHORT[wd]}</span>
                    <div className="vp-circadian-cells">
                      {row.map((val, hr) => {
                        const maxC = Math.max(1, analytics.circadian.maxCellValue);
                        const ratio = val / maxC;
                        const lvl =
                          val <= 0 ? 0 : ratio < 0.25 ? 1 : ratio < 0.5 ? 2 : ratio < 0.78 ? 3 : 4;
                        return (
                          <span
                            key={hr}
                            className={`vp-circadian-cell vp-heat-l${lvl}`}
                            onMouseEnter={() =>
                              setHoveredCircadian({
                                weekdayLabel: `周${WEEKDAY_SHORT[wd]}`,
                                hour: hr,
                                val: Math.round(val),
                              })
                            }
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="vp-circadian-readout vp-meta vp-num">
                {hoveredCircadian ? (
                  <>
                    悬停时段：<strong>{hoveredCircadian.weekdayLabel}</strong>{" "}
                    {String(hoveredCircadian.hour).padStart(2, "0")}:00 · 累计活跃{" "}
                    {hoveredCircadian.val} 分钟
                  </>
                ) : (
                  <>
                    最常写：
                    {analytics.circadian.peakCell
                      ? `${analytics.circadian.peakCell.weekdayLabel} ${String(
                          analytics.circadian.peakCell.hour
                        ).padStart(2, "0")}:00`
                      : "--"}{" "}
                    · 悬停矩阵格查看各时段累计分钟
                  </>
                )}
              </div>
            </div>
          </section>
        </>
      )}

      {/* ====================================================================
          SUB-TAB 3: 知识复盘 (Review)
         ==================================================================== */}
      {subTab === "review" && (
        <>
          {/* 1. 月相活跃日历 (Recent 3 Months Golden Lunar Phases) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="moon" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">月相活跃日历</h3>
                <span className="vp-shell-desc">
                  以近 3 个月的月相盈亏映照每日创作投入；点击任意月相可查看当日沉淀
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-badge vp-badge-accent vp-num">
                  {selectedDay.date} · {selectedDay.score} 分 · +{selectedDay.words} 字
                </span>
              </div>
            </div>

            <div className="vp-inner-card">
              <div className="vp-lunar-grid">
                {analytics.lunarMonths.map((month) => (
                  <div key={month.monthKey} className="vp-lunar-month">
                    <div className="vp-lunar-month-head">
                      <strong>{month.label}</strong>
                      <span className="vp-meta vp-num">
                        {month.activeDays} 天活跃 · {month.totalWords.toLocaleString()} 字
                      </span>
                    </div>
                    <div className="vp-lunar-weekdays">
                      {WEEKDAY_SHORT.map((w) => (
                        <span key={w}>{w}</span>
                      ))}
                    </div>
                    <div className="vp-lunar-cells">
                      {Array.from({ length: month.startWeekday }).map((_, pad) => (
                        <span key={`p-${pad}`} className="vp-lunar-cell is-pad" />
                      ))}
                      {month.days.map((day) => {
                        const isSel = selectedDay.date === day.date;
                        return (
                          <button
                            key={day.date}
                            type="button"
                            className={`vp-lunar-cell ${isSel ? "is-selected" : ""}`}
                            onClick={() => setSelectedDate(day.date)}
                            title={`${day.date} · ${day.score} 分 · +${day.words} 字`}
                          >
                            <LunarMoonGlyph phase={day.phase} selected={isSel} />
                            <span className="vp-lunar-daynum vp-num">{day.dayNum}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 2. 知识地层 (12-Week Stacked Organic Sediment Streamgraph) */}
          <section className="vp-shell">
            <div className="vp-shell-header">
              <div className="vp-shell-icon">
                <Icon name="layers" size={15} />
              </div>
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">知识地层</h3>
                <span className="vp-shell-desc">
                  近 12 周各项目目录的有机沉积厚度分布，悬停任意周查看构成
                </span>
              </div>
              <div className="vp-shell-right">
                <span className="vp-badge vp-badge-accent vp-num">
                  {hoveredStrataWeek !== null &&
                  analytics.knowledgeStrata.weeks[hoveredStrataWeek]
                    ? `${analytics.knowledgeStrata.weeks[hoveredStrataWeek].weekLabel} 周 · ${analytics.knowledgeStrata.weeks[hoveredStrataWeek].totalNoteDays} 笔记×天`
                    : `近 12 周 · 共 ${strataTotalNoteDays} 笔记×天`}
                </span>
              </div>
            </div>

            <div className="vp-inner-card">
              <div className="vp-strata-wrap">
                {analytics.knowledgeStrata.projects.length === 0 ? (
                  <div className="vp-empty-inline">近 12 周暂无多项目沉积数据</div>
                ) : (
                  <>
                    <svg
                      viewBox={`0 0 ${strataGeometry.w} ${strataGeometry.h}`}
                      className="vp-strata-svg"
                      onMouseLeave={() => setHoveredStrataWeek(null)}
                    >
                      {strataGeometry.layers.map((layer) => (
                        <path
                          key={layer.project}
                          d={layer.areaD}
                          fill={layer.color}
                          opacity={hoveredStrataWeek !== null ? 0.72 : 0.85}
                        />
                      ))}

                      {/* Vertical week highlight band on hover */}
                      {hoveredStrataWeek !== null &&
                        strataGeometry.xs[hoveredStrataWeek] !== undefined && (
                          <line
                            x1={strataGeometry.xs[hoveredStrataWeek]}
                            x2={strataGeometry.xs[hoveredStrataWeek]}
                            y1={strataGeometry.padTop}
                            y2={strataGeometry.baseY}
                            stroke="var(--text-normal)"
                            strokeWidth="1.4"
                            strokeDasharray="3 3"
                          />
                        )}

                      {/* Week X-axis labels & invisible hover hit columns */}
                      {analytics.knowledgeStrata.weeks.map((wk, idx) => {
                        const x = strataGeometry.xs[idx];
                        const colW =
                          analytics.knowledgeStrata.weeks.length > 1
                            ? (strataGeometry.w - 32) /
                              (analytics.knowledgeStrata.weeks.length - 1)
                            : 40;
                        return (
                          <g key={wk.startDate}>
                            {idx % 2 === 0 && (
                              <text
                                x={x}
                                y={strataGeometry.h - 6}
                                textAnchor="middle"
                                className="vp-svg-axis-lbl vp-num"
                              >
                                {wk.weekLabel}
                              </text>
                            )}
                            <rect
                              x={Math.max(0, x - colW / 2)}
                              y={0}
                              width={colW}
                              height={strataGeometry.h}
                              fill="transparent"
                              style={{ cursor: "pointer" }}
                              onMouseEnter={() => setHoveredStrataWeek(idx)}
                            />
                          </g>
                        );
                      })}
                    </svg>

                    <div className="vp-rhythm-hover-bar vp-num">
                      {hoveredStrataWeek !== null &&
                      analytics.knowledgeStrata.weeks[hoveredStrataWeek] ? (
                        <>
                          <strong>
                            {analytics.knowledgeStrata.weeks[hoveredStrataWeek].startDate} 起一周
                          </strong>
                          {analytics.knowledgeStrata.projects.map((p) => {
                            const v =
                              analytics.knowledgeStrata.weeks[hoveredStrataWeek].byProject[p] ?? 0;
                            return v > 0 ? (
                              <span key={p}>
                                {p}: {v}
                              </span>
                            ) : null;
                          })}
                        </>
                      ) : (
                        <span className="vp-meta">
                          悬停任意周地层查看各项目目录沉积明细
                        </span>
                      )}
                    </div>

                    <div className="vp-strata-legend">
                      {strataGeometry.layers.map((layer) => (
                        <span key={layer.project} className="vp-strata-legend-item">
                          <i style={{ background: layer.color }} />
                          <span>{layer.project}</span>
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
