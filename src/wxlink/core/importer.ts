/** Import messages into the vault: daily conversation note + attachment storage + article notes */
import type { App } from 'obsidian';
import { TFolder } from 'obsidian';
import { parseXUrl } from '../../core/XArticleFetcher';
import type { ArticleAsset, InboundMessage } from './types';
import type { HttpTransport } from './http';
import { extractLinks, fetchArticle, type HtmlParser } from './article';
import { detectImageExt } from './crypto';
import { t } from '../i18n';

/** Article fetch budgets: generous enough that a healthy fetch never hits them,
 *  they only cap the pathological case. */
const ARTICLE_LINK_BUDGET_MS = 45_000;
const ARTICLE_PHASE_BUDGET_MS = 90_000;

export interface ImportArticleUrlOptions {
  articleFolder: string;
  groupArticlesByAccount: boolean;
  sender?: string;
  timeMs?: number;
  parseHtml?: HtmlParser;
  xTransport?: HttpTransport;
  deadline?: number;
}

export interface ImportSettings {
  inboxFolder: string; // inbox (daily notes)
  dailyNotes?: boolean; // defaults on for existing callers
  attachmentFolder: string; // attachments
  articleFolder: string; // official-account articles
  /** folder for explicitly marked plain-text notes; defaults to <inboxFolder>/notes */
  singleNoteFolder?: string;
  /** first line must match this marker exactly to create a plain-text note */
  singleNoteMarker?: string;
  fetchArticles: boolean;
  linkFetchScope?: 'all' | 'linkOnly'; // omitted by older callers: fetch all links
  groupArticlesByAccount: boolean; // one subfolder per official account under articleFolder
  parseHtml?: HtmlParser; // injected in tests; the plugin uses the browser DOMParser
  xTransport?: HttpTransport; // preferred transport for X/Twitter APIs & media (honors system proxy)
}

export interface ImportResult {
  appended: boolean;
  dailyNote: string; // path of the daily conversation note the entry was appended to
  articleAssets: ArticleAsset[]; // saved article notes with the directory holding their images
  /** a marked plain-text message saved separately, while its daily entry links here */
  singleNote: { title: string; note: string; reused: boolean } | null;
  /** saved attachments: media kind + vault path (the receipt names each by kind) */
  attachments: { kind: 'image' | 'video' | 'audio' | 'file'; path: string }[];
  /** failed attachments as "name (reason)" — CDN download failures and vault write failures alike */
  attachmentFailures: string[];
  linkCount: number; // links selected for fetching; skipped links are not failures
  articleFailures: string[]; // short reasons for links whose article note could not be created
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function dayStamp(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timeOfDay(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Obsidian date-time property in the same local time used by the daily note. */
function receivedAt(ts: number): string {
  return `${dayStamp(ts)}T${timeOfDay(ts)}:${pad(new Date(ts).getSeconds())}`;
}

/** Replace characters that are invalid in file names */
export function sanitizeFileName(name: string): string {
  return name.replace(/[\r\n\\/:*?"<>|#^[\]]/g, '_').trim() || 'untitled';
}

/**
 * Return the body after a complete first-line marker, or null when the first
 * line is anything else. Only the line-ending that terminates the marker is
 * removed; the rest of the text stays byte-for-byte as received.
 */
export function stripSingleNoteMarker(text: string, marker: string): string | null {
  const newline = text.indexOf('\n');
  const firstLine = (newline < 0 ? text : text.slice(0, newline)).replace(/\r$/, '');
  if (!marker || firstLine !== marker) return null;
  return newline < 0 ? '' : text.slice(newline + 1);
}

/** Stable content fingerprint used only to find a previously saved message. */
async function sourceHash(text: string): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function noteTitle(body: string): string {
  const first = body.split(/\r?\n/).find((line) => line.trim())?.trim() ?? 'untitled';
  const chars = Array.from(first);
  return chars.length > 20 ? `${chars.slice(0, 20).join('')}…` : first || 'untitled';
}

function storedSourceHash(note: string): string {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(note)?.[1] ?? '';
  return /^(?:wxlink|welink)_source_hash:\s*([a-f0-9]+)\s*$/m.exec(frontmatter)?.[1] ?? '';
}

/** Find a same-day note created from the exact same incoming text, without reading or changing its body. */
async function findExistingSingleNote(app: App, folder: string, date: string, hash: string): Promise<string | null> {
  try {
    const files = (await app.vault.adapter.list(folder)).files;
    for (const path of files) {
      if (!path.startsWith(`${folder}/${date} `) || !path.endsWith('.md')) continue;
      try {
        if (storedSourceHash(await app.vault.adapter.read(path)) === hash) return path;
      } catch {
        // A concurrently deleted/unreadable note cannot be reused. Continue to a new safe path.
      }
    }
  } catch {
    // Listing is only a reuse optimization. The create path below still avoids overwrites.
  }
  return null;
}

async function saveSingleNote(
  app: App,
  folder: string,
  timeMs: number,
  body: string,
): Promise<{ title: string; note: string; reused: boolean }> {
  await ensureFolder(app, folder);
  const title = noteTitle(body);
  const hash = await sourceHash(body);
  const date = dayStamp(timeMs);
  const existing = await findExistingSingleNote(app, folder, date, hash);
  if (existing) return { title, note: existing, reused: true };

  const rawPath = `${folder}/${date} ${sanitizeFileName(title)}.md`;
  const notePath = await uniquePath(app, rawPath);
  const note = [
    '---',
    `wxlink_source_hash: ${hash}`,
    '---',
    '',
    body,
  ].join('\n');
  await app.vault.create(notePath, note);
  return { title, note: notePath, reused: false };
}

/**
 * When the target already exists (e.g. two attachments with the same
 * generated name arriving in the same second), insert _1 / _2 / ... before
 * the extension so nothing silently overwrites anything else.
 */
async function uniquePath(app: App, path: string): Promise<string> {
  if (!(await app.vault.adapter.exists(path))) return path;
  const dot = path.lastIndexOf('.');
  const stem = dot > 0 ? path.slice(0, dot) : path;
  const ext = dot > 0 ? path.slice(dot) : '';
  for (let i = 1; ; i++) {
    const candidate = `${stem}_${i}${ext}`;
    if (!(await app.vault.adapter.exists(candidate))) return candidate;
  }
}

async function ensureFolder(app: App, folder: string): Promise<void> {
  if (!folder) return;
  if (await app.vault.adapter.exists(folder)) return;
  const parts = folder.split('/').filter(Boolean);
  let cur = '';
  for (const p of parts) {
    cur = cur ? `${cur}/${p}` : p;
    if (!(await app.vault.adapter.exists(cur))) {
      await app.vault.createFolder(cur);
    }
  }
  void TFolder;
}
export { ensureFolder };

/**
 * Fetch a single article URL (WeChat Official Account, X/Twitter, or generic web page),
 * localize inline images into <articleFolder>[/<account>]/assets/, and create/overwrite the Markdown note.
 */
export async function importArticleUrl(
  app: App,
  transport: HttpTransport,
  url: string,
  opts: ImportArticleUrlOptions,
): Promise<ArticleAsset> {
  const timeMs = opts.timeMs ?? Date.now();
  const deadline = opts.deadline ?? (Date.now() + ARTICLE_LINK_BUDGET_MS);
  const baseFolder = opts.articleFolder.replace(/^\/+|\/+$/g, '') || 'WXLink/articles';
  const info = await fetchArticle(transport, url, opts.parseHtml, deadline, opts.xTransport);
  const title = info.title;
  // optional per-account grouping: <articleFolder>/<account>/; article images always stay
  // inside the article tree in an assets subdir (chat attachments use attachmentFolder)
  const accountDir =
    opts.groupArticlesByAccount && info.account ? `/${sanitizeFileName(info.account)}` : '';
  const xPost = parseXUrl(url);
  const xSuffix = xPost ? ` (X ${xPost.kind} ${xPost.id})` : '';
  const noteDir = `${baseFolder}${accountDir}`;
  const notePath = `${noteDir}/${dayStamp(timeMs)} ${sanitizeFileName(title)}${xSuffix}.md`;
  const mediaFolder = `${noteDir}/assets`;

  if (await app.vault.adapter.exists(notePath)) {
    // re-sent link: overwrite with the freshly fetched content instead of
    // silently skipping. Delete the old note's downloaded images first so
    // re-imports don't accumulate orphans (remote ![image](url) links are
    // URLs, not vault files, and stay untouched)
    try {
      const old = await app.vault.adapter.read(notePath);
      for (const m of old.matchAll(/!\[\[([^\]|#]+)\]\]/g)) {
        if (m[1].startsWith(`${mediaFolder}/`)) {
          try {
            await app.vault.adapter.remove(m[1]);
          } catch {
            /* orphan cleanup is best-effort */
          }
        }
      }
      await app.vault.adapter.remove(notePath);
    } catch {
      /* overwrite is best-effort; a leftover note is cosmetic */
    }
  }
  await ensureFolder(app, mediaFolder);

  // store downloaded images next to the other media, then resolve placeholders
  const base = `${dayStamp(timeMs)}_${timeOfDay(timeMs).replace(':', '')}`;
  let body = info.markdown;
  let savedAssets = 0;
  for (let i = 0; i < info.images.length; i++) {
    const img = info.images[i];
    const ph = `![[img:${i}]]`;
    if (img.data) {
      const path = await uniquePath(app, `${mediaFolder}/${base}_article${i}.${img.ext}`);
      try {
        const ab = img.data.buffer.slice(
          img.data.byteOffset,
          img.data.byteOffset + img.data.byteLength,
        ) as ArrayBuffer;
        await app.vault.adapter.writeBinary(path, ab);
        savedAssets++;
        body = body.split(ph).join(`![[${path}]]`);
        continue;
      } catch {
        /* fall through to a remote link */
      }
    }
    body = body.split(ph).join(`![image](${img.url})`);
  }
  const note = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `source: ${JSON.stringify(url)}`,
    `received_at: ${receivedAt(timeMs)}`,
    `sender: ${JSON.stringify(opts.sender ?? 'vaultpilot')}`,
    `description: ${JSON.stringify(info.description.replace(/\s+/g, ' ').trim())}`,
    '---',
    '',
    body,
    '',
  ].join('\n');
  await app.vault.create(notePath, note);
  return { title, note: notePath, url, assetsDir: mediaFolder, assetCount: savedAssets };
}

export async function importMessage(
  app: App,
  transport: HttpTransport,
  msg: InboundMessage,
  settings: ImportSettings,
): Promise<ImportResult> {
  const result: ImportResult = {
    appended: false,
    dailyNote: '',
    articleAssets: [],
    singleNote: null,
    attachments: [],
    attachmentFailures: msg.attachmentFailures.map((f) => `${f.name} (${f.reason})`),
    linkCount: 0,
    articleFailures: [],
  };

  if (settings.dailyNotes !== false) await ensureFolder(app, settings.inboxFolder);
  await ensureFolder(app, settings.attachmentFolder);
  await ensureFolder(app, settings.articleFolder);

  const lines: string[] = [];
  lines.push(`**${timeOfDay(msg.timeMs)}** · ${t('importer.received')}`);

  const singleNoteFolder = settings.singleNoteFolder ?? `${settings.inboxFolder}/notes`;
  const markedBody = stripSingleNoteMarker(msg.text, settings.singleNoteMarker ?? '#单独保存');
  // Explicit text capture takes priority over automatic link fetching.
  // Attachment messages retain their existing import behavior.
  const importedText = markedBody ?? msg.text;

  // links -> full article notes first, so the body shows the title link instead of the raw URL
  const links = extractLinks(importedText);
  let display = importedText.trim();
  const captureText = markedBody !== null && !msg.attachments.length;
  if (captureText && markedBody.trim()) {
    result.singleNote = await saveSingleNote(app, singleNoteFolder, msg.timeMs, markedBody);
    display = `[[${result.singleNote.note.replace(/\.md$/, '')}|${result.singleNote.title}]]`;
  }
  const tokens = importedText.trim().split(/\s+/);
  const isLinkOnly = links.length > 0 && tokens.length === links.length && tokens.every((token, i) => token === links[i]);
  if (!captureText && settings.fetchArticles && links.length && (settings.linkFetchScope !== 'linkOnly' || isLinkOnly)) {
    // counted only when fetching is on: the receipt reports "failed: unknown"
    // for links that produced neither a note nor a reason, and a link nobody
    // ever tried to fetch is not a failure
    result.linkCount = links.length;
    // The poll loop is serial, so this phase holds back the inbox entry, the
    // receipt and the typing indicator for this round. Bound it: a normal
    // article takes a few seconds, so a link that blows the per-link budget
    // falls back to the raw URL instead of stalling the loop for minutes.
    const phaseDeadline = Date.now() + ARTICLE_PHASE_BUDGET_MS;
    for (const url of links.slice(0, 5)) {
      try {
        const deadline = Math.min(Date.now() + ARTICLE_LINK_BUDGET_MS, phaseDeadline);
        const asset = await importArticleUrl(app, transport, url, {
          articleFolder: settings.articleFolder,
          groupArticlesByAccount: settings.groupArticlesByAccount,
          sender: msg.from,
          timeMs: msg.timeMs,
          parseHtml: settings.parseHtml,
          xTransport: settings.xTransport,
          deadline,
        });
        result.articleAssets.push(asset);
        display = display.split(url).join(`[[${asset.note.replace(/\.md$/, '')}|《${asset.title}》]]`);
      } catch (e) {
        // a failed article note must not break the inbox entry, but the user
        // should learn why (e.g. http 503, no title on the page)
        result.articleFailures.push(String((e as Error)?.message ?? e));
      }
    }
  }
  if (display) lines.push('', ...quoteBlock(display));

  // store attachments (rendered inline, inside the quote)
  for (const att of msg.attachments) {
    let ext = att.name.includes('.') ? att.name.split('.').pop() : '';
    // images arrive as nameless .bin from the CDN: identify jpg/png/gif/webp by magic bytes
    if (att.kind === 'image') ext = ext && ext !== 'bin' ? ext : detectImageExt(att.data);
    const base = `${dayStamp(msg.timeMs)}_${timeOfDay(msg.timeMs).replace(':', '')}`;
    const rawPath = `${settings.attachmentFolder}/${base}_${sanitizeFileName(att.name.replace(/\.[^.]+$/, '') || att.kind)}.${ext || 'bin'}`;
    const path = await uniquePath(app, rawPath);
    try {
      // writeBinary needs an ArrayBuffer; slice out the exact region from the Uint8Array view
      const ab = att.data.buffer.slice(att.data.byteOffset, att.data.byteOffset + att.data.byteLength) as ArrayBuffer;
      await app.vault.adapter.writeBinary(path, ab);
      result.attachments.push({ kind: att.kind, path });
      // audio is embedded so transcoded voice messages render as an inline
      // player (.wav); a .silk fallback has no renderer, so it stays a link
      const embed =
        att.kind === 'image' || (att.kind === 'audio' && path.endsWith('.wav'))
          ? `![[${path}]]`
          : `[[${path}|${att.name}]]`;
      lines.push('', ...quoteBlock(embed));
    } catch (e) {
      result.attachmentFailures.push(`${att.name} (${String((e as Error)?.message ?? e)})`);
      lines.push('', ...quoteBlock(t('importer.attachFailed', { name: att.name })));
    }
  }

  // append to today's conversation note (sender goes in frontmatter so agents can look up the recipient ID)
  if (settings.dailyNotes !== false) {
    result.dailyNote = `${settings.inboxFolder}/${dayStamp(msg.timeMs)}.md`;
    result.appended = await appendDaily(app, settings.inboxFolder, msg.timeMs, msg.from, lines);
  }
  return result;
}

/** Wrap a message body as a markdown quote block so entries read as distinct bubbles */
export function quoteBlock(text: string): string[] {
  return text
    .trim()
    .split('\n')
    .map((l) => `> ${l}`);
}

/** Append one block to the daily conversation note; creates it with a header when missing */
async function appendDaily(app: App, inboxFolder: string, timeMs: number, sender: string, lines: string[]): Promise<boolean> {
  const dailyPath = `${inboxFolder}/${dayStamp(timeMs)}.md`;
  const block = lines.join('\n') + '\n\n';
  try {
    if (await app.vault.adapter.exists(dailyPath)) {
      // append the new block only; rewriting the whole file would read it back
      // first, which on iCloud-synced vaults can race a stale copy and lose entries
      await app.vault.adapter.append(dailyPath, block);
    } else {
      // sender goes in frontmatter so agents can look up the recipient ID
      const header = `---\ndate: ${dayStamp(timeMs)}\nsender: ${sender}\n---\n\n# ${t('importer.inboxTitle', { date: dayStamp(timeMs) })}\n\n`;
      await app.vault.adapter.write(dailyPath, header + block);
    }
    return true;
  } catch {
    return false;
  }
}

/** Record a successful outbound send in the daily conversation note (media links its attachment copy) */
export async function appendOutbound(app: App, inboxFolder: string, timeMs: number, sender: string, lines: string[]): Promise<void> {
  await appendDaily(app, inboxFolder, timeMs, sender, lines);
}
