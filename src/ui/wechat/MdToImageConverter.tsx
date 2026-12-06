import { domToCanvas } from "modern-screenshot";
import { Notice, sanitizeHTMLToDom, TFile } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BASE_INLINE_CSS,
  extractPlainArticleText,
  publishImagesToWeChatDraft,
  WECHAT_HIGHLIGHT_MAP,
  WECHAT_THEMES,
  WECHAT_THEME_ORDER,
  WeChatArticleMeta,
} from "../../features/WeChatFormatter";
import { WeChatMpAccount, WeChatOptions, WeChatThemeId } from "../../settings/types";
import { uiAction } from "../../utils/uiAction";
import { Icon } from "../components/Icon";

export interface MdToImageSettings {
  pageMode: "single" | "multi" | "hr";
  width: number;
  height: number;
  presetRatio: string;
  fontFamily: string;
  fontSize: number;
  backgroundType: "theme" | "color" | "gradient";
  backgroundColor: string;
  backgroundGradient: string;
  padding: number;
  borderRadius: number;
  themeId: WeChatThemeId;
}

export interface MdToImageConverterProps {
  activeFile: TFile | null;
  htmlContent: string;
  scopedCss: string;
  meta: WeChatArticleMeta;
  options: WeChatOptions;
  customCss: string;
  accounts: WeChatMpAccount[];
  activeAccountId: string;
  onSelectAccount: (accountId: string) => void;
  onRefresh: () => Promise<void>;
}

const STORAGE_KEY = "vp-md-to-image-saved-settings";

const DEFAULT_CONVERTER_SETTINGS: MdToImageSettings = {
  pageMode: "multi",
  width: 750,
  height: 1000,
  presetRatio: "xhs-3-4",
  fontFamily: "默认",
  fontSize: 16,
  backgroundType: "theme",
  backgroundColor: "#ffffff",
  backgroundGradient:
    "linear-gradient(135deg, rgba(242, 243, 245, 0.9) 0%, rgba(251, 191, 188, 0.6) 100%)",
  padding: 40,
  borderRadius: 16,
  themeId: "mason-green",
};

const RATIO_PRESETS: { id: string; label: string; width?: number; height?: number }[] = [
  { id: "xhs-3-4", label: "小红书 3:4", width: 750, height: 1000 },
  { id: "9-16", label: "故事 9:16", width: 1080, height: 1920 },
  { id: "1-1", label: "正方形 1:1", width: 1080, height: 1080 },
  { id: "4-3", label: "标准 4:3", width: 1024, height: 768 },
  { id: "16-9", label: "宽屏 16:9", width: 1920, height: 1080 },
  { id: "custom", label: "自定义" },
];

const GRADIENT_PRESETS = [
  {
    name: "柔粉霞",
    value: "linear-gradient(135deg, rgba(251, 191, 188, 0.9) 0%, rgba(254, 212, 164, 0.8) 100%)",
  },
  {
    name: "晨曦橘",
    value: "linear-gradient(135deg, rgba(254, 212, 164, 0.8) 0%, rgba(255, 246, 122, 0.8) 100%)",
  },
  {
    name: "青芽绿",
    value: "linear-gradient(135deg, rgba(255, 246, 122, 0.8) 0%, rgba(183, 237, 177, 0.8) 100%)",
  },
  {
    name: "晴空蓝",
    value: "linear-gradient(135deg, rgba(183, 237, 177, 0.8) 0%, rgba(186, 206, 253, 0.7) 100%)",
  },
  {
    name: "薰衣草",
    value: "linear-gradient(135deg, rgba(186, 206, 253, 0.7) 0%, rgba(216, 191, 216, 0.7) 100%)",
  },
  {
    name: "落樱白",
    value: "linear-gradient(135deg, rgba(242, 243, 245, 0.9) 0%, rgba(251, 191, 188, 0.6) 100%)",
  },
  {
    name: "极光灰",
    value: "linear-gradient(135deg, rgba(222, 224, 227, 0.8) 0%, rgba(242, 243, 245, 0.9) 100%)",
  },
];

const SOLID_COLORS: { color: string; label: string }[] = [
  { color: "rgba(255,255,255,0)", label: "透明" },
  { color: "rgb(251, 191, 188)", label: "浅红色" },
  { color: "rgba(254, 212, 164, 0.8)", label: "浅橙色" },
  { color: "rgba(255, 246, 122, 0.8)", label: "浅黄色" },
  { color: "rgba(183, 237, 177, 0.8)", label: "浅绿色" },
  { color: "rgba(186, 206, 253, 0.7)", label: "浅蓝色" },
  { color: "rgba(222, 224, 227, 0.8)", label: "中灰色" },
  { color: "rgb(247, 105, 100)", label: "红色" },
  { color: "rgb(255, 165, 61)", label: "橙色" },
  { color: "rgb(255, 233, 40)", label: "黄色" },
  { color: "rgb(98, 210, 86)", label: "绿色" },
  { color: "rgba(78, 131, 253, 0.55)", label: "蓝色" },
  { color: "rgba(147, 90, 246, 0.55)", label: "紫色" },
  { color: "rgb(187, 191, 196)", label: "灰色" },
  { color: "rgb(242, 243, 245)", label: "浅灰色" },
];

const ATOMIC_TAGS = new Set([
  "IMG",
  "SVG",
  "VIDEO",
  "CANVAS",
  "IFRAME",
  "HR",
  "INPUT",
  "BR",
  "OBJECT",
  "EMBED",
]);

interface ContentLeaf {
  node: Node;
  parent: Node;
  index: number;
  top: number;
  bottom: number;
  isText: boolean;
}

interface BoundaryPoint {
  node: Node;
  offset: number;
}

function formatFontFamily(font: string): string | undefined {
  if (!font || font === "默认") return undefined;
  const sys = new Set([
    "system-ui",
    "sans-serif",
    "serif",
    "monospace",
    "cursive",
    "fantasy",
    "inherit",
  ]);
  if (sys.has(font.toLowerCase())) return font;
  if ((font.startsWith('"') && font.endsWith('"')) || (font.startsWith("'") && font.endsWith("'"))) {
    return font;
  }
  return `"${font}"`;
}

function toHexColor(colorStr: string): string {
  if (!colorStr) return "#ffffff";
  if (colorStr.startsWith("#")) {
    if (colorStr.length === 4) {
      return `#${colorStr[1]}${colorStr[1]}${colorStr[2]}${colorStr[2]}${colorStr[3]}${colorStr[3]}`;
    }
    return colorStr.slice(0, 7);
  }
  if (colorStr.startsWith("rgb")) {
    const matches = colorStr.match(/\d+/g);
    if (matches && matches.length >= 3) {
      const hex = (v: string) => Math.min(255, parseInt(v, 10)).toString(16).padStart(2, "0");
      return `#${hex(matches[0])}${hex(matches[1])}${hex(matches[2])}`;
    }
  }
  return "#ffffff";
}

function findNearestLineBoundary(
  element: HTMLElement,
  targetY: number,
  offsetCalibration: number
): number {
  let bestSplit = targetY;
  let bestDistance = Infinity;

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let textNode: Text | null;
  while ((textNode = walker.nextNode() as Text | null)) {
    if (!textNode.textContent || !textNode.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(textNode);
    const rects = range.getClientRects();
    for (let r = 0; r < rects.length; r++) {
      const rect = rects[r];
      const lineTop = rect.top + offsetCalibration;
      const lineBottom = rect.bottom + offsetCalibration;
      if (lineBottom <= targetY) {
        const d = targetY - lineBottom;
        if (d < bestDistance) {
          bestDistance = d;
          bestSplit = lineBottom;
        }
      } else if (lineTop < targetY && lineBottom > targetY) {
        const d = targetY - lineTop;
        if (d < bestDistance) {
          bestDistance = d;
          bestSplit = lineTop;
        }
      }
    }
  }

  const descendants = element.querySelectorAll("*");
  for (let i = 0; i < descendants.length; i++) {
    const el = descendants[i] as HTMLElement;
    const rect = el.getBoundingClientRect();
    if (rect.height < 1) continue;
    const elTop = rect.top + offsetCalibration;
    const elBottom = rect.bottom + offsetCalibration;
    if (elBottom <= targetY) {
      const d = targetY - elBottom;
      if (d < bestDistance) {
        bestDistance = d;
        bestSplit = elBottom;
      }
    } else if (elTop < targetY && elBottom > targetY) {
      const d = targetY - elTop;
      if (d < bestDistance) {
        bestDistance = d;
        bestSplit = elTop;
      }
    }
  }

  return bestSplit;
}

function collectContentLeaves(container: HTMLElement, calibration: number): ContentLeaf[] {
  const leaves: ContentLeaf[] = [];
  const range = document.createRange();
  const walk = (parent: Node) => {
    const nodes = parent.childNodes;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node as Text;
        if (!text.textContent || !text.textContent.trim()) continue;
        range.selectNodeContents(text);
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        leaves.push({
          node,
          parent,
          index: i,
          top: rect.top + calibration,
          bottom: rect.bottom + calibration,
          isText: true,
        });
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        const tag = el.tagName.toUpperCase();
        if (ATOMIC_TAGS.has(tag)) {
          const rect = el.getBoundingClientRect();
          if (tag !== "BR" && rect.width === 0 && rect.height === 0) continue;
          leaves.push({
            node,
            parent,
            index: i,
            top: rect.top + calibration,
            bottom: rect.bottom + calibration,
            isText: false,
          });
        } else if (el.childNodes.length === 0) {
          const rect = el.getBoundingClientRect();
          if (rect.height > 0) {
            leaves.push({
              node,
              parent,
              index: i,
              top: rect.top + calibration,
              bottom: rect.bottom + calibration,
              isText: false,
            });
          }
        } else {
          walk(node);
        }
      }
    }
  };
  walk(container);
  return leaves;
}

function leafStartPoint(leaf: ContentLeaf): BoundaryPoint {
  return leaf.isText ? { node: leaf.node, offset: 0 } : { node: leaf.parent, offset: leaf.index };
}

function findTextBoundary(text: Text, y: number, calibration: number): BoundaryPoint {
  const len = text.length;
  const range = document.createRange();
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    range.setStart(text, 0);
    range.setEnd(text, mid + 1);
    const rect = range.getBoundingClientRect();
    if (rect.bottom + calibration > y) hi = mid;
    else lo = mid + 1;
  }
  if (lo > 0 && lo < len) {
    const prev = text.data.charCodeAt(lo - 1);
    const cur = text.data.charCodeAt(lo);
    if (prev >= 0xd800 && prev <= 0xdbff && cur >= 0xdc00 && cur <= 0xdfff) lo += 1;
  }
  return { node: text, offset: lo };
}

function indexOfChild(parent: Node, child: Node): number {
  for (let i = 0; i < parent.childNodes.length; i++) {
    if (parent.childNodes[i] === child) return i;
  }
  return 0;
}

function isFirstMeaningfulChild(parent: Node, child: Node): boolean {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node === child) return true;
    if (node.nodeType === Node.TEXT_NODE && !(node.textContent || "").trim()) continue;
    return false;
  }
  return false;
}

function hoistToBlockBoundary(container: HTMLElement, leaf: ContentLeaf): BoundaryPoint {
  let node: Node = leaf.node;
  while (node.parentNode) {
    const parent = node.parentNode;
    const point: BoundaryPoint = { node: parent, offset: indexOfChild(parent, node) };
    if (parent === container || !isFirstMeaningfulChild(parent, node)) return point;
    node = parent;
  }
  return leafStartPoint(leaf);
}

function findContentBoundary(
  container: HTMLElement,
  leaves: ContentLeaf[],
  y: number,
  calibration: number
): BoundaryPoint | null {
  for (const leaf of leaves) {
    if (leaf.bottom <= y) continue;
    if (leaf.isText) {
      const point = findTextBoundary(leaf.node as Text, y, calibration);
      return point.offset === 0 ? hoistToBlockBoundary(container, leaf) : point;
    }
    return hoistToBlockBoundary(container, leaf);
  }
  return null;
}

function sliceFragmentByLeaves(
  container: HTMLElement,
  leaves: ContentLeaf[],
  calibration: number,
  start: number,
  end: number
): DocumentFragment | null {
  if (end <= start || leaves.length === 0) return null;
  const foundStart = findContentBoundary(container, leaves, start, calibration);
  if (!foundStart && start > 0) return null;
  const startPoint = foundStart ?? leafStartPoint(leaves[0]);
  const endPoint = findContentBoundary(container, leaves, end, calibration);
  const range = document.createRange();
  range.setStart(startPoint.node, startPoint.offset);
  if (endPoint) range.setEnd(endPoint.node, endPoint.offset);
  else range.setEnd(container, container.childNodes.length);
  if (range.collapsed) return null;
  const frag = range.cloneContents();
  const hasContent = Boolean((frag.textContent || "").trim() || frag.querySelector("img,svg,hr"));
  return hasContent ? frag : null;
}

function normalizeBoundaries(offsets: number[], height: number): number[] {
  const boundaries: number[] = [];
  for (const offset of offsets) {
    const value = Math.max(0, Math.min(height, Math.round(offset)));
    if (boundaries.length === 0 || value > boundaries[boundaries.length - 1] + 1) {
      boundaries.push(value);
    }
  }
  if (boundaries.length === 0 || boundaries[0] !== 0) boundaries.unshift(0);
  const last = boundaries[boundaries.length - 1];
  if (height > last + 1) boundaries.push(height);
  else boundaries[boundaries.length - 1] = height;
  return boundaries;
}

function buildPageFragments(
  container: HTMLElement,
  calibration: number,
  offsets: number[],
  height: number
): DocumentFragment[] {
  const leaves = collectContentLeaves(container, calibration);
  const contentBottom = leaves.reduce((max, leaf) => Math.max(max, leaf.bottom), height);
  const boundaries = normalizeBoundaries(offsets, contentBottom);
  const pages: DocumentFragment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const frag = sliceFragmentByLeaves(
      container,
      leaves,
      calibration,
      boundaries[i],
      boundaries[i + 1]
    );
    if (frag) pages.push(frag);
  }
  return pages;
}

const SlicedPageBody: React.FC<{
  fragment: DocumentFragment | null;
  fallbackHtml: string;
  className: string;
  style: React.CSSProperties;
}> = ({ fragment, fallbackHtml, className, style }) => {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (fragment) {
      el.replaceChildren(fragment.cloneNode(true));
    } else if (fallbackHtml) {
      el.replaceChildren(sanitizeHTMLToDom(fallbackHtml));
    } else {
      el.empty();
    }
  }, [fragment, fallbackHtml]);
  return <section ref={ref} className={className} style={style} />;
};

/** NoteToMP 1:1 `贴图` (RedBook / MdToImageConverter) view with line-boundary slicing & floating settings drawer. */
export const MdToImageConverter: React.FC<MdToImageConverterProps> = ({
  activeFile,
  htmlContent,
  meta,
  options,
  customCss,
  accounts,
  activeAccountId,
  onSelectAccount,
  onRefresh,
}) => {
  const [instanceId] = useState(
    () => "vp-nmp-sticker-" + Math.random().toString(36).slice(2, 9)
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [settings, setSettings] = useState<MdToImageSettings>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_CONVERTER_SETTINGS, ...JSON.parse(saved) };
      }
    } catch {
      // ignore storage failure
    }
    return DEFAULT_CONVERTER_SETTINGS;
  });

  const updateSettings = useCallback((updates: Partial<MdToImageSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...updates };
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  }, []);

  const [widthInput, setWidthInput] = useState(settings.width.toString());
  const [heightInput, setHeightInput] = useState(settings.height.toString());

  useEffect(() => setWidthInput(settings.width.toString()), [settings.width]);
  useEffect(() => setHeightInput(settings.height.toString()), [settings.height]);

  const debounceRef = useRef<number | null>(null);
  const debouncedUpdate = useCallback(
    (updates: Partial<MdToImageSettings>) => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => updateSettings(updates), 420);
    },
    [updateSettings]
  );

  // Fonts enumeration (system presets + optional Chromium Local Font Access API)
  const [fontList, setFontList] = useState<string[]>([
    "默认",
    "system-ui",
    "PingFang SC",
    "Microsoft YaHei",
    "SimHei",
    "Kaiti",
    "Arial",
    "Georgia",
    "Courier New",
  ]);

  useEffect(() => {
    const w = window as unknown as { queryLocalFonts?: () => Promise<Array<{ family?: string }>> };
    if (typeof w.queryLocalFonts !== "function") return;
    navigator.permissions
      ?.query({ name: "local-fonts" as PermissionName })
      .then((status) => {
        if (status.state === "granted" && w.queryLocalFonts) {
          return w.queryLocalFonts().then((fonts) => {
            const unique = Array.from(
              new Set(
                fonts
                  .map((f) => f.family)
                  .filter((f): f is string => typeof f === "string" && f.trim().length > 0)
              )
            ).sort();
            if (unique.length > 0) setFontList(["默认", ...unique]);
          });
        }
      })
      .catch(() => {
        // ignore unsupported permission descriptor
      });
  }, []);

  // Build scoped CSS for selected card theme + highlight + baseCSS + customCSS
  const cardThemeCss = useMemo(() => {
    const theme = WECHAT_THEMES[settings.themeId] ?? WECHAT_THEMES["mason-green"];
    const hl = WECHAT_HIGHLIGHT_MAP[options.highlightTheme] ?? WECHAT_HIGHLIGHT_MAP.xcode;
    const rawBase = (options.baseCSS ?? "").trim();
    const baseRule = rawBase
      ? rawBase.includes("{")
        ? rawBase
        : `.vp-mp { ${rawBase} }`
      : "";
    const combined = [BASE_INLINE_CSS, hl.css, theme.css, baseRule, customCss || ""]
      .filter(Boolean)
      .join("\n\n");
    return combined.replace(/\.vp-mp(?![-\w])/g, `.${instanceId}`);
  }, [settings.themeId, options.highlightTheme, options.baseCSS, customCss, instanceId]);

  const previewAreaRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLElement | null>(null);
  const exportContainerRef = useRef<HTMLDivElement | null>(null);
  const styleActiveRef = useRef<HTMLStyleElement | null>(null);
  const styleHrRef = useRef<HTMLStyleElement | null>(null);

  const [contentHeight, setContentHeight] = useState(600);
  const [pageFragments, setPageFragments] = useState<DocumentFragment[]>([]);
  const [previewScale, setPreviewScale] = useState(0.5);
  const [scaleReady, setScaleReady] = useState(false);
  const [busyMode, setBusyMode] = useState<"" | "export" | "post">("");

  useEffect(() => {
    if (styleActiveRef.current) styleActiveRef.current.textContent = cardThemeCss;
    if (styleHrRef.current) {
      styleHrRef.current.textContent =
        settings.pageMode === "hr" ? `.${instanceId} hr { display: none !important; }` : "";
    }
  }, [cardThemeCss, settings.pageMode, instanceId]);

  const calculatePageOffsets = useCallback(() => {
    const outer = measureRef.current;
    if (!outer) return;

    const rootEl: HTMLElement =
      outer.children.length === 1 && outer.firstElementChild?.tagName === "SECTION"
        ? (outer.firstElementChild as HTMLElement)
        : outer;
    const children = Array.from(rootEl.children) as HTMLElement[];
    const viewportH = Math.max(80, settings.height - 2 * settings.padding);

    if (settings.pageMode !== "single") {
      rootEl.querySelectorAll("img").forEach((img) => {
        const rect = img.getBoundingClientRect();
        if (rect.height > viewportH) {
          img.setAttribute(
            "style",
            `max-height:${viewportH}px;max-width:100%;width:auto;height:auto;`
          );
        }
      });
    }

    const height = Math.max(rootEl.scrollHeight, 80);
    if (settings.pageMode === "single") {
      setPageFragments([]);
      setContentHeight(height);
      return;
    }

    let calibration = 0;
    for (const child of children) {
      const rect = child.getBoundingClientRect();
      if (rect.height > 0) {
        calibration = child.offsetTop - rect.top;
        break;
      }
    }

    if (settings.pageMode === "hr") {
      const hrOffsets: number[] = [0];
      for (let i = 0; i < children.length; i++) {
        if (children[i].tagName === "HR") {
          let nextIdx = i + 1;
          while (nextIdx < children.length && children[nextIdx].tagName === "HR") nextIdx++;
          if (nextIdx < children.length) {
            const nextTop = children[nextIdx].offsetTop;
            if (nextTop < height - 10 && !hrOffsets.includes(nextTop)) hrOffsets.push(nextTop);
          }
          i = nextIdx - 1;
        }
      }
      if (!hrOffsets.includes(height)) hrOffsets.push(height);
      hrOffsets.sort((a, b) => a - b);

      const finalOffsets: number[] = [];
      for (let k = 0; k < hrOffsets.length - 1; k++) {
        const segStart = hrOffsets[k];
        const segEnd = hrOffsets[k + 1];
        finalOffsets.push(segStart);
        let curTop = segStart;
        while (curTop < segEnd) {
          const pageEnd = curTop + viewportH;
          if (pageEnd >= segEnd) break;
          let splitPoint = pageEnd;
          let intersecting: HTMLElement | null = null;
          let found = false;
          for (const child of children) {
            const cTop = child.offsetTop;
            const cBot = cTop + child.offsetHeight;
            if (cBot <= curTop || cTop >= segEnd) continue;
            if (cTop < pageEnd && cBot > pageEnd) {
              found = true;
              intersecting = child;
              const isHead = /^H[1-6]$/i.test(child.tagName);
              const fits = child.offsetHeight <= viewportH;
              splitPoint = (isHead || fits) && cTop > curTop ? cTop : pageEnd;
              break;
            }
            if (cTop >= pageEnd) {
              splitPoint = cTop;
              found = true;
              break;
            }
          }
          if (!found) splitPoint = pageEnd;
          if (splitPoint === pageEnd && intersecting) {
            const refined = findNearestLineBoundary(intersecting, pageEnd, calibration);
            if (refined > curTop + 10 && refined < pageEnd) splitPoint = refined;
          }
          if (splitPoint <= curTop) splitPoint = curTop + viewportH;
          if (splitPoint >= segEnd) break;
          finalOffsets.push(splitPoint);
          curTop = splitPoint;
        }
      }
      setPageFragments(buildPageFragments(rootEl, calibration, finalOffsets, height));
      setContentHeight(height);
      return;
    }

    // Multi-page auto slicing
    const offsets: number[] = [0];
    let curTop = 0;
    while (curTop < height) {
      const pageEnd = curTop + viewportH;
      if (pageEnd >= height) break;
      let splitPoint = pageEnd;
      let intersecting: HTMLElement | null = null;
      let found = false;
      for (const child of children) {
        const cTop = child.offsetTop;
        const cBot = cTop + child.offsetHeight;
        if (cTop < pageEnd && cBot > pageEnd) {
          found = true;
          intersecting = child;
          const isHead = /^H[1-6]$/i.test(child.tagName);
          const fits = child.offsetHeight <= viewportH;
          splitPoint = (isHead || fits) && cTop > curTop ? cTop : pageEnd;
          break;
        }
        if (cTop >= pageEnd) {
          splitPoint = cTop;
          found = true;
          break;
        }
      }
      if (!found) splitPoint = pageEnd;
      if (splitPoint === pageEnd && intersecting) {
        const refined = findNearestLineBoundary(intersecting, pageEnd, calibration);
        if (refined > curTop + 10 && refined < pageEnd) splitPoint = refined;
      }
      if (splitPoint <= curTop) splitPoint = curTop + viewportH;
      offsets.push(splitPoint);
      curTop = splitPoint;
    }

    setPageFragments(buildPageFragments(rootEl, calibration, offsets, height));
    setContentHeight(height);
  }, [settings.pageMode, settings.height, settings.padding]);

  // Mount measured HTML cleanly & recompute pagination
  useEffect(() => {
    const container = measureRef.current;
    if (!container) return;
    if (htmlContent) {
      container.replaceChildren(sanitizeHTMLToDom(htmlContent));
    } else {
      container.empty();
    }
    const raf = window.requestAnimationFrame(() => calculatePageOffsets());
    const ro = new ResizeObserver(() => calculatePageOffsets());
    ro.observe(container);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [
    htmlContent,
    settings.width,
    settings.height,
    settings.padding,
    settings.fontSize,
    settings.fontFamily,
    settings.themeId,
    settings.pageMode,
    calculatePageOffsets,
  ]);

  // Responsive preview scaling inside right sidebar
  useEffect(() => {
    const area = previewAreaRef.current;
    if (!area) return;
    const updateScale = (areaW: number) => {
      const targetW = settings.width || 750;
      if (areaW > 60) {
        const s = Math.min(1, Math.max(0.18, (areaW - 44) / targetW));
        setPreviewScale(s);
        setScaleReady(true);
      }
    };
    const ro = new ResizeObserver((entries) => {
      if (entries[0]) updateScale(entries[0].contentRect.width);
    });
    ro.observe(area);
    updateScale(area.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, [settings.width]);

  const viewportWidth = Math.max(120, settings.width - 2 * settings.padding);
  const totalPages =
    settings.pageMode === "single" ? 1 : Math.max(1, pageFragments.length);
  const pageHeight =
    settings.pageMode === "single" ? contentHeight + 2 * settings.padding : settings.height;

  const getBackgroundStyle = (): React.CSSProperties => {
    if (settings.backgroundType === "theme") return {};
    if (settings.backgroundType === "gradient") {
      return { backgroundImage: settings.backgroundGradient };
    }
    return { backgroundColor: settings.backgroundColor };
  };

  const renderPage = (pageIdx: number, isExportTrack: boolean) => {
    const frag = settings.pageMode === "single" ? null : pageFragments[pageIdx] ?? null;
    const isSliced = settings.pageMode !== "single";
    return (
      <div
        key={pageIdx}
        className={`nmp-md2img-page-frame ${instanceId}`}
        style={{
          width: `${settings.width}px`,
          height: `${pageHeight}px`,
          borderRadius: `${settings.borderRadius}px`,
          padding: `${settings.padding}px`,
          ...getBackgroundStyle(),
        }}
      >
        {!isExportTrack && isSliced && (
          <div className="nmp-md2img-page-badge">
            Page {pageIdx + 1} / {totalPages}
          </div>
        )}
        <SlicedPageBody
          fragment={frag}
          fallbackHtml={!frag ? htmlContent : ""}
          className={`nmp-md2img-page-content ${
            isSliced ? "nmp-md2img-page-sliced" : ""
          } ${instanceId}`}
          style={{
            width: `${viewportWidth}px`,
            fontFamily: formatFontFamily(settings.fontFamily),
            fontSize: `${settings.fontSize}px`,
            lineHeight: 1.6,
          }}
        />
      </div>
    );
  };

  const captureAllCardImages = async (): Promise<
    Array<{ bytes: ArrayBuffer; dataUrl: string; filename: string; mime: string }>
  > => {
    const exportWrap = exportContainerRef.current;
    if (!exportWrap) return [];
    const frames = Array.from(
      exportWrap.querySelectorAll<HTMLElement>(".nmp-md2img-page-frame")
    );
    const out: Array<{ bytes: ArrayBuffer; dataUrl: string; filename: string; mime: string }> = [];
    const safeBase = (meta.title || activeFile?.basename || "note")
      .replace(/[\\/:*?"<>|]/g, "-")
      .trim();

    for (let i = 0; i < frames.length; i++) {
      await new Promise((r) => window.setTimeout(r, 60));
      const canvas = await domToCanvas(frames[i], {
        scale: 2,
        backgroundColor: null,
        font: false,
        features: { removeControlCharacter: true },
      });
      const dataUrl = canvas.toDataURL("image/png");
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      if (!blob) continue;
      out.push({
        bytes: await blob.arrayBuffer(),
        dataUrl,
        filename: `${safeBase}_${i + 1}.png`,
        mime: "image/png",
      });
    }
    return out;
  };

  const handleExportImages = uiAction(async () => {
    setBusyMode("export");
    try {
      const pages = await captureAllCardImages();
      if (!pages.length) throw new Error("未找到可导出的页面元素");
      for (const p of pages) {
        const link = document.createElement("a");
        link.download = p.filename;
        link.href = p.dataUrl;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      new Notice(`图片导出成功！已下载 ${pages.length} 张 PNG。`);
    } finally {
      setBusyMode("");
    }
  }, "导出图片失败");

  const handlePostImages = uiAction(async (withDescription: boolean) => {
    const activeAccount =
      accounts.find((a) => a.id === activeAccountId) ?? accounts[0] ?? null;
    if (!activeAccount) {
      new Notice("请先在设置中添加并选择一个公众号账号");
      return;
    }
    setBusyMode("post");
    try {
      const pages = await captureAllCardImages();
      if (!pages.length) throw new Error("未找到可发布的贴图卡片");
      const desc = withDescription ? extractPlainArticleText(htmlContent) : "";
      await publishImagesToWeChatDraft(
        activeAccount,
        {
          title: meta.title || activeFile?.basename || "未命名贴图",
          digest: desc,
          needOpenComment: meta.needOpenComment,
          onlyFansCanComment: meta.onlyFansCanComment,
        },
        pages.map((p) => ({ bytes: p.bytes, filename: p.filename, mime: p.mime }))
      );
      new Notice(
        withDescription
          ? "公众号发贴图（带描述）成功！已发布至草稿箱。"
          : "公众号发贴图成功！已发布至草稿箱。"
      );
    } finally {
      setBusyMode("");
    }
  }, "发布公众号贴图失败");

  const handleCopyText = uiAction(async () => {
    const text = extractPlainArticleText(htmlContent);
    if (!text) {
      new Notice("当前笔记内容为空");
      return;
    }
    await navigator.clipboard.writeText(text);
    new Notice("文案复制成功，快去小红书粘贴吧！");
  }, "复制文案失败");

  const scaledHeightPx = Math.max(
    180,
    Math.round(totalPages * pageHeight * previewScale + (totalPages - 1) * 24 * previewScale + 70)
  );

  return (
    <div className="nmp-md2img-container">
      <style ref={styleActiveRef} />
      <style ref={styleHrRef} />

      {/* Top Toolbar (NoteToMP MdToImageConverter.tsx 1:1) */}
      <div className="nmp-md2img-toolbar">
        <select
          className="nmp-select"
          aria-label="选择公众号"
          value={activeAccountId}
          onChange={(e) => onSelectAccount(e.target.value)}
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
          disabled={busyMode !== ""}
          onClick={() => handlePostImages(false)}
        >
          {busyMode === "post" ? "正在发布..." : "公众号发贴图"}
        </button>

        <button
          type="button"
          className="nmp-btn"
          disabled={busyMode !== ""}
          onClick={() => handlePostImages(true)}
        >
          {busyMode === "post" ? "正在发布..." : "公众号发贴图（带描述）"}
        </button>

        <button
          type="button"
          className="nmp-btn"
          disabled={busyMode !== ""}
          onClick={handleExportImages}
        >
          {busyMode === "export" ? "正在生成..." : "导出图片"}
        </button>

        <button type="button" className="nmp-btn" onClick={handleCopyText}>
          复制文案
        </button>

        <button
          type="button"
          className="nmp-btn"
          onClick={() => window.open("https://creator.xiaohongshu.com/", "_blank")}
        >
          去小红书
        </button>

        <button
          type="button"
          className="nmp-btn"
          onClick={uiAction(async () => {
            await onRefresh();
          }, "刷新失败")}
        >
          刷新
        </button>
      </div>

      {/* Main Content Area: Stage + Floating Gear + 340px Drawer */}
      <div className="nmp-md2img-main">
        {settingsOpen && (
          <div className="nmp-md2img-backdrop" onClick={() => setSettingsOpen(false)} />
        )}

        <button
          type="button"
          className="nmp-md2img-gear-btn"
          title="排版设置"
          onClick={() => setSettingsOpen((v) => !v)}
        >
          <Icon name="settings" size={18} />
        </button>

        <div ref={previewAreaRef} className="nmp-md2img-preview-area">
          {(!htmlContent || !scaleReady) && (
            <div className="nmp-md2img-loading">
              <span className="nmp-spinner" />
              <span>{!htmlContent ? "正在编译笔记内容..." : "正在计算排版布局..."}</span>
            </div>
          )}

          <div
            className="nmp-md2img-scale-shell"
            style={{ minHeight: `${scaledHeightPx}px` }}
          >
            <div className="nmp-md2img-size-title">
              尺寸 ({settings.width}px × {Math.round(pageHeight)}px)
            </div>
            <div
              className="nmp-md2img-scale-wrapper"
              style={{
                transform: `scale(${previewScale})`,
                opacity: htmlContent && scaleReady ? 1 : 0,
              }}
            >
              <div className="nmp-md2img-pages-list">
                {Array.from({ length: totalPages }).map((_, i) => renderPage(i, false))}
              </div>
            </div>
          </div>

          {/* Hidden exact-width measurement host */}
          <div className="nmp-md2img-measure-host">
            <section
              ref={measureRef}
              className={`${instanceId}`}
              style={{
                width: `${viewportWidth}px`,
                fontFamily: formatFontFamily(settings.fontFamily),
                fontSize: `${settings.fontSize}px`,
                lineHeight: 1.6,
              }}
            />
          </div>
        </div>

        {/* 340px Sliding Settings Drawer (NoteToMP ScreenShot04 / MdToImageConverter.tsx 1:1) */}
        <div
          className={`nmp-md2img-drawer ${settingsOpen ? "is-expanded" : "is-collapsed"}`}
        >
          <div className="nmp-md2img-drawer-head">
            <span className="nmp-md2img-section-title">排版布局设置</span>
            <button
              type="button"
              className="nmp-md2img-close-btn"
              title="收起"
              onClick={() => setSettingsOpen(false)}
            >
              <Icon name="x" size={16} />
            </button>
          </div>

          <div className="nmp-md2img-form-group">
            <label className="nmp-md2img-label">导出模式</label>
            <div className="nmp-md2img-toggle-group">
              {(
                [
                  ["single", "单张长图"],
                  ["multi", "多页切片"],
                  ["hr", "按分割线切片"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={`nmp-md2img-toggle-item ${
                    settings.pageMode === mode ? "is-active" : ""
                  }`}
                  onClick={() => updateSettings({ pageMode: mode })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="nmp-md2img-form-group">
            <label className="nmp-md2img-label">比例预设</label>
            <div className="nmp-md2img-preset-grid">
              {RATIO_PRESETS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`nmp-md2img-preset-item ${
                    settings.presetRatio === r.id ? "is-active" : ""
                  }`}
                  onClick={() => {
                    if (r.width && r.height) {
                      updateSettings({
                        presetRatio: r.id,
                        width: r.width,
                        height: r.height,
                      });
                    } else {
                      updateSettings({ presetRatio: "custom" });
                    }
                  }}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="nmp-md2img-double-row">
            <div className="nmp-md2img-form-group">
              <label className="nmp-md2img-label">宽度 (px)</label>
              <input
                type="number"
                className="nmp-md2img-input"
                value={widthInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setWidthInput(val);
                  const parsed = parseInt(val, 10);
                  if (!Number.isNaN(parsed) && parsed > 0) {
                    debouncedUpdate({ width: parsed, presetRatio: "custom" });
                  }
                }}
                onBlur={() => {
                  const clamped = Math.max(200, parseInt(widthInput, 10) || 200);
                  updateSettings({ width: clamped });
                  setWidthInput(String(clamped));
                }}
              />
            </div>

            <div className="nmp-md2img-form-group">
              <label className="nmp-md2img-label">页高度 (px)</label>
              <input
                type="number"
                className="nmp-md2img-input"
                disabled={settings.pageMode === "single"}
                value={heightInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setHeightInput(val);
                  const parsed = parseInt(val, 10);
                  if (!Number.isNaN(parsed) && parsed > 0) {
                    debouncedUpdate({ height: parsed, presetRatio: "custom" });
                  }
                }}
                onBlur={() => {
                  const clamped = Math.max(200, parseInt(heightInput, 10) || 200);
                  updateSettings({ height: clamped });
                  setHeightInput(String(clamped));
                }}
              />
              {settings.pageMode === "single" && (
                <span className="nmp-md2img-input-desc">长图模式下高度自适应</span>
              )}
            </div>
          </div>

          <div className="nmp-md2img-section-title">排版与主题</div>

          <div className="nmp-md2img-form-group">
            <label className="nmp-md2img-label">CSS 主题</label>
            <select
              className="nmp-md2img-input"
              value={settings.themeId}
              onChange={(e) => updateSettings({ themeId: e.target.value as WeChatThemeId })}
            >
              {WECHAT_THEME_ORDER.map((id) => (
                <option key={id} value={id}>
                  {WECHAT_THEMES[id].name}
                </option>
              ))}
            </select>
          </div>

          <div className="nmp-md2img-form-group">
            <label className="nmp-md2img-label">字体选择</label>
            <select
              className="nmp-md2img-input"
              value={fontList.includes(settings.fontFamily) ? settings.fontFamily : "默认"}
              onChange={(e) => updateSettings({ fontFamily: e.target.value })}
            >
              {fontList.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div className="nmp-md2img-form-group">
            <label className="nmp-md2img-label">手动输入字体</label>
            <input
              type="text"
              className="nmp-md2img-input"
              placeholder="自定义字体名称，如 Inter, Arial"
              value={settings.fontFamily}
              onChange={(e) => updateSettings({ fontFamily: e.target.value })}
            />
          </div>

          <div className="nmp-md2img-form-group">
            <div className="nmp-md2img-slider-head">
              <label className="nmp-md2img-label">字号大小</label>
              <span className="nmp-md2img-slider-val">{settings.fontSize}px</span>
            </div>
            <input
              type="range"
              min={12}
              max={40}
              step={1}
              value={settings.fontSize}
              onChange={(e) => updateSettings({ fontSize: Number(e.target.value) })}
            />
          </div>

          <div className="nmp-md2img-section-title">样式与背景</div>

          <div className="nmp-md2img-form-group">
            <label className="nmp-md2img-label">背景模式</label>
            <div className="nmp-md2img-toggle-group">
              {(
                [
                  ["theme", "主题默认"],
                  ["color", "纯色"],
                  ["gradient", "渐变"],
                ] as const
              ).map(([bgMode, label]) => (
                <button
                  key={bgMode}
                  type="button"
                  className={`nmp-md2img-toggle-item ${
                    settings.backgroundType === bgMode ? "is-active" : ""
                  }`}
                  onClick={() => updateSettings({ backgroundType: bgMode })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {settings.backgroundType === "color" && (
            <div className="nmp-md2img-form-group">
              <label className="nmp-md2img-label">纯色背景色</label>
              <div className="nmp-md2img-swatch-grid">
                {SOLID_COLORS.map((item) => {
                  const isTrans = item.color === "rgba(255,255,255,0)";
                  const active = settings.backgroundColor === item.color;
                  return (
                    <button
                      key={item.color}
                      type="button"
                      title={item.label}
                      className={`nmp-md2img-color-swatch ${active ? "is-active" : ""} ${
                        isTrans ? "is-checkerboard" : ""
                      }`}
                      style={isTrans ? undefined : { backgroundColor: item.color }}
                      onClick={() => updateSettings({ backgroundColor: item.color })}
                    />
                  );
                })}
                <label
                  className="nmp-md2img-color-swatch is-rainbow"
                  title="自定义颜色"
                >
                  <input
                    type="color"
                    className="nmp-hidden-input"
                    value={toHexColor(settings.backgroundColor)}
                    onChange={(e) => updateSettings({ backgroundColor: e.target.value })}
                  />
                </label>
              </div>
              <input
                type="text"
                className="nmp-md2img-input"
                value={settings.backgroundColor}
                onChange={(e) => updateSettings({ backgroundColor: e.target.value })}
                placeholder="十六进制或 rgb/rgba"
              />
            </div>
          )}

          {settings.backgroundType === "gradient" && (
            <div className="nmp-md2img-form-group">
              <label className="nmp-md2img-label">渐变背景选择</label>
              <div className="nmp-md2img-gradient-row">
                {GRADIENT_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    title={preset.name}
                    className={`nmp-md2img-gradient-btn ${
                      settings.backgroundGradient === preset.value ? "is-active" : ""
                    }`}
                    style={{ background: preset.value }}
                    onClick={() => updateSettings({ backgroundGradient: preset.value })}
                  />
                ))}
              </div>
              <input
                type="text"
                className="nmp-md2img-input"
                value={settings.backgroundGradient}
                onChange={(e) => updateSettings({ backgroundGradient: e.target.value })}
              />
            </div>
          )}

          <div className="nmp-md2img-form-group">
            <div className="nmp-md2img-slider-head">
              <label className="nmp-md2img-label">内边距 (Padding)</label>
              <span className="nmp-md2img-slider-val">{settings.padding}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={settings.padding}
              onChange={(e) => updateSettings({ padding: Number(e.target.value) })}
            />
          </div>

          <div className="nmp-md2img-form-group">
            <div className="nmp-md2img-slider-head">
              <label className="nmp-md2img-label">圆角大小</label>
              <span className="nmp-md2img-slider-val">{settings.borderRadius}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={50}
              step={1}
              value={settings.borderRadius}
              onChange={(e) => updateSettings({ borderRadius: Number(e.target.value) })}
            />
          </div>
        </div>
      </div>

      {/* Offscreen unscaled export host */}
      <div ref={exportContainerRef} className="nmp-md2img-offscreen-export">
        {Array.from({ length: totalPages }).map((_, i) => renderPage(i, true))}
      </div>
    </div>
  );
};
