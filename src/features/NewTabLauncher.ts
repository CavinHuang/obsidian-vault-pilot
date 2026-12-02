import { uiAction } from "../utils/uiAction";
import { sanitizeHTMLToDom, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import type VaultPilotPlugin from "../main";
import { getUniqueFilePath } from "../utils/paths";

interface CommandHost {
  commands?: {
    executeCommandById?: (id: string) => boolean;
  };
}

interface MountedNewTabStage {
  viewContentEl: HTMLElement | null;
  emptyStateEl: HTMLElement | null;
  hostEl: HTMLElement;
  stageEl: HTMLElement;
  canvasEl: HTMLCanvasElement;
  horizonEl: HTMLElement;
  resizeObserver: ResizeObserver | null;
  intersectionObserver: IntersectionObserver | null;
  intervalId: number | null;
  isVisible: boolean;
  isDark: boolean;
  angle: number;
  width: number;
  height: number;
  drawFrame: () => void;
  syncTheme: () => void;
  destroy: () => void;
}

const ASCII_RAMP_LIGHT = " .,:;+*?%#@";
const ASCII_RAMP_DARK = " .,:;+*#@";

function buildLightHorizonSvg(): string {
  return `
<svg viewBox="0 0 960 96" width="100%" height="100%" preserveAspectRatio="xMidYMax slice" shape-rendering="crispEdges" aria-hidden="true">
  <!-- Soft pastel sun & halo (right third) -->
  <rect x="748" y="12" width="18" height="18" fill="#fef3c7" opacity="0.45"/>
  <rect x="750" y="14" width="14" height="14" fill="#fde68a" opacity="0.72"/>
  <rect x="753" y="17" width="8" height="8" fill="#fffbeb" opacity="0.95"/>

  <!-- Distant pixel birds -->
  <rect x="168" y="20" width="2" height="1" fill="#64748b" opacity="0.5"/>
  <rect x="170" y="21" width="2" height="1" fill="#64748b" opacity="0.6"/>
  <rect x="172" y="20" width="2" height="1" fill="#64748b" opacity="0.5"/>
  <rect x="210" y="14" width="2" height="1" fill="#64748b" opacity="0.42"/>
  <rect x="212" y="15" width="2" height="1" fill="#64748b" opacity="0.52"/>
  <rect x="214" y="14" width="2" height="1" fill="#64748b" opacity="0.42"/>
  <rect x="598" y="22" width="2" height="1" fill="#64748b" opacity="0.42"/>
  <rect x="600" y="23" width="2" height="1" fill="#64748b" opacity="0.52"/>
  <rect x="602" y="22" width="2" height="1" fill="#64748b" opacity="0.42"/>

  <!-- Distant pale-cyan panoramic mountain ridge -->
  <path d="M0 64 H44 V58 H74 V52 H112 V46 H148 V52 H194 V59 H260 V54 H304 V48 H352 V44 H396 V49 H444 V56 H520 V52 H578 V46 H628 V42 H674 V47 H722 V55 H792 V49 H842 V44 H890 V49 H934 V56 H960 V70 H0 Z" fill="#cbdce9" opacity="0.62"/>

  <!-- Mid celadon ridge -->
  <path d="M0 70 H36 V64 H82 V59 H136 V63 H198 V67 H296 V61 H348 V57 H402 V62 H462 V68 H590 V62 H646 V58 H702 V63 H764 V68 H840 V61 H896 V57 H940 V63 H960 V74 H0 Z" fill="#a8c4da" opacity="0.55"/>

  <!-- Calm water plane -->
  <rect x="0" y="70" width="960" height="26" fill="#dce9f4" opacity="0.72"/>
  <rect x="0" y="70" width="960" height="2" fill="#b8d1e6" opacity="0.75"/>

  <!-- Water sun shimmer pixels -->
  <rect x="748" y="75" width="18" height="1" fill="#ffffff" opacity="0.82"/>
  <rect x="751" y="79" width="12" height="1" fill="#ffffff" opacity="0.68"/>
  <rect x="754" y="83" width="7" height="1" fill="#ffffff" opacity="0.52"/>
  <rect x="180" y="77" width="18" height="1" fill="#ffffff" opacity="0.42"/>
  <rect x="430" y="81" width="22" height="1" fill="#ffffff" opacity="0.38"/>

  <!-- Small pixel sailboat (left-center) -->
  <rect x="330" y="59" width="1" height="12" fill="#6b5642"/>
  <path d="M331 60 H336 V63 H340 V67 H331 Z" fill="#5264d8" opacity="0.75"/>
  <rect x="322" y="71" width="20" height="2" fill="#7c5f46"/>
  <rect x="324" y="73" width="16" height="2" fill="#5e4633"/>
  <rect x="325" y="76" width="14" height="1" fill="#8ca8c2" opacity="0.45"/>

  <!-- Left reed bank -->
  <rect x="0" y="84" width="92" height="12" fill="#8aa995" opacity="0.65"/>
  <rect x="0" y="89" width="114" height="7" fill="#6b8f77" opacity="0.72"/>
  <rect x="18" y="70" width="1" height="16" fill="#557a62"/>
  <rect x="17" y="68" width="3" height="4" fill="#6f5842"/>
  <rect x="28" y="73" width="1" height="13" fill="#658c73"/>
  <rect x="38" y="66" width="1" height="20" fill="#4f735c"/>
  <rect x="37" y="64" width="3" height="4" fill="#7a6048"/>
  <rect x="52" y="72" width="1" height="14" fill="#658c73"/>
  <rect x="68" y="76" width="1" height="10" fill="#557a62"/>

  <!-- Right wooden pier -->
  <rect x="784" y="81" width="176" height="3" fill="#9e8266"/>
  <rect x="784" y="84" width="176" height="2" fill="#7d644c"/>
  <rect x="794" y="86" width="3" height="10" fill="#6a533e"/>
  <rect x="836" y="86" width="3" height="10" fill="#6a533e"/>
  <rect x="880" y="86" width="3" height="10" fill="#6a533e"/>
  <rect x="924" y="86" width="3" height="10" fill="#6a533e"/>
  <rect x="792" y="76" width="2" height="5" fill="#8c7157"/>
  <rect x="834" y="76" width="2" height="5" fill="#8c7157"/>
  <rect x="878" y="76" width="2" height="5" fill="#8c7157"/>
  <rect x="922" y="76" width="2" height="5" fill="#8c7157"/>
  <rect x="792" y="77" width="168" height="1" fill="#a88c6f" opacity="0.85"/>
  <rect x="904" y="70" width="1" height="18" fill="#4f735c"/>
  <rect x="903" y="68" width="3" height="3" fill="#6f5842"/>
  <rect x="942" y="72" width="1" height="16" fill="#4f735c"/>
</svg>`;
}

function buildDarkHorizonSvg(): string {
  return `
<svg viewBox="0 0 960 96" width="100%" height="100%" preserveAspectRatio="xMidYMax slice" shape-rendering="crispEdges" aria-hidden="true">
  <!-- Twinkling pixel stars across panoramic sky -->
  <rect x="38" y="14" width="2" height="2" fill="#cbd5f5" opacity="0.65"/>
  <rect x="112" y="22" width="2" height="2" fill="#93c5fd" opacity="0.6"/>
  <rect x="204" y="10" width="2" height="2" fill="#e0e7ff" opacity="0.75"/>
  <rect x="318" y="18" width="2" height="2" fill="#a5b4fc" opacity="0.6"/>
  <rect x="442" y="12" width="2" height="2" fill="#c4b5fd" opacity="0.55"/>
  <rect x="564" y="20" width="2" height="2" fill="#e0e7ff" opacity="0.7"/>
  <rect x="658" y="11" width="2" height="2" fill="#93c5fd" opacity="0.65"/>
  <rect x="866" y="14" width="2" height="2" fill="#93c5fd" opacity="0.7"/>
  <rect x="918" y="26" width="2" height="2" fill="#cbd5f5" opacity="0.55"/>

  <!-- Astrolabe arc & glowing moon (right-center) -->
  <rect x="740" y="20" width="2" height="1" fill="#7c8cff" opacity="0.4"/>
  <rect x="745" y="13" width="3" height="1" fill="#7c8cff" opacity="0.45"/>
  <rect x="753" y="8" width="4" height="1" fill="#7c8cff" opacity="0.5"/>
  <rect x="765" y="7" width="5" height="1" fill="#7c8cff" opacity="0.48"/>
  <rect x="777" y="10" width="3" height="1" fill="#7c8cff" opacity="0.45"/>
  <rect x="784" y="15" width="2" height="2" fill="#7c8cff" opacity="0.4"/>
  <rect x="756" y="12" width="18" height="18" fill="#7c8cff" opacity="0.18"/>
  <rect x="759" y="15" width="12" height="12" fill="#c7d2fe" opacity="0.88"/>
  <rect x="761" y="17" width="8" height="8" fill="#eef2ff" opacity="0.96"/>
  <rect x="765" y="18" width="2" height="2" fill="#a5b4fc" opacity="0.5"/>

  <!-- Night clouds -->
  <path d="M58 34 H96 V31 H116 V34 H130 V37 H50 V35 H58 Z" fill="#1e2745" opacity="0.68"/>
  <path d="M398 28 H434 V25 H456 V28 H474 V31 H390 V29 H398 Z" fill="#232c4d" opacity="0.58"/>
  <path d="M824 34 H862 V31 H884 V34 H898 V37 H816 V35 H824 Z" fill="#1e2745" opacity="0.64"/>

  <!-- Panoramic distant midnight mountain ridge -->
  <path d="M0 70 H48 V63 H88 V57 H138 V62 H198 V67 H310 V60 H356 V53 H408 V59 H468 V66 H586 V60 H646 V54 H704 V61 H780 V58 H836 V63 H896 V67 H960 V96 H0 Z" fill="#171b30" opacity="0.92"/>

  <!-- Pixel castle silhouette on right ridge -->
  <rect x="734" y="42" width="8" height="26" fill="#252147"/>
  <rect x="737" y="36" width="2" height="6" fill="#2d2857"/>
  <rect x="742" y="50" width="18" height="18" fill="#1f1b3d"/>
  <rect x="745" y="46" width="4" height="4" fill="#252147"/>
  <rect x="753" y="46" width="4" height="4" fill="#252147"/>
  <rect x="760" y="38" width="10" height="30" fill="#29244f"/>
  <rect x="763" y="32" width="4" height="6" fill="#322c60"/>
  <rect x="764" y="28" width="2" height="4" fill="#7c8cff" opacity="0.78"/>
  <rect x="770" y="49" width="12" height="19" fill="#211d42"/>
  <rect x="782" y="44" width="6" height="24" fill="#29244f"/>
  <rect x="737" y="47" width="2" height="4" fill="#fbbf24" opacity="0.88"/>
  <rect x="764" y="43" width="2" height="4" fill="#fbbf24" opacity="0.92"/>
  <rect x="764" y="52" width="2" height="4" fill="#818cf8" opacity="0.85"/>
  <rect x="750" y="55" width="2" height="4" fill="#fbbf24" opacity="0.72"/>
  <rect x="784" y="50" width="2" height="3" fill="#93c5fd" opacity="0.8"/>

  <!-- Foreground midnight ground -->
  <path d="M0 76 H110 V73 H196 V77 H340 V80 H560 V77 H700 V73 H840 V76 H960 V96 H0 Z" fill="#111526"/>

  <!-- Glowing pixel crystal cluster (left-mid foreground) -->
  <rect x="132" y="61" width="5" height="18" fill="#38bdf8" opacity="0.22"/>
  <rect x="133" y="63" width="3" height="15" fill="#38bdf8" opacity="0.88"/>
  <rect x="134" y="60" width="1" height="3" fill="#e0f2fe"/>
  <rect x="128" y="68" width="4" height="11" fill="#7c8cff" opacity="0.82"/>
  <rect x="129" y="65" width="2" height="3" fill="#c7d2fe"/>
  <rect x="137" y="69" width="4" height="10" fill="#818cf8" opacity="0.78"/>
  <rect x="138" y="66" width="2" height="3" fill="#ddd6fe"/>

  <!-- Small crystal cluster right -->
  <rect x="858" y="68" width="3" height="10" fill="#7c8cff" opacity="0.75"/>
  <rect x="863" y="70" width="3" height="8" fill="#38bdf8" opacity="0.7"/>

  <!-- Pixel mage with glowing staff -->
  <rect x="274" y="70" width="7" height="9" fill="#312e81"/>
  <rect x="275" y="66" width="5" height="4" fill="#c7d2fe" opacity="0.85"/>
  <rect x="272" y="64" width="11" height="2" fill="#4338ca"/>
  <rect x="274" y="61" width="7" height="3" fill="#4338ca"/>
  <rect x="276" y="58" width="4" height="3" fill="#6366f1"/>
  <rect x="283" y="62" width="1" height="17" fill="#94a3b8"/>
  <rect x="282" y="59" width="3" height="3" fill="#38bdf8" opacity="0.38"/>
  <rect x="283" y="60" width="1" height="1" fill="#e0f2fe"/>
</svg>`;
}

export class NewTabLauncher {
  private mountedStages = new Set<MountedNewTabStage>();

  constructor(private plugin: VaultPilotPlugin) {}

  enhanceEmptyLeaves(): void {
    if (!this.plugin.settings.modules.newTabLauncher) {
      this.cleanup();
      return;
    }

    // Prune detached stages from closed leaves
    for (const stage of Array.from(this.mountedStages)) {
      if (!stage.hostEl.isConnected || !stage.stageEl.isConnected) {
        stage.destroy();
        this.mountedStages.delete(stage);
      }
    }

    const leaves = this.plugin.app.workspace.getLeavesOfType("empty");
    for (const leaf of leaves) {
      const container = leaf.view.containerEl;
      if (!container) continue;

      const host = container.querySelector(".empty-state-container") as HTMLElement | null;
      if (!host) continue;

      const viewContentEl = container.querySelector(".view-content") as HTMLElement | null;
      const emptyStateEl =
        (host.closest(".empty-state") as HTMLElement | null) ??
        (container.querySelector(".empty-state") as HTMLElement | null);

      // If already mounted on this host, ensure ancestor classes and sync theme (handles css-change cleanly)
      const existing = Array.from(this.mountedStages).find((s) => s.hostEl === host);
      if (existing) {
        viewContentEl?.classList.add("vp-empty-view-enhanced");
        emptyStateEl?.classList.add("vp-empty-state-enhanced");
        host.classList.add("vp-empty-enhanced");
        existing.syncTheme();
        continue;
      }

      viewContentEl?.classList.add("vp-empty-view-enhanced");
      emptyStateEl?.classList.add("vp-empty-state-enhanced");
      host.classList.add("vp-empty-enhanced");
      const mounted = this.mountStage(leaf, host, viewContentEl, emptyStateEl);
      this.mountedStages.add(mounted);
    }
  }

  private mountStage(
    leaf: WorkspaceLeaf,
    host: HTMLElement,
    viewContentEl: HTMLElement | null,
    emptyStateEl: HTMLElement | null
  ): MountedNewTabStage {
    // 每个 stage 跟随所属 leaf 的窗口，弹出页的计时器和可见性不能借用主窗口。
    const document = host.ownerDocument;
    const window = host.win;
    const stageEl = document.createElement("div");
    stageEl.className = "vp-nt-stage";

    // 1. Generative ASCII Canvas background
    const canvasEl = document.createElement("canvas");
    canvasEl.className = "vp-nt-ascii-canvas";
    canvasEl.setAttribute("aria-hidden", "true");
    stageEl.appendChild(canvasEl);

    // 2. Minimalist 4-row central hover menu
    const menuEl = document.createElement("div");
    menuEl.className = "vp-nt-menu";

    const actions: { icon: string; label: string; kbd?: string; run: () => void }[] = [
      {
        icon: "square-pen",
        label: "新建笔记",
        run: () =>
          this.runObsidianCommand("file-explorer:new-file", () => {
            uiAction(() => this.plugin.captureService.openOrCreateDailyNote(true))();
          }),
      },
      {
        icon: "layout-grid",
        label: "新建数据库",
        run: () => {
          uiAction(() => this.createNewBase(leaf))();
        },
      },
      {
        icon: "layout-panel-left",
        label: "新建白板",
        run: () => {
          uiAction(() => this.createNewCanvas(leaf))();
        },
      },
      {
        icon: "search",
        label: "打开文件",
        kbd: "Ctrl O",
        run: () =>
          this.runObsidianCommand("switcher:open", () => {
            this.plugin.openQuickCapture();
          }),
      },
    ];

    for (const act of actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vp-nt-action";

      const ic = document.createElement("span");
      ic.className = "vp-svg-icon";
      setIcon(ic, act.icon);

      const label = document.createElement("span");
      label.textContent = act.label;

      btn.append(ic, label);
      if (act.kbd) {
        const kbd = document.createElement("span");
        kbd.className = "vp-nt-kbd";
        kbd.textContent = act.kbd;
        btn.appendChild(kbd);
      }

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        act.run();
      });
      menuEl.appendChild(btn);
    }
    stageEl.appendChild(menuEl);

    // 3. Bottom full-width theme-aware pixel horizon SVG
    const horizonEl = document.createElement("div");
    horizonEl.className = "vp-nt-horizon";
    const initialDark = document.body.classList.contains("theme-dark");
    // SVG 字符串也必须经官方消毒器解析，避免直接 HTML 注入。
    horizonEl.replaceChildren(
      sanitizeHTMLToDom(initialDark ? buildDarkHorizonSvg() : buildLightHorizonSvg())
    );
    stageEl.appendChild(horizonEl);

    // 4. Low-key corner "知识脉冲" pill
    const cornerPill = document.createElement("button");
    cornerPill.type = "button";
    cornerPill.className = "vp-nt-corner-pill";
    const pillIc = document.createElement("span");
    pillIc.className = "vp-svg-icon";
    setIcon(pillIc, "activity");
    const pillLabel = document.createElement("span");
    pillLabel.textContent = "知识脉冲";
    cornerPill.append(pillIc, pillLabel);
    cornerPill.addEventListener("click", (e) => {
      e.stopPropagation();
      uiAction(() => this.plugin.openWorkbenchView("pulse"))();
    });
    stageEl.appendChild(cornerPill);

    host.prepend(stageEl);

    const state: MountedNewTabStage = {
      viewContentEl,
      emptyStateEl,
      hostEl: host,
      stageEl,
      canvasEl,
      horizonEl,
      resizeObserver: null,
      intersectionObserver: null,
      intervalId: null,
      isVisible: true,
      isDark: initialDark,
      angle: 0,
      width: 0,
      height: 0,
      drawFrame: () => {},
      syncTheme: () => {},
      destroy: () => {},
    };

    const syncCanvasSize = () => {
      const rect = stageEl.getBoundingClientRect();
      const w = Math.max(240, Math.round(rect.width));
      const h = Math.max(240, Math.round(rect.height));
      if (w === state.width && h === state.height) return;
      state.width = w;
      state.height = h;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvasEl.width = Math.round(w * dpr);
      canvasEl.height = Math.round(h * dpr);
      canvasEl.style.width = `${w}px`;
      canvasEl.style.height = `${h}px`;
      const ctx = canvasEl.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      state.drawFrame();
    };

    state.drawFrame = () => {
      const ctx = canvasEl.getContext("2d");
      if (!ctx || state.width <= 0 || state.height <= 0) return;

      const w = state.width;
      const h = state.height;
      ctx.clearRect(0, 0, w, h);

      if (state.isDark) {
        this.renderDarkMatrixCrystal(ctx, w, h, state.angle);
      } else {
        this.renderLightCobaltSphere(ctx, w, h, state.angle);
      }
    };

    state.syncTheme = () => {
      const nextDark = document.body.classList.contains("theme-dark");
      if (nextDark !== state.isDark) {
        state.isDark = nextDark;
        horizonEl.replaceChildren(
          sanitizeHTMLToDom(nextDark ? buildDarkHorizonSvg() : buildLightHorizonSvg())
        );
      }
      state.drawFrame();
    };

    if (typeof ResizeObserver !== "undefined") {
      state.resizeObserver = new ResizeObserver(() => syncCanvasSize());
      state.resizeObserver.observe(stageEl);
    }

    if (typeof IntersectionObserver !== "undefined") {
      state.intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          state.isVisible = Boolean(entry?.isIntersecting);
        },
        { threshold: 0.05 }
      );
      state.intersectionObserver.observe(stageEl);
    }

    syncCanvasSize();
    window.requestAnimationFrame(() => {
      if (stageEl.isConnected) syncCanvasSize();
    });

    // Gentle ~8fps rotation; pauses cleanly when document is hidden or tab is inactive
    state.intervalId = window.setInterval(() => {
      if (document.hidden || !state.isVisible || !stageEl.isConnected) return;
      state.angle = (state.angle + 0.045) % (Math.PI * 2);
      state.drawFrame();
    }, 125);

    const onVisibilityChange = () => {
      if (!document.hidden && state.isVisible) state.drawFrame();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    state.destroy = () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (state.intervalId !== null) {
        window.clearInterval(state.intervalId);
        state.intervalId = null;
      }
      if (state.resizeObserver) {
        state.resizeObserver.disconnect();
        state.resizeObserver = null;
      }
      if (state.intersectionObserver) {
        state.intersectionObserver.disconnect();
        state.intersectionObserver = null;
      }
      state.stageEl.remove();
      state.hostEl.classList.remove("vp-empty-enhanced");
      state.emptyStateEl?.classList.remove("vp-empty-state-enhanced");
      state.viewContentEl?.classList.remove("vp-empty-view-enhanced");
    };

    return state;
  }

  // Light theme: airy soft cobalt-blue shaded 3D ASCII sphere
  private renderLightCobaltSphere(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    angle: number
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.44;
    const radius = Math.min(w * 0.34, h * 0.34, 210);
    const cellW = 10;
    const cellH = 14;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Soft upper-left directional light
    const lx = -0.45;
    const ly = -0.52;
    const lz = 0.72;

    ctx.font = '500 11px "JetBrains Mono", "Cascadia Code", Consolas, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const cols = Math.ceil((radius * 2) / cellW) + 2;
    const rows = Math.ceil((radius * 2) / cellH) + 2;
    const startX = cx - (cols * cellW) / 2;
    const startY = cy - (rows * cellH) / 2;

    for (let r = 0; r < rows; r++) {
      const py = startY + r * cellH;
      const ny = (py - cy) / radius;
      if (ny * ny >= 1) continue;

      for (let c = 0; c < cols; c++) {
        const px = startX + c * cellW;
        const nx = (px - cx) / radius;
        const d2 = nx * nx + ny * ny;
        if (d2 >= 1) continue;

        const nz = Math.sqrt(1 - d2);
        // Rotate longitude gently for living surface texture
        const rx = nx * cosA + nz * sinA;
        const rz = -nx * sinA + nz * cosA;
        const ripple = 0.08 * Math.sin(rx * 7.5 + ny * 3.0) + 0.05 * Math.cos(rz * 6.0);

        const dot = Math.max(0, nx * lx + ny * ly + nz * lz);
        const lum = Math.min(1, Math.max(0.05, dot * 0.85 + 0.14 + ripple));
        const idx = Math.min(
          ASCII_RAMP_LIGHT.length - 1,
          Math.max(1, Math.floor(lum * (ASCII_RAMP_LIGHT.length - 1)))
        );
        const ch = ASCII_RAMP_LIGHT[idx];

        const alpha = 0.06 + lum * 0.22;
        ctx.fillStyle = `rgba(82, 100, 216, ${alpha.toFixed(3)})`;
        ctx.fillText(ch, px, py);
      }
    }
  }

  // Dark theme: deep-space matrix-blue ASCII orbital halo + rotating diamond crystal
  private renderDarkMatrixCrystal(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    angle: number
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.44;
    const scale = Math.min(w * 0.34, h * 0.34, 215);
    const cellW = 10;
    const cellH = 14;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    ctx.font = '500 11px "JetBrains Mono", "Cascadia Code", Consolas, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const cols = Math.ceil((scale * 2.2) / cellW) + 2;
    const rows = Math.ceil((scale * 2.1) / cellH) + 2;
    const startX = cx - (cols * cellW) / 2;
    const startY = cy - (rows * cellH) / 2;

    for (let r = 0; r < rows; r++) {
      const py = startY + r * cellH;
      const ny = (py - cy) / scale;

      for (let c = 0; c < cols; c++) {
        const px = startX + c * cellW;
        const nx = (px - cx) / scale;

        // 1. Inner rotating diamond crystal (L1 octahedron cross-section)
        const rx = nx * cosA - ny * 0.18 * sinA;
        const diamondDist = Math.abs(rx) * 1.15 + Math.abs(ny) * 0.95;

        // 2. Inclined orbital astral ring
        const tx = nx * Math.cos(0.32) + ny * Math.sin(0.32);
        const ty = (-nx * Math.sin(0.32) + ny * Math.cos(0.32)) * 2.35;
        const ringR = Math.sqrt(tx * tx + ty * ty);
        const ringBand = Math.abs(ringR - 0.92);

        let intensity = 0;
        let isRing = false;

        if (diamondDist < 0.62) {
          const edge = 1 - diamondDist / 0.62;
          const facetWave = 0.5 + 0.5 * Math.sin((nx * cosA + ny) * 9 + angle * 2);
          intensity = Math.max(intensity, 0.25 + edge * 0.55 + facetWave * 0.18);
        }

        if (ringBand < 0.14) {
          const ringStrength = (1 - ringBand / 0.14) * (0.62 + 0.38 * Math.cos(Math.atan2(ty, tx) * 2 - angle * 2));
          if (ringStrength > intensity * 0.85) {
            intensity = Math.max(intensity, ringStrength);
            isRing = true;
          }
        }

        if (intensity <= 0.12) continue;

        const clamped = Math.min(1, intensity);
        const idx = Math.min(
          ASCII_RAMP_DARK.length - 1,
          Math.max(1, Math.floor(clamped * (ASCII_RAMP_DARK.length - 1)))
        );
        const ch = ASCII_RAMP_DARK[idx];

        // Luminous indigo/cyan gradient (0.24..0.72) for crisp deep-space clarity
        const alpha = 0.24 + clamped * 0.48;
        if (isRing) {
          ctx.fillStyle =
            clamped > 0.7
              ? `rgba(165, 180, 252, ${Math.min(0.76, alpha + 0.04).toFixed(3)})`
              : `rgba(124, 140, 255, ${alpha.toFixed(3)})`;
        } else {
          ctx.fillStyle =
            clamped > 0.72
              ? `rgba(125, 211, 252, ${Math.min(0.76, alpha + 0.04).toFixed(3)})`
              : `rgba(96, 165, 250, ${alpha.toFixed(3)})`;
        }
        ctx.fillText(ch, px, py);
      }
    }
  }

  private async createNewBase(leaf: WorkspaceLeaf): Promise<void> {
    const host = this.plugin.app as unknown as CommandHost;
    const executed = host.commands?.executeCommandById?.("bases:new-base");
    if (executed) return;

    try {
      const targetPath = await getUniqueFilePath(this.plugin.app, "未命名.base");
      const starterBase = "views:\n  - type: table\n    name: 表格视图\n";
      const file = await this.plugin.app.vault.create(targetPath, starterBase);
      if (file instanceof TFile) {
        await leaf.openFile(file);
      }
    } catch {
      this.plugin.openQuickCapture();
    }
  }

  private async createNewCanvas(leaf: WorkspaceLeaf): Promise<void> {
    const host = this.plugin.app as unknown as CommandHost;
    const executed = host.commands?.executeCommandById?.("canvas:new-file");
    if (executed) return;

    try {
      const targetPath = await getUniqueFilePath(this.plugin.app, "未命名.canvas");
      const file = await this.plugin.app.vault.create(targetPath, '{"nodes":[],"edges":[]}');
      if (file instanceof TFile) {
        await leaf.openFile(file);
      }
    } catch {
      this.plugin.openQuickCapture();
    }
  }

  private runObsidianCommand(commandId: string, fallback: () => void): void {
    const host = this.plugin.app as unknown as CommandHost;
    const ok = host.commands?.executeCommandById?.(commandId);
    if (!ok) fallback();
  }

  cleanup(): void {
    for (const stage of this.mountedStages) {
      stage.destroy();
    }
    this.mountedStages.clear();
    document.querySelectorAll(".vp-nt-stage, .vp-launcher").forEach((el) => el.remove());
    document.querySelectorAll(".vp-empty-enhanced").forEach((el) => {
      el.classList.remove("vp-empty-enhanced");
    });
    document.querySelectorAll(".vp-empty-state-enhanced").forEach((el) => {
      el.classList.remove("vp-empty-state-enhanced");
    });
    document.querySelectorAll(".vp-empty-view-enhanced").forEach((el) => {
      el.classList.remove("vp-empty-view-enhanced");
    });
  }
}
