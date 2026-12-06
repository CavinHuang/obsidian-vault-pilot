import { App, Notice, requestUrl, TFile } from "obsidian";
import { WeChatImageFrameConfig, WeChatMpAccount } from "../../settings/types";
import { applyVaultImageWatermark, renderFramedImageToBytes } from "./imageFrameRenderer";
import { WeChatArticleMeta, WeChatLocalImageRef } from "./markdownEngine";

interface CachedToken {
  token: string;
  expiresAt: number;
}

const tokenCache = new Map<string, CachedToken>();

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function extToMime(extOrName: string): string {
  const lower = extOrName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/jpeg";
}

function formatWeChatApiError(errcode: number, errmsg: string): string {
  if (errcode === 40164) {
    return `IP 未加入公众号后台白名单（40164）：${errmsg}。请前往微信公众平台「设置与开发 → 基本配置 → IP白名单」添加本机公网 IP。`;
  }
  if (errcode === 40001 || errcode === 40013) {
    return `AppID 或 AppSecret 无效（${errcode}）：${errmsg}`;
  }
  if (errcode === 45009) {
    return `公众号接口调用频率超限（45009）：${errmsg}`;
  }
  return `微信接口错误（${errcode}）：${errmsg}`;
}

export async function getWeChatAccessToken(
  appid: string,
  secret: string,
  forceRefresh = false
): Promise<string> {
  const cleanAppId = appid.trim();
  const cleanSecret = secret.trim();
  if (!cleanAppId || !cleanSecret) {
    throw new Error("请先填写公众号 AppID 与 AppSecret");
  }
  const cacheKey = `${cleanAppId}:${cleanSecret.slice(0, 6)}`;
  const cached = tokenCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.token;
  }

  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(
    cleanAppId
  )}&secret=${encodeURIComponent(cleanSecret)}`;

  const res = await requestUrl({ url, method: "GET", throw: false });
  const data = res.json as {
    access_token?: string;
    expires_in?: number;
    errcode?: number;
    errmsg?: string;
  };
  if (!data?.access_token) {
    throw new Error(formatWeChatApiError(data?.errcode ?? res.status, data?.errmsg ?? "获取 access_token 失败"));
  }
  const ttlMs = Math.max(60, (data.expires_in ?? 7200) - 300) * 1000;
  tokenCache.set(cacheKey, {
    token: data.access_token,
    expiresAt: Date.now() + ttlMs,
  });
  return data.access_token;
}

async function buildMultipartBody(
  fieldName: string,
  filename: string,
  mimeType: string,
  bytes: ArrayBuffer
): Promise<{ contentType: string; body: ArrayBuffer }> {
  const boundary = `----VaultPilotMP_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
  const header = `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`;
  const footer = `\r\n--${boundary}--\r\n`;
  const enc = new TextEncoder();
  const body = await new Blob([enc.encode(header), bytes, enc.encode(footer)]).arrayBuffer();
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body,
  };
}

export async function uploadWeChatImage(
  token: string,
  filename: string,
  mimeType: string,
  bytes: ArrayBuffer,
  mode: "article" | "thumb"
): Promise<{ url?: string; media_id?: string }> {
  const endpoint =
    mode === "thumb"
      ? `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(
          token
        )}&type=thumb`
      : `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(
          token
        )}`;

  const { contentType, body } = await buildMultipartBody("media", filename, mimeType, bytes);
  const res = await requestUrl({
    url: endpoint,
    method: "POST",
    contentType,
    body,
    throw: false,
  });
  const data = res.json as {
    url?: string;
    media_id?: string;
    errcode?: number;
    errmsg?: string;
  };
  if (data?.errcode && data.errcode !== 0) {
    throw new Error(formatWeChatApiError(data.errcode, data.errmsg || "上传图片失败"));
  }
  return { url: data?.url, media_id: data?.media_id };
}

async function readImageBytesForUpload(
  app: App,
  pathOrUrl: string
): Promise<{ bytes: ArrayBuffer; filename: string; mime: string } | null> {
  if (pathOrUrl.startsWith("data:")) {
    const m = pathOrUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!m) return null;
    const bin = atob(m[2]);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const ext = m[1].split("/")[1] || "png";
    return { bytes: buf.buffer, filename: `diagram.${ext}`, mime: m[1] };
  }
  const file =
    app.vault.getAbstractFileByPath(pathOrUrl) ??
    app.metadataCache.getFirstLinkpathDest(pathOrUrl, "");
  if (file instanceof TFile) {
    const bytes = await app.vault.readBinary(file);
    return { bytes, filename: file.name, mime: extToMime(file.name) };
  }
  if (/^https?:\/\//i.test(pathOrUrl)) {
    const res = await requestUrl({ url: pathOrUrl, method: "GET", throw: false });
    if (res.status >= 200 && res.status < 300) {
      return {
        bytes: res.arrayBuffer,
        filename: "cover.jpg",
        mime: extToMime(pathOrUrl),
      };
    }
  }
  return null;
}

/**
 * Rewrites local `app://` vault images inside inlined HTML into base64 data URIs
 * so clipboard paste into WeChat MP editor embeds images cleanly.
 */
export async function prepareWeChatHtmlForClipboard(
  app: App,
  inlinedHtml: string,
  localImages: WeChatLocalImageRef[]
): Promise<string> {
  let out = inlinedHtml;
  for (const img of localImages) {
    if (!img.resUrl || !out.includes(img.resUrl)) continue;
    const loaded = await readImageBytesForUpload(app, img.path);
    if (!loaded) continue;
    const dataUri = `data:${loaded.mime};base64,${arrayBufferToBase64(loaded.bytes)}`;
    out = out.split(img.resUrl).join(dataUri);
  }
  return out;
}

export interface WeChatDraftBatchNewsItem {
  article_type?: string;
  title: string;
  author?: string;
  digest?: string;
  content?: string;
  content_source_url?: string;
  thumb_media_id?: string;
  url?: string;
}

export interface WeChatDraftBatchItem {
  media_id: string;
  content: {
    news_item: WeChatDraftBatchNewsItem[];
  };
  update_time: number;
}

export interface WeChatMaterialItem {
  media_id: string;
  name: string;
  update_time: number;
  url: string;
}

/** Lists existing WeChat MP drafts (`cgi-bin/draft/batchget`). */
export async function batchGetWeChatDrafts(
  token: string,
  offset = 0,
  count = 10
): Promise<{ totalCount: number; items: WeChatDraftBatchItem[] }> {
  const res = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/draft/batchget?access_token=${encodeURIComponent(token)}`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify({ offset, count, no_content: 1 }),
    throw: false,
  });
  const data = res.json as {
    total_count?: number;
    item?: WeChatDraftBatchItem[];
    errcode?: number;
    errmsg?: string;
  };
  if (data?.errcode && data.errcode !== 0) {
    throw new Error(formatWeChatApiError(data.errcode, data.errmsg || "获取草稿列表失败"));
  }
  return {
    totalCount: data?.total_count ?? 0,
    items: data?.item ?? [],
  };
}

/** Deletes a WeChat MP draft (`cgi-bin/draft/delete`). */
export async function deleteWeChatDraft(token: string, mediaId: string): Promise<void> {
  const res = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/draft/delete?access_token=${encodeURIComponent(token)}`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify({ media_id: mediaId }),
    throw: false,
  });
  const data = res.json as { errcode?: number; errmsg?: string };
  if (data?.errcode && data.errcode !== 0) {
    throw new Error(formatWeChatApiError(data.errcode, data.errmsg || "删除草稿失败"));
  }
}

/** Lists permanent materials in WeChat MP library (`cgi-bin/material/batchget_material`). */
export async function batchGetWeChatMaterials(
  token: string,
  type: "image" | "news" | "video" | "voice" = "image",
  offset = 0,
  count = 20
): Promise<{ totalCount: number; items: WeChatMaterialItem[] }> {
  const res = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/material/batchget_material?access_token=${encodeURIComponent(token)}`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify({ type, offset, count }),
    throw: false,
  });
  const data = res.json as {
    total_count?: number;
    item?: WeChatMaterialItem[];
    errcode?: number;
    errmsg?: string;
  };
  if (data?.errcode && data.errcode !== 0) {
    throw new Error(formatWeChatApiError(data.errcode, data.errmsg || "获取永久素材列表失败"));
  }
  return {
    totalCount: data?.total_count ?? 0,
    items: data?.item ?? [],
  };
}

/** Fetches binary bytes of a permanent WeChat image material (`cgi-bin/material/get_material`). */
export async function getWeChatMaterialBinary(
  token: string,
  mediaId: string
): Promise<ArrayBuffer | null> {
  const res = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/material/get_material?access_token=${encodeURIComponent(token)}`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify({ media_id: mediaId }),
    throw: false,
  });
  if (res.status !== 200 || !res.arrayBuffer) return null;
  if ((res.text || "").trimStart().startsWith("{")) return null;
  return res.arrayBuffer;
}

/** Uploads an image as permanent material (`type=image`) returning `{ media_id, url }`. */
export async function uploadWeChatPermanentImage(
  token: string,
  filename: string,
  mimeType: string,
  bytes: ArrayBuffer
): Promise<{ media_id: string; url: string }> {
  const { contentType, body } = await buildMultipartBody("media", filename, mimeType, bytes);
  const res = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(token)}&type=image`,
    method: "POST",
    contentType,
    body,
    throw: false,
  });
  const data = res.json as { media_id?: string; url?: string; errcode?: number; errmsg?: string };
  if (!data?.media_id) {
    throw new Error(formatWeChatApiError(data?.errcode ?? res.status, data?.errmsg ?? "上传永久素材失败"));
  }
  return { media_id: data.media_id, url: data.url || "" };
}

/** Fetches first permanent image material ID as fallback cover (matching NoteToMP `getDefaultCover`). */
export async function getDefaultWeChatCoverMediaId(token: string): Promise<string> {
  try {
    const res = await batchGetWeChatMaterials(token, "image", 0, 1);
    return res.items[0]?.media_id || "";
  } catch {
    return "";
  }
}

export interface WeChatPublishOptions {
  coverFile?: File | null;
  imageFrameConfig?: WeChatImageFrameConfig | null;
  watermarkImage?: string;
}

/**
 * Direct push to official WeChat MP Draftbox (`cgi-bin/draft/add`).
 * Uploads cover thumb material + all local/diagram images inside article HTML, then saves draft.
 */
export async function publishNoteToWeChatDraft(
  app: App,
  account: WeChatMpAccount,
  meta: WeChatArticleMeta,
  inlinedHtml: string,
  localImages: WeChatLocalImageRef[],
  onProgress?: (step: string) => void,
  coverFileOrOpts?: File | WeChatPublishOptions | null
): Promise<{ mediaId: string; thumbMediaId: string; uploadedImages: number }> {
  const publishOpts: WeChatPublishOptions =
    coverFileOrOpts && ("coverFile" in coverFileOrOpts || "imageFrameConfig" in coverFileOrOpts || "watermarkImage" in coverFileOrOpts)
      ? coverFileOrOpts
      : { coverFile: (coverFileOrOpts as File | null | undefined) ?? null };
  const coverFile = publishOpts.coverFile ?? null;

  onProgress?.("正在校验公众号凭据并获取 Access Token…");
  const token = await getWeChatAccessToken(account.appid, account.secret);

  let html = inlinedHtml;
  let uploadedImages = 0;

  // Upload body local vault images (with optional watermark + framed composite matching NoteToMP)
  for (const img of localImages) {
    onProgress?.(`正在上传正文配图：${img.path}…`);
    const loaded = await readImageBytesForUpload(app, img.path);
    if (!loaded) continue;
    let bytes = loaded.bytes;
    let filename = loaded.filename;
    let mime = loaded.mime;

    if (publishOpts.watermarkImage) {
      bytes = await applyVaultImageWatermark(app, bytes, mime, publishOpts.watermarkImage);
    }
    if (publishOpts.imageFrameConfig && !meta.disableImageBackground) {
      const framed = await renderFramedImageToBytes(bytes, mime, publishOpts.imageFrameConfig);
      if (framed) {
        bytes = framed.bytes;
        mime = framed.mime;
        filename = filename.replace(/\.[^.]+$/, "") + framed.filenameSuffix;
      }
    }

    const up = await uploadWeChatImage(token, filename, mime, bytes, "article");
    if (up.url) {
      html = html.split(img.resUrl).join(up.url);
      uploadedImages += 1;
    }
  }

  // Also upload any embedded data:image/png Mermaid diagrams
  const dataImgMatches = Array.from(new Set(html.match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) ?? []));
  for (let i = 0; i < dataImgMatches.length; i++) {
    const uri = dataImgMatches[i];
    onProgress?.(`正在上传图表图片 (${i + 1}/${dataImgMatches.length})…`);
    const loaded = await readImageBytesForUpload(app, uri);
    if (!loaded) continue;
    const up = await uploadWeChatImage(token, `diagram-${i + 1}.png`, "image/png", loaded.bytes, "article");
    if (up.url) {
      html = html.split(uri).join(up.url);
      uploadedImages += 1;
    }
  }

  // Cover thumbnail upload (`thumb_media_id` is required by WeChat draft/add)
  let thumbMediaId = meta.thumbMediaId?.trim() || "";
  if (!thumbMediaId) {
    let coverLoaded: { bytes: ArrayBuffer; filename: string; mime: string } | null = null;
    if (coverFile) {
      onProgress?.("正在上传选定封面图至公众号素材库…");
      coverLoaded = {
        bytes: await coverFile.arrayBuffer(),
        filename: coverFile.name || "cover.jpg",
        mime: coverFile.type || extToMime(coverFile.name || "cover.jpg"),
      };
    } else {
      const coverCandidate = meta.cover.trim() || localImages[0]?.path || "";
      if (coverCandidate) {
        onProgress?.("正在上传封面图至公众号素材库…");
        coverLoaded = await readImageBytesForUpload(app, coverCandidate);
        if (!coverLoaded) {
          throw new Error(`无法读取封面图：${coverCandidate}`);
        }
      }
    }

    if (coverLoaded) {
      const coverUp = await uploadWeChatImage(
        token,
        coverLoaded.filename,
        coverLoaded.mime,
        coverLoaded.bytes,
        "thumb"
      );
      thumbMediaId = coverUp.media_id || "";
    } else {
      onProgress?.("未指定封面，正在尝试使用公众号素材库默认封面…");
      thumbMediaId = await getDefaultWeChatCoverMediaId(token);
    }
  }

  if (!thumbMediaId) {
    throw new Error("请点击左侧「+ 添加封面」选择封面图片，或确保公众号永久素材库至少有 1 张图片");
  }

  onProgress?.("正在创建微信公众号草稿…");
  const draftPayload = {
    articles: [
      {
        title: meta.title || "未命名文章",
        author: meta.author || "",
        digest: (meta.digest || "").slice(0, 120),
        content: html,
        content_source_url: meta.contentSourceUrl || "",
        thumb_media_id: thumbMediaId,
        ...(meta.picCrop235_1 ? { pic_crop_235_1: meta.picCrop235_1 } : {}),
        ...(meta.picCrop1_1 ? { pic_crop_1_1: meta.picCrop1_1 } : {}),
        need_open_comment: meta.needOpenComment ? 1 : 0,
        only_fans_can_comment: meta.onlyFansCanComment ? 1 : 0,
      },
    ],
  };

  const draftRes = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify(draftPayload),
    throw: false,
  });
  const draftData = draftRes.json as {
    media_id?: string;
    errcode?: number;
    errmsg?: string;
  };
  if (!draftData?.media_id) {
    throw new Error(
      formatWeChatApiError(draftData?.errcode ?? draftRes.status, draftData?.errmsg ?? "创建草稿失败")
    );
  }
  new Notice(`已成功推送至微信公众号草稿箱（media_id: ${draftData.media_id.slice(0, 12)}…）`);
  return { mediaId: draftData.media_id, thumbMediaId, uploadedImages };
}

/** Pushes 1..8 prepared articles in a single merged multi-article WeChat draft (`draft/add`). */
export async function publishMultiArticlesToWeChatDraft(
  account: WeChatMpAccount,
  articles: Array<{ meta: WeChatArticleMeta; html: string; thumbMediaId: string }>
): Promise<{ mediaId: string }> {
  if (!articles.length) throw new Error("没有可合并发布的文章");
  const token = await getWeChatAccessToken(account.appid, account.secret);
  const payload = {
    articles: articles.slice(0, 8).map((item) => ({
      title: item.meta.title || "未命名文章",
      author: item.meta.author || "",
      digest: (item.meta.digest || "").slice(0, 120),
      content: item.html,
      content_source_url: item.meta.contentSourceUrl || "",
      thumb_media_id: item.thumbMediaId,
      ...(item.meta.picCrop235_1 ? { pic_crop_235_1: item.meta.picCrop235_1 } : {}),
      ...(item.meta.picCrop1_1 ? { pic_crop_1_1: item.meta.picCrop1_1 } : {}),
      need_open_comment: item.meta.needOpenComment ? 1 : 0,
      only_fans_can_comment: item.meta.onlyFansCanComment ? 1 : 0,
    })),
  };
  const draftRes = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify(payload),
    throw: false,
  });
  const draftData = draftRes.json as { media_id?: string; errcode?: number; errmsg?: string };
  if (!draftData?.media_id) {
    throw new Error(
      formatWeChatApiError(draftData?.errcode ?? draftRes.status, draftData?.errmsg ?? "创建多图文草稿失败")
    );
  }
  return { mediaId: draftData.media_id };
}

/** Prepares a single article's HTML & thumb_media_id without creating a draft yet (for MergePubview). */
export async function prepareSingleArticleForMerge(
  app: App,
  account: WeChatMpAccount,
  meta: WeChatArticleMeta,
  inlinedHtml: string,
  localImages: WeChatLocalImageRef[],
  publishOpts: WeChatPublishOptions = {}
): Promise<{ meta: WeChatArticleMeta; html: string; thumbMediaId: string }> {
  const token = await getWeChatAccessToken(account.appid, account.secret);
  let html = inlinedHtml;

  for (const img of localImages) {
    const loaded = await readImageBytesForUpload(app, img.path);
    if (!loaded) continue;
    let bytes = loaded.bytes;
    let filename = loaded.filename;
    let mime = loaded.mime;
    if (publishOpts.watermarkImage) {
      bytes = await applyVaultImageWatermark(app, bytes, mime, publishOpts.watermarkImage);
    }
    if (publishOpts.imageFrameConfig && !meta.disableImageBackground) {
      const framed = await renderFramedImageToBytes(bytes, mime, publishOpts.imageFrameConfig);
      if (framed) {
        bytes = framed.bytes;
        mime = framed.mime;
        filename = filename.replace(/\.[^.]+$/, "") + framed.filenameSuffix;
      }
    }
    const up = await uploadWeChatImage(token, filename, mime, bytes, "article");
    if (up.url) html = html.split(img.resUrl).join(up.url);
  }

  let thumbMediaId = meta.thumbMediaId?.trim() || "";
  if (!thumbMediaId) {
    const coverCandidate = meta.cover.trim() || localImages[0]?.path || "";
    if (coverCandidate) {
      const coverLoaded = await readImageBytesForUpload(app, coverCandidate);
      if (coverLoaded) {
        const coverUp = await uploadWeChatImage(
          token,
          coverLoaded.filename,
          coverLoaded.mime,
          coverLoaded.bytes,
          "thumb"
        );
        thumbMediaId = coverUp.media_id || "";
      }
    }
    if (!thumbMediaId) thumbMediaId = await getDefaultWeChatCoverMediaId(token);
  }
  if (!thumbMediaId) {
    throw new Error(`文章「${meta.title}」缺少封面图且公众号素材库为空`);
  }
  return { meta, html, thumbMediaId };
}

/**
 * Exports standalone HTML document for NoteToMP `导出` button.
 */
export function exportWeChatStandaloneHtml(title: string, inlinedHtml: string): void {
  const safeTitle = (title || "wechat-article").replace(/[\\/:*?"<>|]/g, "_").trim() || "wechat-article";
  const doc = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle}</title>
</head>
<body style="margin:0;padding:24px;background:#f5f5f5;">
<div style="max-width:677px;margin:0 auto;background:#ffffff;padding:20px;box-sizing:border-box;">
${inlinedHtml}
</div>
</body>
</html>`;
  const blob = new Blob([doc], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeTitle}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Uploads multiple images as WeChat permanent `image` materials and creates a `newspic` (贴图/小绿书) draft.
 */
export async function publishImagesToWeChatDraft(
  account: WeChatMpAccount,
  meta: Pick<WeChatArticleMeta, "title" | "digest" | "needOpenComment" | "onlyFansCanComment">,
  images: Array<{ bytes: ArrayBuffer; filename: string; mime: string }>,
  onProgress?: (step: string) => void
): Promise<{ mediaId: string; uploadedImages: number }> {
  if (!images.length) {
    throw new Error("当前笔记没有可发布的图片（贴图/小绿书至少需要 1 张图片）");
  }
  onProgress?.("正在校验公众号凭据并获取 Access Token…");
  const token = await getWeChatAccessToken(account.appid, account.secret);

  const imageList: Array<{ image_media_id: string }> = [];
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    onProgress?.(`正在上传贴图素材 (${i + 1}/${images.length})…`);
    const formBoundary = `----VaultPilotImg${Date.now().toString(16)}${i}`;
    const enc = new TextEncoder();
    const header = enc.encode(
      `--${formBoundary}\r\nContent-Disposition: form-data; name="media"; filename="${img.filename.replace(/"/g, "_")}"\r\nContent-Type: ${img.mime}\r\n\r\n`
    );
    const footer = enc.encode(`\r\n--${formBoundary}--\r\n`);
    const body = new Uint8Array(header.length + img.bytes.byteLength + footer.length);
    body.set(header, 0);
    body.set(new Uint8Array(img.bytes), header.length);
    body.set(footer, header.length + img.bytes.byteLength);

    const upRes = await requestUrl({
      url: `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(token)}&type=image`,
      method: "POST",
      contentType: `multipart/form-data; boundary=${formBoundary}`,
      body: body.buffer,
      throw: false,
    });
    const upData = upRes.json as { media_id?: string; errcode?: number; errmsg?: string };
    if (!upData?.media_id) {
      throw new Error(
        formatWeChatApiError(upData?.errcode ?? upRes.status, upData?.errmsg ?? "上传贴图素材失败")
      );
    }
    imageList.push({ image_media_id: upData.media_id });
  }

  onProgress?.("正在创建微信公众号贴图草稿…");
  const draftPayload = {
    articles: [
      {
        article_type: "newspic",
        title: (meta.title || "未命名贴图").slice(0, 64),
        content: (meta.digest || "").slice(0, 1000),
        image_info: {
          image_list: imageList,
        },
        need_open_comment: meta.needOpenComment ? 1 : 0,
        only_fans_can_comment: meta.onlyFansCanComment ? 1 : 0,
      },
    ],
  };

  const draftRes = await requestUrl({
    url: `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`,
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify(draftPayload),
    throw: false,
  });
  const draftData = draftRes.json as {
    media_id?: string;
    errcode?: number;
    errmsg?: string;
  };
  if (!draftData?.media_id) {
    throw new Error(
      formatWeChatApiError(draftData?.errcode ?? draftRes.status, draftData?.errmsg ?? "创建贴图草稿失败")
    );
  }
  new Notice(`已成功推送 ${imageList.length} 张贴图至公众号草稿箱`);
  return { mediaId: draftData.media_id, uploadedImages: imageList.length };
}
