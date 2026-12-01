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

    const host = document.createElement("div");
    host.className = "vp-asr-float-host is-open";
    document.body.appendChild(host);
    this.hostEl = host;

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
    try {
      const raw = window.localStorage.getItem(POS_STORAGE_KEY);
      if (raw) {
        const pos = JSON.parse(raw) as FloatPos;
        if (typeof pos.left === "number" && typeof pos.top === "number") {
          const maxLeft = Math.max(16, window.innerWidth - 380);
          const maxTop = Math.max(40, window.innerHeight - 160);
          host.style.left = `${Math.max(12, Math.min(maxLeft, pos.left))}px`;
          host.style.top = `${Math.max(36, Math.min(maxTop, pos.top))}px`;
          host.style.right = "auto";
          host.style.bottom = "auto";
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    // Default clean bottom-right docking above Obsidian status bar
    host.style.right = "26px";
    host.style.bottom = "48px";
    host.style.left = "auto";
    host.style.top = "auto";
  }

  private startDrag(e: React.PointerEvent<HTMLDivElement>): void {
    if (!this.hostEl || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, textarea, select")) return;

    const rect = this.hostEl.getBoundingClientRect();
    this.dragging = true;
    this.dragOffsetX = e.clientX - rect.left;
    this.dragOffsetY = e.clientY - rect.top;

    this.hostEl.style.left = `${rect.left}px`;
    this.hostEl.style.top = `${rect.top}px`;
    this.hostEl.style.right = "auto";
    this.hostEl.style.bottom = "auto";
    this.hostEl.classList.add("is-dragging");

    window.addEventListener("pointermove", this.onPointerMoveBound);
    window.addEventListener("pointerup", this.onPointerUpBound);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.dragging || !this.hostEl) return;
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
        window.localStorage.setItem(
          POS_STORAGE_KEY,
          JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) })
        );
      } catch {
        // ignore
      }
    }
  }

  private stopDragListeners(): void {
    window.removeEventListener("pointermove", this.onPointerMoveBound);
    window.removeEventListener("pointerup", this.onPointerUpBound);
  }
}
