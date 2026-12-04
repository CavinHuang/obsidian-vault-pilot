import type { HeroBannerPreset } from "../settings/types";
import clearTide from "./artwork/clear-tide.webp";
import clearTideHero from "./artwork/clear-tide.hero.webp";
import clearTidePreview from "./artwork/clear-tide.thumb.webp";
import narutoClearSky from "./artwork/naruto-clear-sky.webp";
import narutoClearSkyHero from "./artwork/naruto-clear-sky.hero.webp";
import narutoClearSkyPreview from "./artwork/naruto-clear-sky.thumb.webp";
import shinchanSpring from "./artwork/shinchan-spring.webp";
import shinchanSpringHero from "./artwork/shinchan-spring.hero.webp";
import shinchanSpringPreview from "./artwork/shinchan-spring.thumb.webp";
import bambooAfterRain from "./artwork/bamboo-after-rain.webp";
import bambooAfterRainHero from "./artwork/bamboo-after-rain.hero.webp";
import bambooAfterRainPreview from "./artwork/bamboo-after-rain.thumb.webp";
import alpineSnowline from "./artwork/alpine-snowline.webp";
import alpineSnowlineHero from "./artwork/alpine-snowline.hero.webp";
import alpineSnowlinePreview from "./artwork/alpine-snowline.thumb.webp";
import moonlitBay from "./artwork/moonlit-bay.webp";
import moonlitBayHero from "./artwork/moonlit-bay.hero.webp";
import moonlitBayPreview from "./artwork/moonlit-bay.thumb.webp";

interface ArtworkImage {
  url: string;
  previewUrl?: string;
}

interface BuiltInArtwork {
  id: string;
  label: string;
  timeSlot?: HeroBannerPreset["timeSlot"];
  heroUrl: string;
  wallpaperUrl: string;
  previewUrl: string;
}

const artwork: BuiltInArtwork[] = [
  {
    id: "clear-tide",
    label: "晴海浅滩",
    timeSlot: "afternoon",
    heroUrl: clearTideHero,
    wallpaperUrl: clearTide,
    previewUrl: clearTidePreview,
  },
  {
    id: "naruto-clear-sky",
    label: "火影 · 晴空屋顶",
    heroUrl: narutoClearSkyHero,
    wallpaperUrl: narutoClearSky,
    previewUrl: narutoClearSkyPreview,
  },
  {
    id: "shinchan-spring",
    label: "蜡笔小新 · 春日气球",
    heroUrl: shinchanSpringHero,
    wallpaperUrl: shinchanSpring,
    previewUrl: shinchanSpringPreview,
  },
  {
    id: "bamboo-after-rain",
    label: "雨后竹影",
    timeSlot: "morning",
    heroUrl: bambooAfterRainHero,
    wallpaperUrl: bambooAfterRain,
    previewUrl: bambooAfterRainPreview,
  },
  {
    id: "alpine-snowline",
    label: "雪线晴空",
    timeSlot: "evening",
    heroUrl: alpineSnowlineHero,
    wallpaperUrl: alpineSnowline,
    previewUrl: alpineSnowlinePreview,
  },
  {
    id: "moonlit-bay",
    label: "月下蓝湾",
    timeSlot: "night",
    heroUrl: moonlitBayHero,
    wallpaperUrl: moonlitBay,
    previewUrl: moonlitBayPreview,
  },
];

const artworkByPath = new Map<string, ArtworkImage>();
export const BUILT_IN_HERO_PRESETS: HeroBannerPreset[] = [];
for (const { id, label, timeSlot, heroUrl, wallpaperUrl, previewUrl } of artwork) {
  const path = `vaultpilot-artwork:${id}`;
  const wallpaperPath = `${path}/wallpaper`;
  artworkByPath.set(path, { url: heroUrl, previewUrl });
  artworkByPath.set(wallpaperPath, { url: wallpaperUrl });
  BUILT_IN_HERO_PRESETS.push({ id, label, timeSlot, path, wallpaperPath, position: "center 50%" });
}

const replacementPaths = new Map([
  ["vaultpilot-artwork:alpine-dawn", "vaultpilot-artwork:alpine-snowline"],
  ["vaultpilot-artwork:ink-ridges", "vaultpilot-artwork:bamboo-after-rain"],
  ["vaultpilot-artwork:desert-print", "vaultpilot-artwork:clear-tide"],
  ["vaultpilot-artwork:midnight-glass", "vaultpilot-artwork:moonlit-bay"],
]);

export function getBuiltInArtwork(path: string): ArtworkImage | undefined {
  return artworkByPath.get(path);
}

export function migrateBuiltInArtworkPath(path: string): string {
  return replacementPaths.get(path) ?? path;
}
