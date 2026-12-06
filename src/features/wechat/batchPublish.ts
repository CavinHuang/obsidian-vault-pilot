import { App, normalizePath, TFile } from "obsidian";

export const PUBLISH_LIST_FIELD = "发布列表";
export const MERGE_PUBLISH_FIELD = "合并发布";
export const ACCOUNT_FIELD = "公众号";
export const MAX_BATCH_NOTES = 8;

function resolveNoteRef(app: App, sourcePath: string, raw: unknown): TFile | null {
  if (typeof raw !== "string") return null;
  let link = raw.trim().replace(/^!?\[\[/, "").replace(/\]\]$/, "");
  link = link.split("|")[0].split("#")[0].trim();
  if (!link) return null;

  const direct = app.vault.getAbstractFileByPath(normalizePath(link));
  if (direct instanceof TFile) return direct;

  const dest = app.metadataCache.getFirstLinkpathDest(link, sourcePath);
  return dest instanceof TFile ? dest : null;
}

/** Extracts up to 8 deduplicated Markdown notes from frontmatter `发布列表`. */
export function resolvePublishListFromFrontmatter(
  app: App,
  frontmatter: Record<string, unknown> | undefined,
  sourcePath: string
): TFile[] {
  if (!frontmatter) return [];
  const rawList = frontmatter[PUBLISH_LIST_FIELD];
  if (rawList === undefined || rawList === null) return [];

  const entries: unknown[] = [];
  for (const item of Array.isArray(rawList) ? rawList : [rawList]) {
    if (Array.isArray(item)) entries.push(...item);
    else entries.push(item);
  }

  const notes: TFile[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (notes.length >= MAX_BATCH_NOTES) break;
    const note = resolveNoteRef(app, sourcePath, entry);
    if (!note || note.extension.toLowerCase() !== "md") continue;
    if (seen.has(note.path)) continue;
    seen.add(note.path);
    notes.push(note);
  }
  return notes;
}

/** Convenience helper reading `发布列表` directly from file metadata cache. */
export function resolvePublishList(app: App, file: TFile): TFile[] {
  const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
  return resolvePublishListFromFrontmatter(app, fm, file.path);
}

/** Reads `合并发布` frontmatter boolean (defaults to true, matching NoteToMP). */
export function resolveMerge(app: App, file: TFile): boolean {
  const fm = app.metadataCache.getFileCache(file)?.frontmatter;
  const raw = fm?.[MERGE_PUBLISH_FIELD];
  if (raw === undefined || raw === null) return true;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") return raw.trim().toLowerCase() !== "false";
  return Boolean(raw);
}

/** Reads `公众号` frontmatter value for batch publishing. */
export function resolveAccount(app: App, file: TFile): string | undefined {
  const fm = app.metadataCache.getFileCache(file)?.frontmatter;
  const raw = fm?.[ACCOUNT_FIELD];
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (typeof val !== "string") return undefined;
  const clean = val.trim();
  return clean || undefined;
}
