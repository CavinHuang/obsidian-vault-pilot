import { App, Modal, Notice } from "obsidian";
import React, { useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../../main";
import {
  WeChatImageBorderStyle,
  WeChatImageFrameConfig,
  WeChatWatermarkPosition,
} from "../../settings/types";
import {
  DEFAULT_IMAGE_FRAME_CONFIG,
  IMAGE_BG_DIRECTIONS,
  IMAGE_BG_GRADIENTS,
  IMAGE_BG_SOLIDS,
  resolveGradientCss,
} from "../../features/wechat/imageFrameRenderer";
import { uiAction } from "../../utils/uiAction";

const ImageBgEditor: React.FC<{
  initialConfig: WeChatImageFrameConfig | null;
  onSave: (cfg: WeChatImageFrameConfig) => Promise<void>;
  onClear: () => Promise<void>;
}> = ({ initialConfig, onSave, onClear }) => {
  const [cfg, setCfg] = useState<WeChatImageFrameConfig>(() =>
    initialConfig
      ? {
          ...DEFAULT_IMAGE_FRAME_CONFIG,
          ...initialConfig,
          watermark: {
            ...DEFAULT_IMAGE_FRAME_CONFIG.watermark,
            ...(initialConfig.watermark || {}),
          },
        }
      : {
          ...DEFAULT_IMAGE_FRAME_CONFIG,
          watermark: { ...DEFAULT_IMAGE_FRAME_CONFIG.watermark },
        }
  );

  const bgCss = resolveGradientCss(cfg);

  const updateCfg = (patch: Partial<WeChatImageFrameConfig>) =>
    setCfg((prev) => ({ ...prev, ...patch }));

  const updateWm = (patch: Partial<WeChatImageFrameConfig["watermark"]>) =>
    setCfg((prev) => ({ ...prev, watermark: { ...prev.watermark, ...patch } }));

  return (
    <div className="nmp-imgbg-shell">
      {/* Left: Live Image Frame Stage (matching NoteToMP ScreenShot01.png) */}
      <div className="nmp-imgbg-stage">
        <div
          className="nmp-imgbg-preview-outer"
          style={{
            background: bgCss,
            padding: `${cfg.padding}px`,
            borderRadius: `${cfg.backgroundRadius}px`,
          }}
        >
          <div
            className={`nmp-imgbg-card is-border-${cfg.borderStyle} ${
              cfg.showShadow ? "has-shadow" : ""
            }`}
            style={{ borderRadius: `${cfg.borderRadius}px` }}
          >
            {cfg.borderStyle === "macos" && (
              <div className="nmp-imgbg-macbar">
                <span className="nmp-dot-r" />
                <span className="nmp-dot-y" />
                <span className="nmp-dot-g" />
              </div>
            )}
            <div className="nmp-imgbg-sample-hero">
              <div className="nmp-imgbg-sample-title">NoteToMP</div>
              <div className="nmp-imgbg-sample-pill">Obsidian 笔记一键多平台智能发布</div>
              <div className="nmp-imgbg-sample-sub">正文图片美化 · macOS 窗口 · 水印与渐变边框</div>
            </div>
          </div>

          {cfg.watermark.text.trim() && (
            <div
              className={`nmp-imgbg-watermark is-pos-${cfg.watermark.position}`}
              style={{
                fontSize: `${cfg.watermark.size}px`,
                color: cfg.watermark.color,
                opacity: cfg.watermark.opacity,
              }}
            >
              {cfg.watermark.text}
            </div>
          )}
        </div>
      </div>

      {/* Right: Settings Panel + Sticky Bottom Save/Clear Actions */}
      <div className="nmp-imgbg-sidebar">
        <div className="nmp-imgbg-sidebar-head">设置</div>
        <div className="nmp-imgbg-sidebar-scroll">
          <div className="nmp-imgbg-group">
            <label className="nmp-imgbg-label">背景风格</label>
            <div className="nmp-imgbg-seg">
              <button
                type="button"
                className={`nmp-imgbg-seg-btn ${
                  cfg.backgroundMode === "gradient" ? "is-active" : ""
                }`}
                onClick={() => updateCfg({ backgroundMode: "gradient" })}
              >
                渐变
              </button>
              <button
                type="button"
                className={`nmp-imgbg-seg-btn ${
                  cfg.backgroundMode === "solid" ? "is-active" : ""
                }`}
                onClick={() => updateCfg({ backgroundMode: "solid" })}
              >
                纯色
              </button>
            </div>

            {cfg.backgroundMode === "gradient" ? (
              <div className="nmp-imgbg-tile-grid">
                {IMAGE_BG_GRADIENTS.map((g) => {
                  const gradVal = `linear-gradient(${cfg.direction}, ${g.colors[0]} 0%, ${g.colors[1]} 100%)`;
                  const active = cfg.gradient.includes(g.colors[0]);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      title={g.label}
                      className={`nmp-imgbg-tile ${active ? "is-active" : ""}`}
                      style={{ background: gradVal }}
                      onClick={() => updateCfg({ gradient: gradVal })}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="nmp-imgbg-tile-grid">
                {IMAGE_BG_SOLIDS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    title={color}
                    className={`nmp-imgbg-tile ${
                      cfg.solidColor === color ? "is-active" : ""
                    }`}
                    style={{ backgroundColor: color }}
                    onClick={() => updateCfg({ solidColor: color })}
                  />
                ))}
              </div>
            )}
          </div>

          {cfg.backgroundMode === "gradient" && (
            <div className="nmp-imgbg-group">
              <label className="nmp-imgbg-label">渐变方向</label>
              <div className="nmp-imgbg-dir-grid">
                {IMAGE_BG_DIRECTIONS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`nmp-imgbg-dir-btn ${cfg.direction === d.id ? "is-active" : ""}`}
                    onClick={() => updateCfg({ direction: d.id })}
                  >
                    {d.symbol}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="nmp-imgbg-group">
            <div className="nmp-md2img-slider-head">
              <label className="nmp-imgbg-label">内边距 (Padding)</label>
              <span className="nmp-imgbg-val">{cfg.padding}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={cfg.padding}
              onChange={(e) => updateCfg({ padding: Number(e.target.value) })}
            />
          </div>

          <div className="nmp-imgbg-group">
            <div className="nmp-md2img-slider-head">
              <label className="nmp-imgbg-label">背景圆角</label>
              <span className="nmp-imgbg-val">{cfg.backgroundRadius}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={40}
              value={cfg.backgroundRadius}
              onChange={(e) => updateCfg({ backgroundRadius: Number(e.target.value) })}
            />
          </div>

          <div className="nmp-imgbg-group">
            <label className="nmp-imgbg-label">图片边框</label>
            <select
              className="nmp-md2img-input"
              value={cfg.borderStyle}
              onChange={(e) =>
                updateCfg({ borderStyle: e.target.value as WeChatImageBorderStyle })
              }
            >
              <option value="none">无边框</option>
              <option value="light">浅色边框</option>
              <option value="dark">深色边框</option>
              <option value="macos">macOS 窗口</option>
            </select>
          </div>

          <div className="nmp-imgbg-group">
            <div className="nmp-md2img-slider-head">
              <label className="nmp-imgbg-label">图片圆角</label>
              <span className="nmp-imgbg-val">{cfg.borderRadius}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={32}
              value={cfg.borderRadius}
              onChange={(e) => updateCfg({ borderRadius: Number(e.target.value) })}
            />
          </div>

          <label className="nmp-imgbg-checkbox-row">
            <span className="nmp-imgbg-label">显示阴影</span>
            <input
              type="checkbox"
              checked={cfg.showShadow}
              onChange={(e) => updateCfg({ showShadow: e.target.checked })}
            />
          </label>

          <div className="nmp-imgbg-group">
            <label className="nmp-imgbg-label">水印设置</label>
            <input
              type="text"
              className="nmp-md2img-input"
              placeholder="水印文字（留空不显示）"
              value={cfg.watermark.text}
              onChange={(e) => updateWm({ text: e.target.value })}
            />
            <select
              className="nmp-md2img-input"
              value={cfg.watermark.position}
              onChange={(e) =>
                updateWm({ position: e.target.value as WeChatWatermarkPosition })
              }
            >
              <option value="bottom-right">右下角</option>
              <option value="bottom-left">左下角</option>
              <option value="top-right">右上角</option>
              <option value="top-left">左上角</option>
              <option value="center">居中</option>
            </select>
          </div>
        </div>

        <div className="nmp-imgbg-footer">
          <button
            type="button"
            className="nmp-imgbg-save-btn"
            onClick={uiAction(() => onSave(cfg), "保存图片背景配置失败")}
          >
            保存配置
          </button>
          <button
            type="button"
            className="nmp-imgbg-clear-btn"
            onClick={uiAction(onClear, "清空图片背景配置失败")}
          >
            清空配置
          </button>
        </div>
      </div>
    </div>
  );
};

/** Interactive local React modal matching NoteToMP `ImageBGModal` (ScreenShot01.png). */
export class ImageBgModal extends Modal {
  private root: Root | null = null;

  constructor(app: App, private plugin: VaultPilotPlugin) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("图片背景设置");
    this.modalEl.addClass("nmp-modal-wide");
    this.contentEl.addClass("nmp-modal-zero-pad");
    this.root = createRoot(this.contentEl);
    this.root.render(
      <ImageBgEditor
        initialConfig={this.plugin.settings.wechatOptions.imageFrameConfig}
        onSave={async (cfg) => {
          this.plugin.settings.wechatOptions.imageFrameConfig = cfg;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
          new Notice("已保存图片背景配置");
          this.close();
        }}
        onClear={async () => {
          this.plugin.settings.wechatOptions.imageFrameConfig = null;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
          new Notice("已清空图片背景配置");
          this.close();
        }}
      />
    );
  }

  onClose(): void {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
