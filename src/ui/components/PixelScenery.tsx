import React, { useEffect, useRef, useState } from "react";
import { getBuiltInArtwork } from "../../assets/builtInArtwork";
import type VaultPilotPlugin from "../../main";
import type { PulseRidge85Data } from "../../core/TelemetryService";
import type {
  GlassBackdropSource,
  GlassMode,
  HeroFitMode,
  HeroHeightPreset,
  HeroMode,
  ReadingAccentPreset,
  ThemeRecipeId,
  VisualStyleId,
  WorkbenchWidthPreset,
} from "../../settings/types";
import { ACCENT_PRESET_PALETTE, THEME_RECIPES } from "../../settings/defaults";
import { VaultImagePickerModal } from "../ImagePickerModal";
import { Icon } from "./Icon";

function useIsDarkTheme(): boolean {
  const [dark, setDark] = useState<boolean>(() =>
    typeof document !== "undefined" && document.body.classList.contains("theme-dark")
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setDark(document.body.classList.contains("theme-dark"));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);

  return dark;
}

/* ============================================================================
   1. PixelLighthouseHero — 8-Bit Coastal Lighthouse Beacon (or Photo Mode)
   ============================================================================ */

export interface PixelLighthouseHeroProps {
  plugin: VaultPilotPlugin;
  heroMode?: HeroMode;
  bannerUrl?: string | null;
  bannerPosition?: string;
  compact?: boolean;
  heroHeight?: HeroHeightPreset;
  heroFitMode?: HeroFitMode;
  heroFocalY?: number;
  heroOverlayOpacity?: number;
  children?: React.ReactNode;
}

export const PixelLighthouseHero: React.FC<PixelLighthouseHeroProps> = ({
  plugin,
  heroMode,
  bannerUrl,
  bannerPosition,
  compact = false,
  heroHeight,
  heroFitMode,
  heroFocalY,
  heroOverlayOpacity,
  children,
}) => {
  const isDark = useIsDarkTheme();
  const [expandedFull, setExpandedFull] = useState(false);
  const rt = plugin.settings.readingTheme;
  const mode: HeroMode = heroMode ?? rt.heroMode ?? "pixel";
  const resolvedHeight: HeroHeightPreset =
    heroHeight ?? rt.heroHeight ?? (compact ? "compact" : "standard");
  const effectiveFit: HeroFitMode = expandedFull
    ? "natural"
    : heroFitMode ?? rt.heroFitMode ?? "cover";
  const focalY = typeof heroFocalY === "number" ? heroFocalY : rt.heroFocalY ?? 38;
  const overlayAlpha =
    typeof heroOverlayOpacity === "number" ? heroOverlayOpacity : rt.heroOverlayOpacity ?? 0.1;
  const showPhoto = mode === "photo" && Boolean(bannerUrl);

  if (mode === "minimal") {
    return (
      <section className="vp-hero-beacon is-minimal">
        {children && <div className="vp-hero-minimal-dock">{children}</div>}
      </section>
    );
  }

  // Palette adapts seamlessly between crisp daylight azure and midnight indigo
  const p = isDark
    ? {
        sky0: "#0d1328",
        sky1: "#141d3b",
        sky2: "#1d2952",
        sky3: "#28376b",
        sky4: "#364882",
        cloudA: "#3d4e87",
        cloudB: "#5064a3",
        farRidge: "#1b2647",
        sea0: "#17254a",
        sea1: "#1d315e",
        sea2: "#243d73",
        shimmer: "#7c8cff",
        cliffDark: "#1b2436",
        cliffMid: "#29364f",
        cliffGrass: "#2d5a52",
        pineDark: "#183b36",
        pineLight: "#25574f",
        towerWhite: "#dce3f5",
        towerShadow: "#a7b4d6",
        towerRed: "#d95b4b",
        towerRedDark: "#a83d31",
        beaconGlow: "#ffe28a",
        beaconRay: "rgba(255, 226, 138, 0.22)",
        star: "#dbe4ff",
        sail: "#e2e8f8",
        hull: "#b85c48",
      }
    : {
        sky0: "#82b4ec",
        sky1: "#9cc6f4",
        sky2: "#b7d7f8",
        sky3: "#d2e7fc",
        sky4: "#e8f3fe",
        cloudA: "#f4f9ff",
        cloudB: "#ffffff",
        farRidge: "#98b7dd",
        sea0: "#6396d4",
        sea1: "#74a6df",
        sea2: "#8ab8ea",
        shimmer: "#eef6ff",
        cliffDark: "#4e6275",
        cliffMid: "#697f94",
        cliffGrass: "#589c78",
        pineDark: "#2f6b54",
        pineLight: "#45876b",
        towerWhite: "#f8fafc",
        towerShadow: "#d5dfeb",
        towerRed: "#d95343",
        towerRedDark: "#b53f31",
        beaconGlow: "#fff1a8",
        beaconRay: "rgba(255, 241, 168, 0.34)",
        star: "#ffffff",
        sail: "#ffffff",
        hull: "#c25943",
      };

  const stars: [number, number][] = [
    [18, 8],
    [42, 13],
    [61, 6],
    [112, 9],
    [146, 5],
    [172, 14],
    [204, 7],
    [238, 12],
    [270, 6],
    [296, 15],
    [310, 9],
  ];

  return (
    <section
      className={`vp-hero-beacon is-h-${resolvedHeight} ${
        resolvedHeight === "compact" ? "is-compact" : ""
      } ${showPhoto ? `is-photo is-fit-${effectiveFit}` : "is-pixel"}`}
    >
      {showPhoto ? (
        effectiveFit === "natural" ? (
          <div className="vp-hero-photo-natural-wrap">
            <div
              className="vp-hero-photo-blur-bg"
              style={{ backgroundImage: `url("${bannerUrl}")` }}
              aria-hidden="true"
            />
            <img
              className="vp-hero-photo-natural-img"
              src={bannerUrl!}
              alt="Workbench Hero"
            />
            <div
              className="vp-hero-photo-scrim"
              style={{ opacity: overlayAlpha }}
              aria-hidden="true"
            />
          </div>
        ) : effectiveFit === "contain-blur" ? (
          <div className="vp-hero-photo-frame is-fit-contain-blur" aria-hidden="true">
            <div
              className="vp-hero-photo-blur-bg"
              style={{ backgroundImage: `url("${bannerUrl}")` }}
            />
            <img
              className="vp-hero-photo-contain-img"
              src={bannerUrl!}
              alt="Workbench Hero"
            />
            <div
              className="vp-hero-photo-scrim"
              style={{ opacity: overlayAlpha }}
            />
          </div>
        ) : (
          <div className="vp-hero-photo-frame is-fit-cover" aria-hidden="true">
            <div
              className="vp-hero-photo-layer"
              style={{
                backgroundImage: `url("${bannerUrl}")`,
                backgroundPosition: bannerPosition || `center ${focalY}%`,
              }}
            />
            <div
              className="vp-hero-photo-scrim"
              style={{ opacity: overlayAlpha }}
            />
          </div>
        )
      ) : (
        <svg
          className="vp-hero-beacon-art"
          viewBox="0 0 320 82"
          preserveAspectRatio="xMidYMid slice"
          shapeRendering="crispEdges"
          aria-hidden="true"
        >
          {/* Sky bands */}
          <rect x="0" y="0" width="320" height="14" fill={p.sky0} />
          <rect x="0" y="14" width="320" height="12" fill={p.sky1} />
          <rect x="0" y="26" width="320" height="11" fill={p.sky2} />
          <rect x="0" y="37" width="320" height="10" fill={p.sky3} />
          <rect x="0" y="47" width="320" height="7" fill={p.sky4} />

          {/* Night stars & crescent moon (Dark mode) */}
          {isDark && (
            <>
              {stars.map(([sx, sy], i) => (
                <rect
                  key={i}
                  x={sx}
                  y={sy}
                  width={i % 3 === 0 ? 2 : 1}
                  height={i % 3 === 0 ? 2 : 1}
                  fill={p.star}
                  opacity={i % 2 === 0 ? 0.9 : 0.55}
                />
              ))}
              {/* Crescent pixel moon */}
              <rect x="268" y="10" width="8" height="8" fill="#fcefb4" />
              <rect x="266" y="12" width="12" height="4" fill="#fcefb4" />
              <rect x="270" y="8" width="4" height="12" fill="#fcefb4" />
              <rect x="272" y="10" width="6" height="6" fill={p.sky0} />
              <rect x="274" y="12" width="4" height="4" fill={p.sky0} />
            </>
          )}

          {/* Pixel clouds */}
          <g opacity={isDark ? 0.55 : 0.92}>
            <rect x="18" y="18" width="26" height="4" fill={p.cloudA} />
            <rect x="22" y="14" width="16" height="4" fill={p.cloudB} />
            <rect x="26" y="12" width="8" height="2" fill={p.cloudB} />

            <rect x="136" y="13" width="34" height="5" fill={p.cloudA} />
            <rect x="142" y="9" width="20" height="4" fill={p.cloudB} />
            <rect x="148" y="7" width="10" height="2" fill={p.cloudB} />

            <rect x="218" y="21" width="38" height="4" fill={p.cloudA} />
            <rect x="226" y="17" width="22" height="4" fill={p.cloudB} />
            <rect x="232" y="15" width="10" height="2" fill={p.cloudB} />
          </g>

          {/* Warm beacon light rays sweeping right & left */}
          <polygon points="82,25 180,14 180,31" fill={p.beaconRay} />
          <polygon points="72,25 8,17 8,30" fill={p.beaconRay} />

          {/* Distant coastal mountain silhouette */}
          <rect x="116" y="47" width="52" height="7" fill={p.farRidge} />
          <rect x="124" y="43" width="34" height="4" fill={p.farRidge} />
          <rect x="132" y="40" width="16" height="3" fill={p.farRidge} />
          <rect x="192" y="48" width="70" height="6" fill={p.farRidge} />
          <rect x="206" y="44" width="40" height="4" fill={p.farRidge} />
          <rect x="218" y="41" width="18" height="3" fill={p.farRidge} />

          {/* Pixel ocean bands */}
          <rect x="0" y="54" width="320" height="9" fill={p.sea0} />
          <rect x="0" y="63" width="320" height="9" fill={p.sea1} />
          <rect x="0" y="72" width="320" height="10" fill={p.sea2} />

          {/* Ocean shimmer highlights */}
          <g fill={p.shimmer} opacity={isDark ? 0.45 : 0.72}>
            <rect x="126" y="57" width="12" height="1" />
            <rect x="158" y="60" width="18" height="1" />
            <rect x="204" y="58" width="14" height="1" />
            <rect x="256" y="61" width="20" height="1" />
            <rect x="140" y="67" width="16" height="1" />
            <rect x="234" y="68" width="22" height="1" />
            <rect x="284" y="65" width="14" height="1" />
            <rect x="176" y="74" width="20" height="1" />
          </g>

          {/* Distant sailboat on right sea */}
          <g>
            <rect x="234" y="47" width="1" height="8" fill={p.towerShadow} />
            <rect x="235" y="48" width="3" height="2" fill={p.sail} />
            <rect x="235" y="50" width="5" height="2" fill={p.sail} />
            <rect x="235" y="52" width="6" height="2" fill={p.sail} />
            <rect x="231" y="55" width="11" height="2" fill={p.hull} />
            <rect x="232" y="57" width="9" height="1" fill={p.sea0} />
          </g>

          {/* Left rocky headland & meadow */}
          <rect x="0" y="56" width="114" height="26" fill={p.cliffDark} />
          <rect x="0" y="52" width="106" height="8" fill={p.cliffMid} />
          <rect x="18" y="48" width="78" height="6" fill={p.cliffMid} />
          <rect x="26" y="45" width="66" height="5" fill={p.cliffGrass} />
          <rect x="0" y="50" width="32" height="4" fill={p.cliffGrass} />
          <rect x="92" y="50" width="14" height="4" fill={p.cliffGrass} />

          {/* Coastal pixel pines */}
          <g>
            <rect x="36" y="43" width="2" height="4" fill={p.cliffDark} />
            <rect x="33" y="39" width="8" height="4" fill={p.pineDark} />
            <rect x="34" y="36" width="6" height="3" fill={p.pineLight} />
            <rect x="36" y="34" width="2" height="2" fill={p.pineLight} />

            <rect x="49" y="42" width="2" height="4" fill={p.cliffDark} />
            <rect x="45" y="37" width="10" height="5" fill={p.pineDark} />
            <rect x="47" y="33" width="6" height="4" fill={p.pineLight} />
            <rect x="49" y="31" width="2" height="2" fill={p.pineLight} />

            <rect x="93" y="47" width="2" height="4" fill={p.cliffDark} />
            <rect x="90" y="43" width="8" height="4" fill={p.pineDark} />
            <rect x="92" y="40" width="4" height="3" fill={p.pineLight} />
          </g>

          {/* Small keeper's cottage beside lighthouse */}
          <rect x="57" y="40" width="13" height="6" fill={p.towerWhite} />
          <rect x="56" y="38" width="15" height="2" fill={p.towerRed} />
          <rect x="58" y="36" width="11" height="2" fill={p.towerRedDark} />
          <rect x="61" y="42" width="3" height="3" fill={p.beaconGlow} />

          {/* Iconic Striped Pixel Lighthouse */}
          <g>
            {/* Base pedestal */}
            <rect x="70" y="43" width="14" height="3" fill={p.cliffDark} />
            {/* Alternating white/red tower bands */}
            <rect x="72" y="39" width="10" height="4" fill={p.towerWhite} />
            <rect x="80" y="39" width="2" height="4" fill={p.towerShadow} />
            <rect x="72" y="35" width="10" height="4" fill={p.towerRed} />
            <rect x="80" y="35" width="2" height="4" fill={p.towerRedDark} />
            <rect x="73" y="31" width="8" height="4" fill={p.towerWhite} />
            <rect x="79" y="31" width="2" height="4" fill={p.towerShadow} />
            <rect x="73" y="27" width="8" height="4" fill={p.towerRed} />
            <rect x="79" y="27" width="2" height="4" fill={p.towerRedDark} />
            {/* Gallery balcony */}
            <rect x="71" y="25" width="12" height="2" fill={p.cliffDark} />
            {/* Glowing lantern room */}
            <rect x="74" y="21" width="6" height="4" fill={p.beaconGlow} />
            {/* Lantern dome */}
            <rect x="73" y="19" width="8" height="2" fill={p.towerRed} />
            <rect x="75" y="17" width="4" height="2" fill={p.towerRedDark} />
            <rect x="76" y="15" width="2" height="2" fill={p.cliffDark} />
          </g>
        </svg>
      )}

      {showPhoto && (
        <div className="vp-hero-micro-actions">
          <button
            type="button"
            className="vp-hero-micro-btn"
            onClick={() => setExpandedFull((v) => !v)}
            title={expandedFull ? "恢复设定的高度与展图模式" : "临时展开完整原图"}
          >
            <Icon name={expandedFull ? "minimize-2" : "maximize-2"} size={12} />
            <span>{expandedFull ? "收起" : "全图"}</span>
          </button>
          <button
            type="button"
            className="vp-hero-micro-btn"
            onClick={() => void plugin.cycleHeroBanner()}
            title="切换下一张 Hero 封面"
          >
            <Icon name="shuffle" size={12} />
            <span>换封面</span>
          </button>
        </div>
      )}

      {children && <div className="vp-hero-bottom-dock">{children}</div>}
    </section>
  );
};

/* ============================================================================
   2. PixelTomato — 8-Bit Crisp Pomodoro Tomato (done / active / empty)
   ============================================================================ */

export interface PixelTomatoProps {
  state: "done" | "active" | "empty";
  size?: number;
  title?: string;
}

export const PixelTomato: React.FC<PixelTomatoProps> = ({ state, size = 34, title }) => {
  const colors =
    state === "done"
      ? {
          outline: "#8f2419",
          body: "#e04b36",
          shade: "#c43523",
          highlight: "#ff9b87",
          leaf: "#37a354",
          leafDark: "#24733a",
        }
      : state === "active"
      ? {
          outline: "#a65919",
          body: "#f2a43b",
          shade: "#de752f",
          highlight: "#ffe099",
          leaf: "#6dbf4b",
          leafDark: "#458a2d",
        }
      : {
          outline: "var(--vp-hairline-strong, rgba(128,136,155,0.45))",
          body: "var(--vp-recessed, rgba(128,136,155,0.14))",
          shade: "var(--vp-recessed, rgba(128,136,155,0.14))",
          highlight: "transparent",
          leaf: "var(--vp-hairline-strong, rgba(128,136,155,0.4))",
          leafDark: "var(--vp-hairline-strong, rgba(128,136,155,0.4))",
        };

  return (
    <span
      className={`vp-pixel-tomato is-${state}`}
      title={title}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        shapeRendering="crispEdges"
        aria-hidden="true"
      >
        {/* Stem & pixel leaves */}
        <rect x="7" y="1" width="2" height="2" fill={colors.leafDark} />
        <rect x="4" y="3" width="3" height="1" fill={colors.leaf} />
        <rect x="9" y="3" width="3" height="1" fill={colors.leaf} />
        <rect x="6" y="3" width="4" height="2" fill={colors.leafDark} />
        <rect x="5" y="4" width="2" height="1" fill={colors.leaf} />
        <rect x="9" y="4" width="2" height="1" fill={colors.leaf} />

        {/* Tomato pixel silhouette outline */}
        <rect x="4" y="4" width="8" height="1" fill={colors.outline} />
        <rect x="3" y="5" width="10" height="1" fill={colors.outline} />
        <rect x="2" y="6" width="12" height="6" fill={colors.outline} />
        <rect x="3" y="12" width="10" height="2" fill={colors.outline} />
        <rect x="4" y="14" width="8" height="1" fill={colors.outline} />

        {/* Tomato inner fill */}
        <rect x="4" y="5" width="8" height="8" fill={colors.body} />
        <rect x="3" y="6" width="10" height="6" fill={colors.body} />
        <rect x="5" y="13" width="6" height="1" fill={colors.shade} />

        {/* Shading & specular pixel highlight */}
        <rect x="11" y="7" width="2" height="5" fill={colors.shade} />
        <rect x="9" y="12" width="3" height="1" fill={colors.shade} />
        {state !== "empty" && (
          <>
            <rect x="4" y="7" width="2" height="2" fill={colors.highlight} />
            <rect x="5" y="6" width="1" height="1" fill={colors.highlight} />
          </>
        )}
      </svg>
    </span>
  );
};

/* ============================================================================
   3. PixelMountainFooter — 85-Day Ridge + Peak Castle + Focus Sailboat + Style Popover
   ============================================================================ */

export interface PixelMountainFooterProps {
  plugin: VaultPilotPlugin;
  ridge: PulseRidge85Data;
  focusProgress: number;
  isBreak?: boolean;
  onStyleChanged?: () => void;
}

const STYLE_OPTIONS: { id: VisualStyleId; label: string; swatch: string }[] = [
  { id: "mist-azure", label: "清透云蓝", swatch: "#6b8be6" },
  { id: "warm-paper", label: "暖纸肌理", swatch: "#d99166" },
  { id: "pastel-aurora", label: "柔光极光", swatch: "#8e7be8" },
  { id: "midnight-indigo", label: "深空星夜", swatch: "#263366" },
];

export const PixelMountainFooter: React.FC<PixelMountainFooterProps> = ({
  plugin,
  ridge,
  focusProgress,
  isBreak = false,
  onStyleChanged,
}) => {
  const isDark = useIsDarkTheme();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const rt = plugin.settings.readingTheme;
  const activeStyle: VisualStyleId = rt.visualStyle || "mist-azure";
  const activeHeroMode: HeroMode = rt.heroMode || "pixel";
  const activeHeroHeight: HeroHeightPreset = rt.heroHeight || "standard";
  const activeHeroFit: HeroFitMode = rt.heroFitMode || "cover";
  const activeAccent: ReadingAccentPreset = rt.accent || "indigo";
  const activeGlass: GlassMode = rt.glassMode || "wallpaper-glass";
  const activeBackdrop: GlassBackdropSource = rt.glassBackdrop || "aurora";
  const activeWidth: WorkbenchWidthPreset = plugin.settings.workbenchWidth || "fluid";
  const wpBlurVal = typeof rt.wallpaperBlurPx === "number" ? rt.wallpaperBlurPx : 6;
  const wpOpacityVal = typeof rt.wallpaperOpacity === "number" ? rt.wallpaperOpacity : 0.85;

  const quickHeroThumbs = plugin.settings.heroPresets
    .map((p) => ({
      path: p.path,
      label: p.label,
      url: getBuiltInArtwork(p.path)?.previewUrl ?? plugin.resolveImageResourceUrl(p.path),
    }))
    .filter((x): x is { path: string; label: string; url: string } => Boolean(x.url));

  useEffect(() => {
    if (!popoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [popoverOpen]);

  const applyStyle = async (style: VisualStyleId) => {
    await plugin.setVisualStyle(style);
    onStyleChanged?.();
  };

  const applyHeroMode = async (mode: HeroMode) => {
    await plugin.setHeroMode(mode);
    onStyleChanged?.();
  };

  const applyAccent = async (accent: ReadingAccentPreset) => {
    plugin.settings.readingTheme.accent = accent;
    await plugin.saveSettings();
    plugin.applyReadingTheme();
    plugin.refreshOpenViews();
    onStyleChanged?.();
  };

  const applyGlass = async (glassMode: GlassMode, backdrop?: GlassBackdropSource) => {
    plugin.settings.readingTheme.glassMode = glassMode;
    if (backdrop) {
      plugin.settings.readingTheme.glassBackdrop = backdrop;
    }
    await plugin.saveSettings();
    plugin.applyReadingTheme();
    plugin.refreshOpenViews();
    onStyleChanged?.();
  };

  const applyRecipe = async (recipeId: ThemeRecipeId) => {
    await plugin.applyThemeRecipe(recipeId);
    onStyleChanged?.();
  };

  const applyHeroImage = async (path: string) => {
    plugin.settings.heroAutoByTime = false;
    plugin.settings.bannerImagePath = path;
    if (activeGlass === "wallpaper-glass") {
      plugin.settings.readingTheme.glassBackdrop = "hero";
      if (plugin.settings.readingTheme.heroMode === "photo") {
        plugin.settings.readingTheme.heroMode = "minimal";
      }
    } else {
      plugin.settings.readingTheme.heroMode = "photo";
    }
    await plugin.saveSettings();
    plugin.applyReadingTheme();
    plugin.refreshOpenViews();
    onStyleChanged?.();
  };

  const applyHeroHeight = async (h: HeroHeightPreset) => {
    plugin.settings.readingTheme.heroHeight = h;
    plugin.settings.heroCompact = h === "compact";
    await plugin.saveSettings();
    plugin.refreshOpenViews();
    onStyleChanged?.();
  };

  const applyHeroFit = async (fit: HeroFitMode) => {
    plugin.settings.readingTheme.heroFitMode = fit;
    await plugin.saveSettings();
    plugin.refreshOpenViews();
    onStyleChanged?.();
  };

  const applyWallpaperSlider = async (key: "wallpaperBlurPx" | "wallpaperOpacity", val: number) => {
    plugin.settings.readingTheme[key] = val;
    plugin.applyReadingTheme();
    await plugin.saveSettings();
    onStyleChanged?.();
  };

  const openHeroPicker = () => {
    new VaultImagePickerModal(plugin, {
      title: "选择或导入封面与背景图片",
      kind: "hero",
      currentPath: plugin.settings.bannerImagePath,
      onSelect: (p) => applyHeroImage(p),
    }).open();
  };

  const applyWidth = async (width: WorkbenchWidthPreset) => {
    plugin.settings.workbenchWidth = width;
    await plugin.saveSettings();
    plugin.refreshOpenViews();
    onStyleChanged?.();
  };

  const openPluginSettings = () => {
    const appAny = plugin.app as unknown as {
      setting?: {
        open?: () => void;
        openTabById?: (id: string) => void;
        containerEl?: HTMLElement;
      };
      commands?: { executeCommandById?: (id: string) => boolean };
    };
    appAny.setting?.open?.();
    if (!appAny.setting?.containerEl?.isConnected) {
      appAny.commands?.executeCommandById?.("app:open-settings");
    }
    window.setTimeout(() => {
      appAny.setting?.openTabById?.(plugin.manifest.id);
    }, 60);
  };

  // Build 85-column smoothed ridge profile (5-point triangular kernel + soft edge taper)
  const days = ridge?.days ?? [];
  const totalCols = 85;
  const svgW = 960;
  const svgH = 124;
  const seaY = 82;
  const maxPeakHeight = 30;
  const kernel = [0.12, 0.22, 0.32, 0.22, 0.12];

  const rawNorm = Array.from({ length: totalCols }, (_, i) => {
    const d = days[i];
    return d ? Math.max(0, Math.min(1, d.normalized)) : 0;
  });

  const colHeights = rawNorm.map((_, i) => {
    let smoothed = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = Math.max(0, Math.min(totalCols - 1, i + k));
      smoothed += rawNorm[idx] * kernel[k + 2];
    }
    const edgeTaper =
      i === 0 || i === totalCols - 1
        ? 0.48
        : i === 1 || i === totalCols - 2
        ? 0.74
        : 1;
    const boosted = Math.pow(smoothed, 0.72);
    const alpineContour =
      10 +
      Math.max(0, Math.sin(i * 0.13 + 0.4)) * 7 +
      Math.max(0, Math.cos(i * 0.24 - 0.6)) * 4.5 +
      Math.sin(i * 0.055) * 3;
    return Math.max(7, Math.min(44, Math.round((alpineContour + boosted * maxPeakHeight) * edgeTaper)));
  });

  const colRect = (i: number) => {
    const x = Math.floor((i * svgW) / totalCols);
    const nextX = Math.floor(((i + 1) * svgW) / totalCols);
    return { x, w: Math.max(1, nextX - x) };
  };

  // Broad distant alpine range behind the 85-day ridge for layered parallax depth
  const farCols = 48;
  const farRange = Array.from({ length: farCols }, (_, i) => {
    const x = Math.floor((i * svgW) / farCols);
    const nextX = Math.floor(((i + 1) * svgW) / farCols);
    const h = Math.round(
      14 +
        Math.max(0, Math.sin(i * 0.21 + 1.2)) * 12 +
        Math.max(0, Math.cos(i * 0.37)) * 7
    );
    return { x, w: Math.max(1, nextX - x), y: seaY - h, h };
  });

  // Locate true highest smoothed peak inside [8 .. totalCols - 9] for castle placement
  let peakIdx = 38;
  let peakH = -1;
  for (let i = 8; i <= totalCols - 9; i++) {
    if (colHeights[i] > peakH) {
      peakH = colHeights[i];
      peakIdx = i;
    }
  }
  const peakGeom = colRect(peakIdx);
  const peakTopY = seaY - colHeights[peakIdx];
  const castleX = peakGeom.x + Math.floor(peakGeom.w / 2) - 8;
  const castleY = Math.max(14, peakTopY - 15);

  // Decorative coastal foliage clusters along foothills (kept clear of castle & harbor pier)
  const foliageClusters = [
    { x: 64, warm: true },
    { x: 162, warm: false },
    { x: 268, warm: true },
    { x: 374, warm: false },
    { x: 486, warm: false },
    { x: 594, warm: true },
    { x: 696, warm: false },
  ].filter((item) => Math.abs(item.x - (castleX + 8)) > 46);

  // Sailboat & resting duck position along the center safe span [24% .. 76%]
  const clampedProgress = Math.min(
    0.92,
    Math.max(0.08, Number.isFinite(focusProgress) ? focusProgress : 0.08)
  );
  const normSpan = (clampedProgress - 0.08) / 0.84;
  const boatX = Math.round(svgW * 0.24 + normSpan * (svgW * 0.52));
  const boatY = seaY - 5;

  const pal = isDark
    ? {
        mistDot: "rgba(148, 173, 240, 0.16)",
        ridgeBack: "rgba(44, 58, 110, 0.62)",
        ridgeMid: "#364882",
        ridgeShade: "#29386a",
        ridgeTop: "#7c8cff",
        pineDark: "#1c4a42",
        pineLight: "#2e7365",
        foliageWarm: "#d96b52",
        foliageGold: "#eab308",
        castleWall: "#e2e8f8",
        castleShade: "#94a3d4",
        castleRoof: "#e06b58",
        castleFlag: "#ffd166",
        sea0: "#203363",
        sea1: "#18274d",
        sea2: "#111c3a",
        seaFoam: "#8da4ea",
        seaWave: "#6880c9",
        pierWood: "#785745",
        boatSail: "#eef2ff",
        boatSailShade: "#b8c5eb",
        boatHull: "#d96b52",
      }
    : {
        mistDot: "rgba(130, 160, 224, 0.22)",
        ridgeBack: "rgba(154, 179, 226, 0.56)",
        ridgeMid: "#7892cc",
        ridgeShade: "#637eb9",
        ridgeTop: "#5264d8",
        pineDark: "#2d6e56",
        pineLight: "#499173",
        foliageWarm: "#d96b48",
        foliageGold: "#e5a324",
        castleWall: "#f8fafc",
        castleShade: "#cbd5e1",
        castleRoof: "#d95b48",
        castleFlag: "#f59e0b",
        sea0: "#7ea9df",
        sea1: "#6a95ce",
        sea2: "#5781bb",
        seaFoam: "#e6f0ff",
        seaWave: "#cce0fc",
        pierWood: "#8c644d",
        boatSail: "#ffffff",
        boatSailShade: "#dbe6f7",
        boatHull: "#cf5c44",
      };

  const showScenery = plugin.settings.modules.pixelFooter !== false;

  return (
    <footer className="vp-pixel-footer" ref={popoverRef}>
      {/* Anchored Style Switcher Popover */}
      {popoverOpen && (
        <div className="vp-style-popover" role="dialog" aria-label="画风与外观设置">
          <div className="vp-style-popover-head">
            <span className="vp-style-popover-title">画风与工作台外观</span>
            <button
              type="button"
              className="vp-icon-btn"
              onClick={() => setPopoverOpen(false)}
              title="关闭"
            >
              <Icon name="x" size={13} />
            </button>
          </div>

          <div className="vp-style-popover-section">
            <span className="vp-meta">一键场景套装</span>
            <div className="vp-style-swatch-grid">
              {THEME_RECIPES.map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  className="vp-style-swatch-btn"
                  onClick={() => void applyRecipe(rec.id)}
                  title={rec.desc}
                >
                  <span
                    className="vp-style-swatch-dot"
                    style={{ background: rec.previewGradient }}
                  />
                  <span>{rec.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="vp-style-popover-section">
            <span className="vp-meta">主题画风</span>
            <div className="vp-style-swatch-grid">
              {STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`vp-style-swatch-btn ${activeStyle === opt.id ? "is-active" : ""}`}
                  onClick={() => void applyStyle(opt.id)}
                >
                  <span
                    className="vp-style-swatch-dot"
                    style={{ background: opt.swatch }}
                  />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="vp-style-popover-row">
            <span className="vp-meta">头图模式</span>
            <div className="vp-segmented">
              <button
                type="button"
                className={`vp-segmented-btn ${activeHeroMode === "minimal" ? "is-active" : ""}`}
                onClick={() => void applyHeroMode("minimal")}
              >
                极简顶栏
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${activeHeroMode === "pixel" ? "is-active" : ""}`}
                onClick={() => void applyHeroMode("pixel")}
              >
                像素灯塔
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${activeHeroMode === "photo" ? "is-active" : ""}`}
                onClick={() => void applyHeroMode("photo")}
              >
                配图画廊
              </button>
            </div>
          </div>

          {(activeHeroMode === "photo" ||
            (activeGlass === "wallpaper-glass" && activeBackdrop !== "aurora")) && (
            <div className="vp-style-popover-section">
              <div className="vp-style-popover-row">
                <span className="vp-meta">封面与背景配图</span>
                <button
                  type="button"
                  className="vp-btn vp-btn-xs"
                  onClick={openHeroPicker}
                >
                  <Icon name="image" size={11} />
                  <span>选图 / 导入</span>
                </button>
              </div>
              {quickHeroThumbs.length > 0 && (
                <div className="vp-popover-hero-strip">
                  {quickHeroThumbs.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      className={`vp-popover-hero-thumb ${
                        plugin.settings.bannerImagePath === item.path ? "is-active" : ""
                      }`}
                      onClick={() => void applyHeroImage(item.path)}
                      title={item.label}
                    >
                      <img src={item.url} alt={item.label} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeHeroMode === "photo" && (
            <div className="vp-style-popover-row">
              <span className="vp-meta">图片展开</span>
              <div className="vp-segmented">
                {(
                  [
                    ["cover", "宽幅铺满"],
                    ["natural", "原比例"],
                    ["contain-blur", "居中画框"],
                  ] as [HeroFitMode, string][]
                ).map(([fId, fLabel]) => (
                  <button
                    key={fId}
                    type="button"
                    className={`vp-segmented-btn ${activeHeroFit === fId ? "is-active" : ""}`}
                    onClick={() => void applyHeroFit(fId)}
                  >
                    {fLabel}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="vp-style-popover-row">
            <span className="vp-meta">头图高度</span>
            <div className="vp-segmented">
              {(
                [
                  ["compact", "紧凑"],
                  ["standard", "标准"],
                  ["tall", "宽阔"],
                ] as [HeroHeightPreset, string][]
              ).map(([hId, hLabel]) => (
                <button
                  key={hId}
                  type="button"
                  className={`vp-segmented-btn ${activeHeroHeight === hId ? "is-active" : ""}`}
                  onClick={() => void applyHeroHeight(hId)}
                >
                  {hLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="vp-style-popover-row">
            <span className="vp-meta">主强调色</span>
            <div className="vp-popover-accent-dots">
              {ACCENT_PRESET_PALETTE.filter((a) => a.id !== "theme" && a.id !== "minimal").map(
                (a) => {
                  const dotColor =
                    a.id === "custom" ? rt.customAccentColor || a.hex : a.hex;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className={`vp-popover-accent-dot ${
                        activeAccent === a.id ? "is-active" : ""
                      }`}
                      style={{ background: dotColor }}
                      onClick={() => void applyAccent(a.id)}
                      title={a.label}
                    />
                  );
                },
              )}
            </div>
          </div>

          <div className="vp-style-popover-section">
            <div className="vp-style-popover-row">
              <span className="vp-meta">背景与表面材质</span>
            </div>
            <div className="vp-segmented">
              <button
                type="button"
                className={`vp-segmented-btn ${activeGlass === "off" ? "is-active" : ""}`}
                onClick={() => void applyGlass("off")}
              >
                实色
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${
                  activeGlass === "wallpaper-glass" && activeBackdrop === "aurora"
                    ? "is-active"
                    : ""
                }`}
                onClick={() => void applyGlass("wallpaper-glass", "aurora")}
              >
                极光（无图）
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${
                  activeGlass === "wallpaper-glass" && activeBackdrop !== "aurora"
                    ? "is-active"
                    : ""
                }`}
                onClick={() => void applyGlass("wallpaper-glass", "hero")}
              >
                背景图
              </button>
            </div>
            {activeGlass === "wallpaper-glass" && activeBackdrop !== "aurora" && (
              <div className="vp-popover-sliders">
                <label className="vp-popover-slider-row">
                  <span>背景模糊 {wpBlurVal}px</span>
                  <input
                    type="range"
                    min={0}
                    max={36}
                    step={2}
                    value={wpBlurVal}
                    onChange={(e) => void applyWallpaperSlider("wallpaperBlurPx", Number(e.target.value))}
                  />
                </label>
                <label className="vp-popover-slider-row">
                  <span>壁纸显色 {Math.round(wpOpacityVal * 100)}%</span>
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={wpOpacityVal}
                    onChange={(e) => void applyWallpaperSlider("wallpaperOpacity", Number(e.target.value))}
                  />
                </label>
              </div>
            )}
          </div>

          <div className="vp-style-popover-row">
            <span className="vp-meta">页面宽度</span>
            <div className="vp-segmented">
              <button
                type="button"
                className={`vp-segmented-btn ${activeWidth === "fluid" ? "is-active" : ""}`}
                onClick={() => void applyWidth("fluid")}
              >
                满铺
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${activeWidth === "wide" ? "is-active" : ""}`}
                onClick={() => void applyWidth("wide")}
              >
                宽松
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${activeWidth === "centered" ? "is-active" : ""}`}
                onClick={() => void applyWidth("centered")}
              >
                居中
              </button>
            </div>
          </div>

          <button
            type="button"
            className="vp-popover-full-settings"
            onClick={() => {
              setPopoverOpen(false);
              openPluginSettings();
            }}
          >
            <span>打开完整主题、Hero 与背景壁纸设置</span>
            <Icon name="arrow-right" size={12} />
          </button>
        </div>
      )}

      {/* Top Navigation & Legend Bar */}
      <div className="vp-pixel-footer-bar">
        <span className="vp-pixel-footer-brand">
          <span className="vp-footer-brand-mark" aria-hidden="true" />
          <span>VaultPilot</span>
          <span className="vp-footer-brand-ver">2.0</span>
        </span>
        <span className="vp-pixel-footer-caption">
          {isBreak
            ? "山脊是最近 85 天的贡献 · 小鸭子在陪你休息"
            : "山脊是最近 85 天的贡献 · 帆船是这一段专注的进度"}
        </span>
        <div className="vp-footer-links">
          <button
            type="button"
            className="vp-footer-link-btn"
            onClick={() => void plugin.openMemoStreamView()}
          >
            速记
          </button>
          <button
            type="button"
            className="vp-footer-link-btn"
            onClick={() => void plugin.openTempoView()}
          >
            Tempo
          </button>
          <button
            type="button"
            className={`vp-footer-link-btn ${popoverOpen ? "is-active" : ""}`}
            onClick={() => setPopoverOpen((v) => !v)}
          >
            换画风
          </button>
          <button
            type="button"
            className="vp-footer-link-btn"
            onClick={openPluginSettings}
          >
            设置
          </button>
        </div>
      </div>

      {/* Data-Driven 85-Day Pixel Mountain & Focus Sailboat Sea */}
      {showScenery && (
        <svg
          className="vp-pixel-footer-svg"
          viewBox={`0 0 ${svgW} ${svgH}`}
          preserveAspectRatio="xMidYMax slice"
          shapeRendering="crispEdges"
          role="img"
          aria-label="最近 85 天贡献山脊与当前专注帆船进度"
        >
          {/* Subtle Pixel Dither Mist over Far Peaks (transparent sky, no opaque band) */}
          <g fill={pal.mistDot}>
            {Array.from({ length: 24 }, (_, idx) => (
              <rect
                key={`mist-${idx}`}
                x={idx * 40 + (idx % 2) * 14}
                y={34 + (idx % 4) * 5}
                width="3"
                height="2"
              />
            ))}
          </g>

          {/* Far Rolling Alpine Backdrop */}
          {farRange.map((seg, i) => (
            <rect
              key={`far-${i}`}
              x={seg.x}
              y={seg.y}
              width={seg.w}
              height={seg.h}
              fill={pal.ridgeBack}
            />
          ))}

          {/* Primary 85-day smoothed data-driven mountain ridge */}
          {colHeights.map((h, i) => {
            const { x, w } = colRect(i);
            const y = seaY - h;
            return (
              <g key={`fg-${i}`}>
                <rect x={x} y={y} width={w} height={h} fill={pal.ridgeMid} />
                {h > 16 && (
                  <rect
                    x={x + Math.floor(w / 2)}
                    y={y + 6}
                    width={Math.max(1, Math.ceil(w / 2))}
                    height={h - 6}
                    fill={pal.ridgeShade}
                  />
                )}
                <rect x={x} y={y} width={w} height={2} fill={pal.ridgeTop} />
              </g>
            );
          })}

          {/* Foothill Coastal Pixel Pines & Autumn Shrubs */}
          {foliageClusters.map((item) => (
            <g key={`foliage-${item.x}`} transform={`translate(${item.x}, ${seaY - 10})`}>
              <rect x="4" y="8" width="2" height="2" fill={pal.ridgeShade} />
              <rect
                x="1"
                y="5"
                width="8"
                height="3"
                fill={item.warm ? pal.foliageWarm : pal.pineDark}
              />
              <rect
                x="2"
                y="2"
                width="6"
                height="3"
                fill={item.warm ? pal.foliageGold : pal.pineLight}
              />
              <rect
                x="4"
                y="0"
                width="2"
                height="2"
                fill={item.warm ? pal.foliageGold : pal.pineLight}
              />

              <rect x="14" y="8" width="2" height="2" fill={pal.ridgeShade} />
              <rect x="11" y="5" width="8" height="3" fill={pal.pineDark} />
              <rect x="12" y="3" width="6" height="2" fill={pal.pineLight} />
              <rect x="14" y="1" width="2" height="2" fill={pal.pineLight} />
            </g>
          ))}

          {/* Pixel Castle perched atop the highest smoothed contribution peak */}
          <g transform={`translate(${castleX}, ${castleY})`}>
            <title>
              {ridge?.peakDate
                ? `近 85 天最高峰：${ridge.peakDate}（${ridge.peakScore} 分）`
                : "近 85 天贡献巅峰"}
            </title>
            {/* Main keep & battlements */}
            <rect x="2" y="6" width="12" height="9" fill={pal.castleWall} />
            <rect x="11" y="6" width="3" height="9" fill={pal.castleShade} />
            <rect x="1" y="4" width="3" height="2" fill={pal.castleWall} />
            <rect x="6" y="4" width="4" height="2" fill={pal.castleWall} />
            <rect x="12" y="4" width="3" height="2" fill={pal.castleShade} />
            {/* Central spire & pennant */}
            <rect x="5" y="2" width="6" height="3" fill={pal.castleRoof} />
            <rect x="7" y="0" width="1" height="3" fill={pal.castleShade} />
            <rect x="8" y="0" width="4" height="2" fill={pal.castleFlag} />
            {/* Warm lit castle windows */}
            <rect x="4" y="9" width="2" height="3" fill="#ffd166" />
            <rect x="9" y="9" width="2" height="3" fill="#ffd166" />
          </g>

          {/* Small Coastal Wooden Pier & Moored Skiffs near right shore */}
          <g transform={`translate(${svgW - 118}, ${seaY - 2})`}>
            <rect x="0" y="0" width="28" height="2" fill={pal.pierWood} />
            <rect x="4" y="2" width="2" height="4" fill={pal.pierWood} />
            <rect x="16" y="2" width="2" height="4" fill={pal.pierWood} />
            <rect x="34" y="1" width="12" height="3" fill={pal.boatHull} />
            <rect x="38" y="-3" width="1" height="4" fill={pal.castleShade} />
            <rect x="39" y="-3" width="4" height="2" fill={pal.boatSail} />
            <rect x="54" y="2" width="10" height="2" fill={pal.boatHull} />
          </g>

          {/* Layered 3-Band Pixel Ocean reaching bottom edge */}
          <rect x="0" y={seaY} width={svgW} height="12" fill={pal.sea0} />
          <rect x="0" y={seaY + 12} width={svgW} height="14" fill={pal.sea1} />
          <rect x="0" y={seaY + 26} width={svgW} height={svgH - (seaY + 26)} fill={pal.sea2} />

          {/* Crisp shoreline foam & ocean shimmer */}
          <g fill={pal.seaFoam} opacity={0.7}>
            <rect x="28" y={seaY} width="24" height="1" />
            <rect x="132" y={seaY} width="32" height="1" />
            <rect x="280" y={seaY} width="20" height="1" />
            <rect x="424" y={seaY} width="34" height="1" />
            <rect x="590" y={seaY} width="28" height="1" />
            <rect x="748" y={seaY} width="36" height="1" />
          </g>
          <g fill={pal.seaWave} opacity={0.55}>
            <rect x="64" y={seaY + 6} width="26" height="1" />
            <rect x="210" y={seaY + 9} width="34" height="1" />
            <rect x="368" y={seaY + 5} width="24" height="1" />
            <rect x="520" y={seaY + 10} width="32" height="1" />
            <rect x="690" y={seaY + 6} width="28" height="1" />
            <rect x="850" y={seaY + 8} width="30" height="1" />
            <rect x="140" y={seaY + 19} width="28" height="1" />
            <rect x="460" y={seaY + 20} width="36" height="1" />
            <rect x="740" y={seaY + 18} width="30" height="1" />
          </g>

          {/* Focus Progress Sailboat or Break Pixel Yellow Duck */}
          {isBreak ? (
            <g transform={`translate(${boatX}, ${boatY - 2})`}>
              <title>{`休息放松中 · 当前休息进度：${Math.round(clampedProgress * 100)}%`}</title>
              <rect x="9" y="0" width="5" height="1" fill="#b45309" />
              <rect x="8" y="1" width="6" height="5" fill="#facc15" />
              <rect x="9" y="1" width="4" height="1" fill="#fef08a" />
              <rect x="12" y="2" width="1" height="1" fill="#0f172a" />
              <rect x="14" y="3" width="3" height="2" fill="#f97316" />
              <rect x="1" y="5" width="3" height="2" fill="#fde047" />
              <rect x="3" y="6" width="11" height="5" fill="#facc15" />
              <rect x="2" y="7" width="12" height="3" fill="#eab308" />
              <rect x="5" y="7" width="6" height="3" fill="#fef9c3" />
              <rect x="2" y="11" width="12" height="1" fill="#a16207" opacity={0.45} />
              <rect x="-1" y="12" width="17" height="1" fill={pal.seaWave} opacity={0.9} />
              <rect x="-9" y="13" width="8" height="1" fill={pal.seaWave} opacity={0.6} />
            </g>
          ) : (
            <g transform={`translate(${boatX}, ${boatY - 4})`}>
              <title>{`当前专注进度：${Math.round(clampedProgress * 100)}%`}</title>
              <rect x="9" y="0" width="1" height="12" fill={pal.castleShade} />
              <rect x="10" y="0" width="4" height="2" fill={pal.castleFlag} />
              <rect x="10" y="3" width="4" height="2" fill={pal.boatSail} />
              <rect x="10" y="5" width="6" height="2" fill={pal.boatSail} />
              <rect x="10" y="7" width="8" height="3" fill={pal.boatSailShade} />
              <rect x="6" y="5" width="3" height="2" fill={pal.boatSailShade} />
              <rect x="4" y="7" width="5" height="3" fill={pal.boatSail} />
              <rect x="2" y="11" width="18" height="2" fill={pal.boatHull} />
              <rect x="4" y="13" width="14" height="2" fill={pal.boatHull} />
              <rect x="-10" y="14" width="10" height="1" fill={pal.seaWave} opacity={0.85} />
              <rect x="-18" y="15" width="7" height="1" fill={pal.seaWave} opacity={0.55} />
            </g>
          )}
        </svg>
      )}
    </footer>
  );
};
