import React from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { AsrStudioDeck } from "../ui/AsrView";

const POS_STORAGE_KEY = "vp-asr-float-pos-v1";

interface FloatPos {
  left: number;
  top: number;
}

export class AsrFloatingWindow {
  private hostEl: HTMLDivElement | null = null;
  private root: Root | null = null;
  private opened = false;
  private dragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private ownerWindow: Window | null = null;
  private readonly onOwnerUnload = () => this.close();

  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: () => void;

  constructor(private plugin: VaultPilotPlugin) {
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
  }

  isOpen(): boolean {
    return this.opened;
  }

  toggle(): void {
    if (this.opened) this.close();
    else this.open();
  }

  open(): void {
    if (this.opened && this.hostEl) {
      this.hostEl.classList.add("is-open");
      return;
    }

    // 浮窗使用发起操作的窗口；拖动与卸载也必须回到这个窗口。
    const document = activeDocument;
    const host = document.createElement("div");
    host.className = "vp-asr-float-host is-open";
    document.body.appendChild(host);
    this.hostEl = host;
    // 子窗口关闭不会自动卸载 React 根；必须主动清理录音和异步转写所有者。
    this.ownerWindow = host.win;
    this.ownerWindow.addEventListener("unload", this.onOwnerUnload);

    this.restorePosition(host);

    const root = createRoot(host);
    this.root = root;
    this.opened = true;

    root.render(
      React.createElement(AsrStudioDeck, {
        plugin: this.plugin,
        variant: "floating",
        onCloseFloating: () => this.close(),
        onStartDrag: (e: React.PointerEvent<HTMLDivElement>) => this.startDrag(e),
      })
    );
  }

  close(): void {
    this.ownerWindow?.removeEventListener("unload", this.onOwnerUnload);
    this.ownerWindow = null;
    this.stopDragListeners();
    if (this.root) {
      this.root.unmount();
      this.root = null;
    }
    if (this.hostEl) {
      this.hostEl.remove();
      this.hostEl = null;
    }
    this.opened = false;
  }

  destroy(): void {
    this.close();
  }

  private restorePosition(host: HTMLDivElement): void {
    const window = host.win;
    try {
      const raw = window.localStorage.getItem(POS_STORAGE_KEY);
      if (raw) {
        const pos = JSON.parse(raw) as FloatPos;
        if (typeof pos.left === "number" && typeof pos.top === "number") {
          const maxLeft = Math.max(16, window.innerWidth - 380);
          const maxTop = Math.max(40, window.innerHeight - 160);
          host.style.left = `${Math.max(12, Math.min(maxLeft, pos.left))}px`;
          host.style.top = `${Math.max(36, Math.min(maxTop, pos.top))}px`;
          // CSS 负责停靠方式，拖动逻辑只写入动态坐标。
          host.classList.add("is-positioned");
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    // 未保存坐标时，由 vp-asr-float-host 的默认 CSS 停靠在右下角。
  }

  private startDrag(e: React.PointerEvent<HTMLDivElement>): void {
    if (!this.hostEl || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, textarea, select")) return;

    const rect = this.hostEl.getBoundingClientRect();
    const window = this.hostEl.win;
    this.dragging = true;
    this.dragOffsetX = e.clientX - rect.left;
    this.dragOffsetY = e.clientY - rect.top;

    this.hostEl.style.left = `${rect.left}px`;
    this.hostEl.style.top = `${rect.top}px`;
    this.hostEl.classList.add("is-positioned", "is-dragging");

    window.addEventListener("pointermove", this.onPointerMoveBound);
    window.addEventListener("pointerup", this.onPointerUpBound);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.dragging || !this.hostEl) return;
    const window = this.hostEl.win;
    const width = this.hostEl.offsetWidth || 360;
    const height = Math.min(this.hostEl.offsetHeight || 120, window.innerHeight - 60);
    const nextLeft = Math.max(
      8,
      Math.min(window.innerWidth - width - 8, e.clientX - this.dragOffsetX)
    );
    const nextTop = Math.max(
      32,
      Math.min(window.innerHeight - Math.min(height, 84) - 8, e.clientY - this.dragOffsetY)
    );
    this.hostEl.style.left = `${nextLeft}px`;
    this.hostEl.style.top = `${nextTop}px`;
  }

  private handlePointerUp(): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.stopDragListeners();
    if (this.hostEl) {
      this.hostEl.classList.remove("is-dragging");
      const rect = this.hostEl.getBoundingClientRect();
      try {
        this.hostEl.win.localStorage.setItem(
          POS_STORAGE_KEY,
          JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) })
        );
      } catch {
        // ignore
      }
    }
  }

  private stopDragListeners(): void {
    this.hostEl?.win.removeEventListener("pointermove", this.onPointerMoveBound);
    this.hostEl?.win.removeEventListener("pointerup", this.onPointerUpBound);
  }
}
