import { App, Modal, Notice } from "obsidian";
import React, { useEffect, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../../main";
import {
  batchGetWeChatDrafts,
  batchGetWeChatMaterials,
  deleteWeChatDraft,
  getWeChatAccessToken,
  getWeChatMaterialBinary,
  uploadWeChatPermanentImage,
  WeChatDraftBatchItem,
  WeChatMaterialItem,
} from "../../features/WeChatFormatter";
import { WeChatMpAccount } from "../../settings/types";
import { uiAction } from "../../utils/uiAction";
import { Icon } from "../components/Icon";

const DRAFT_PAGE_SIZE = 10;
const MATERIAL_PAGE_SIZE = 20;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

class DeleteDraftConfirmModal extends Modal {
  constructor(
    app: App,
    private draftTitle: string,
    private onConfirm: () => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "删除草稿" });
    contentEl.createEl("p", {
      text: `确定要删除草稿「${this.draftTitle}」吗？此操作不可恢复。`,
    });
    const btns = contentEl.createDiv({ cls: "nmp-confirm-btns" });
    btns.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const delBtn = btns.createEl("button", { text: "确认删除", cls: "mod-warning" });
    delBtn.addEventListener("click", () => {
      this.close();
      uiAction(() => this.onConfirm(), "删除草稿失败")();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

const WechatManagerApp: React.FC<{
  modal: Modal;
  plugin: VaultPilotPlugin;
}> = ({ modal, plugin }) => {
  const accounts: WeChatMpAccount[] = plugin.settings.wechatOptions.accounts;
  const [accountId, setAccountId] = useState<string>(
    plugin.settings.wechatOptions.activeAccountId || accounts[0]?.id || ""
  );
  const activeAccount = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null;

  const [tab, setTab] = useState<"draft" | "material">("draft");
  const [draftPage, setDraftPage] = useState(0);
  const [materialPage, setMaterialPage] = useState(0);
  const [draftTick, setDraftTick] = useState(0);
  const [materialTick, setMaterialTick] = useState(0);

  const [drafts, setDrafts] = useState<WeChatDraftBatchItem[]>([]);
  const [draftTotal, setDraftTotal] = useState(0);
  const [materials, setMaterials] = useState<WeChatMaterialItem[]>([]);
  const [materialTotal, setMaterialTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});

  const coverUrlsRef = useRef<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraftPage(0);
    setMaterialPage(0);
  }, [accountId]);

  useEffect(() => {
    return () => {
      Object.values(coverUrlsRef.current).forEach((u) => URL.revokeObjectURL(u));
      coverUrlsRef.current = {};
    };
  }, []);

  // Fetch Drafts
  useEffect(() => {
    if (!activeAccount || tab !== "draft") return;
    let cancelled = false;
    setLoading(true);
    Object.values(coverUrlsRef.current).forEach((u) => URL.revokeObjectURL(u));
    coverUrlsRef.current = {};
    setCoverUrls({});

    void (async () => {
      try {
        const token = await getWeChatAccessToken(activeAccount.appid, activeAccount.secret);
        const res = await batchGetWeChatDrafts(token, draftPage * DRAFT_PAGE_SIZE, DRAFT_PAGE_SIZE);
        if (cancelled) return;
        setDrafts(res.items);
        setDraftTotal(res.totalCount);

        const urls: Record<string, string> = {};
        await Promise.allSettled(
          res.items.map(async (item) => {
            const mediaId = item.content?.news_item?.[0]?.thumb_media_id;
            if (!mediaId) return;
            const bin = await getWeChatMaterialBinary(token, mediaId);
            if (bin) {
              urls[item.media_id] = URL.createObjectURL(new Blob([bin], { type: "image/jpeg" }));
            }
          })
        );
        if (cancelled) {
          Object.values(urls).forEach((u) => URL.revokeObjectURL(u));
          return;
        }
        coverUrlsRef.current = urls;
        setCoverUrls(urls);
      } catch (err) {
        if (!cancelled) {
          new Notice(`获取草稿失败：${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeAccount, tab, draftPage, draftTick]);

  // Fetch Permanent Image Materials
  useEffect(() => {
    if (!activeAccount || tab !== "material") return;
    let cancelled = false;
    setLoading(true);

    void (async () => {
      try {
        const token = await getWeChatAccessToken(activeAccount.appid, activeAccount.secret);
        const res = await batchGetWeChatMaterials(
          token,
          "image",
          materialPage * MATERIAL_PAGE_SIZE,
          MATERIAL_PAGE_SIZE
        );
        if (cancelled) return;
        setMaterials(res.items);
        setMaterialTotal(res.totalCount);
      } catch (err) {
        if (!cancelled) {
          new Notice(`获取素材失败：${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeAccount, tab, materialPage, materialTick]);

  const handleUploadMaterial = uiAction(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeAccount) return;
    if (!/\.(jpg|jpeg|png|gif|bmp|webp)$/i.test(file.name)) {
      new Notice("仅支持图片文件");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      new Notice("图片大小不能超过 2MB");
      return;
    }
    setUploading(true);
    try {
      const token = await getWeChatAccessToken(activeAccount.appid, activeAccount.secret);
      const bytes = await file.arrayBuffer();
      await uploadWeChatPermanentImage(token, file.name, file.type || "image/jpeg", bytes);
      new Notice("上传永久素材成功");
      setMaterialTick((t) => t + 1);
    } finally {
      setUploading(false);
    }
  }, "上传素材失败");

  const draftPages = Math.max(1, Math.ceil(draftTotal / DRAFT_PAGE_SIZE));
  const materialPages = Math.max(1, Math.ceil(materialTotal / MATERIAL_PAGE_SIZE));

  return (
    <div className="nmp-wm-root">
      <div className="nmp-wm-toolbar">
        <select
          className="nmp-select"
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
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

        <div className="nmp-wm-tabs">
          <button
            type="button"
            className={`nmp-wm-tab ${tab === "draft" ? "is-active" : ""}`}
            onClick={() => {
              setTab("draft");
              setDraftPage(0);
            }}
          >
            草稿管理
          </button>
          <button
            type="button"
            className={`nmp-wm-tab ${tab === "material" ? "is-active" : ""}`}
            onClick={() => {
              setTab("material");
              setMaterialPage(0);
            }}
          >
            永久素材管理
          </button>
        </div>
      </div>

      <div className="nmp-wm-body">
        <div className="nmp-wm-content">
          {!activeAccount ? (
            <div className="nmp-wm-empty">请先在设置中添加公众号账号</div>
          ) : loading ? (
            <div className="nmp-wm-empty">加载中...</div>
          ) : tab === "draft" ? (
            drafts.length === 0 ? (
              <div className="nmp-wm-empty">暂无草稿</div>
            ) : (
              <div className="nmp-wm-draft-list">
                {drafts.map((item) => {
                  const news = item.content?.news_item?.[0];
                  const title = news?.title || "无标题";
                  const digest = news?.digest || "无摘要";
                  return (
                    <div key={item.media_id} className="nmp-wm-draft-item">
                      <div className="nmp-wm-draft-cover-wrap">
                        {coverUrls[item.media_id] ? (
                          <img
                            className="nmp-wm-draft-cover"
                            src={coverUrls[item.media_id]}
                            alt={title}
                          />
                        ) : (
                          <div className="nmp-wm-draft-cover-empty" />
                        )}
                      </div>
                      <div className="nmp-wm-draft-info">
                        <div className="nmp-wm-draft-title" title={title}>
                          {title}
                        </div>
                        <div className="nmp-wm-draft-digest" title={digest}>
                          {digest}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="nmp-wm-delete-btn"
                        onClick={() => {
                          new DeleteDraftConfirmModal(modal.app, title, async () => {
                            const token = await getWeChatAccessToken(
                              activeAccount.appid,
                              activeAccount.secret
                            );
                            await deleteWeChatDraft(token, item.media_id);
                            new Notice("草稿已删除");
                            if (drafts.length === 1 && draftPage > 0) setDraftPage((p) => p - 1);
                            else setDraftTick((t) => t + 1);
                          }).open();
                        }}
                      >
                        删除
                      </button>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="nmp-wm-material-wrap">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="nmp-hidden-input"
                onChange={handleUploadMaterial}
              />
              {materials.length === 0 ? (
                <div className="nmp-wm-empty">暂无素材</div>
              ) : (
                <div className="nmp-wm-material-grid">
                  {materials.map((m) => (
                    <div key={m.media_id} className="nmp-wm-material-item">
                      <img
                        className="nmp-wm-material-img"
                        src={m.url}
                        alt={m.name}
                        loading="lazy"
                      />
                      <div className="nmp-wm-material-name" title={m.name}>
                        {m.name}
                      </div>
                      <button
                        type="button"
                        className="nmp-wm-copy-btn"
                        onClick={uiAction(async () => {
                          await navigator.clipboard.writeText(m.media_id);
                          new Notice("素材 ID 已复制");
                        }, "复制素材 ID 失败")}
                      >
                        复制素材ID
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {activeAccount && tab === "material" && (
          <button
            type="button"
            className="nmp-wm-float-upload"
            disabled={uploading}
            title={uploading ? "上传中..." : "上传图片"}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? <span className="nmp-spinner" /> : <Icon name="plus" size={22} />}
          </button>
        )}
      </div>

      <div className="nmp-wm-footer">
        {tab === "draft" ? (
          <div className="nmp-wm-pagination">
            <button
              type="button"
              disabled={draftPage === 0 || loading}
              onClick={() => setDraftPage((p) => p - 1)}
            >
              上一页
            </button>
            <span className="nmp-wm-page-info">
              {draftPage + 1} / {draftPages}
            </span>
            <button
              type="button"
              disabled={(draftPage + 1) * DRAFT_PAGE_SIZE >= draftTotal || loading}
              onClick={() => setDraftPage((p) => p + 1)}
            >
              下一页
            </button>
          </div>
        ) : (
          <div className="nmp-wm-pagination">
            <button
              type="button"
              disabled={materialPage === 0 || loading}
              onClick={() => setMaterialPage((p) => p - 1)}
            >
              上一页
            </button>
            <span className="nmp-wm-page-info">
              {materialPage + 1} / {materialPages}
            </span>
            <button
              type="button"
              disabled={(materialPage + 1) * MATERIAL_PAGE_SIZE >= materialTotal || loading}
              onClick={() => setMaterialPage((p) => p + 1)}
            >
              下一页
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

/** 1:1 port of NoteToMP `WechatManagerModal` (Drafts & Permanent Media Manager). */
export class WechatManagerModal extends Modal {
  private root: Root | null = null;

  constructor(app: App, private plugin: VaultPilotPlugin) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("公众号内容管理");
    this.modalEl.addClass("nmp-modal-wm");
    this.contentEl.addClass("nmp-modal-zero-pad");
    this.root = createRoot(this.contentEl);
    this.root.render(<WechatManagerApp modal={this} plugin={this.plugin} />);
  }

  onClose(): void {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
