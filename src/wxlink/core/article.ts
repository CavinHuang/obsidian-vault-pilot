/** Official-account/web article fetch: full body to markdown, inline images downloaded */
import type { HttpTransport } from './http';
import { bodyTextAuto } from './http';
import { buildXImageDownloadCandidates, fetchXContent, isXUrl } from '../../core/XArticleFetcher';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

/** Per-request idle timeouts; the caller's deadline caps the total. */
const PAGE_TIMEOUT_MS = 20_000;
const IMAGE_TIMEOUT_MS = 20_000;

export interface ArticleImage {
  url: string;
  ext: string;
  /** downloaded bytes; null when the download failed (the note keeps a remote link) */
  data: Uint8Array | null;
}

export interface ArticleInfo {
  url: string;
  title: string;
  description: string;
  /** official-account name from #js_name; '' for non-WeChat pages (not grouped) */
  account: string;
  /** markdown body; images appear as ![[img:N]] placeholders until the caller resolves them */
  markdown: string;
  images: ArticleImage[];
}

/** Injectable HTML parser: the plugin uses the browser DOMParser; tests inject linkedom */
export type HtmlParser = (html: string) => Document;

/** Extract links from message text */
export function extractLinks(text: string): string[] {
  const out: string[] = [];
  const re = /https?:\/\/[^\s<>"'，。、！？；：）》】」”]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push(m[0].replace(/[.,!?;:]+$/, ''));
  }
  return out;
}

/**
 * Fetch an article and convert it to markdown. WeChat official-account pages keep
 * the body in #js_content or text_page_info.content and lazy-load images via
 * data-src; generic pages fall back to <body>. Throws an Error with a short
 * reason on failure, so callers can tell the user why (e.g. "http 503").
 *
 * `deadline` (absolute ms) bounds the whole fetch: per-request idle timeouts do
 * not bound the total, so without it one message could occupy the importer for
 * minutes and hold back the inbox entry.
 */
export async function fetchArticle(
  transport: HttpTransport,
  url: string,
  parseHtml?: HtmlParser,
  deadline = Infinity,
  xTransport?: HttpTransport,
): Promise<ArticleInfo> {
  const budget = Math.min(PAGE_TIMEOUT_MS, deadline - Date.now());
  if (budget <= 0) throw new Error('article fetch deadline exceeded');
  if (isXUrl(url)) {
    const activeTransport = xTransport ?? transport;
    const X_ARTICLE_IMAGE_CAP = 30;
    const xFetcher = async (
      targetUrl: string,
      headers: Record<string, string>,
      timeoutMs: number,
    ): Promise<{ status: number; text: string }> => {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('article fetch deadline exceeded');
      const resp = await activeTransport.get(targetUrl, headers, Math.min(timeoutMs, left));
      return { status: resp.status, text: await bodyTextAuto(resp) };
    };
    const xInfo = await fetchXContent(url, xFetcher, {
      timeoutMs: budget,
      imageTokenMode: 'wxlink',
      maxImages: X_ARTICLE_IMAGE_CAP,
    });
    const xImages: ArticleImage[] = xInfo.imageUrls.slice(0, X_ARTICLE_IMAGE_CAP).map((imgUrl) => ({
      url: imgUrl,
      ext: imageExt(imgUrl),
      data: null,
    }));
    await downloadImages(activeTransport, xImages, deadline);
    return {
      url: xInfo.url,
      title: xInfo.title,
      description: xInfo.description,
      account: '',
      markdown: xInfo.markdown,
      images: xImages,
    };
  }
  const resp = await transport.get(
    url,
    {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml',
      // ask for an uncompressed body; bodyTextAuto gunzips as a fallback
      'Accept-Encoding': 'identity',
    },
    budget,
  );
  if (resp.status !== 200) throw new Error(`http ${resp.status}`);
  const rawHtml = await bodyTextAuto(resp);
  const html = stripScripts(rawHtml);
  const parse = parseHtml ?? ((h: string) => new DOMParser().parseFromString(h, 'text/html'));
  const doc = parse(html);

  const titleRaw = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? doc.title ?? '';
  const title = cleanText(decodeMetadataText(titleRaw));
  if (!title.trim()) throw new Error('no title found on page');
  const descriptionRaw =
    doc.querySelector('meta[property="og:description"]')?.getAttribute('content') ??
    doc.querySelector('meta[name="description"]')?.getAttribute('content') ??
    '';
  const description = normalizeDescription(decodeMetadataText(descriptionRaw));

  const isWeChat = isWeChatArticleUrl(url);
  // A WeChat page shell can have a perfectly valid og:title/description while
  // its article body is unavailable. Falling back to <body> turns QR prompts,
  // reactions, and mini-program controls into fake article content.
  const root =
    doc.querySelector('#js_content') ??
    doc.querySelector('.rich_media_content') ??
    (isWeChat ? null : doc.body);
  const images: ArticleImage[] = [];
  // WeChat text pages render #js_article in the browser; their actual text is
  // embedded in text_page_info.content rather than a #js_content element.
  const markdown = (root ? normalizeBlocks(toMd(root, images)) : '') ||
    (isWeChat ? extractWeChatTextPage(rawHtml) : '');
  if (!markdown.trim()) throw new Error('no article body found on page');
  await downloadImages(transport, images, deadline);

  return { url, title, description, account: accountName(doc), markdown, images };
}

/** Decode literal escapes and nested HTML entities found in share metadata. */
function decodeMetadataText(value: string): string {
  let text = value
    .replace(/\\x([\da-f]{2})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\r\\n|\\n|\\r/g, '\n');
  for (let i = 0; i < 3; i++) {
    const decoded = text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_match, entity: string) => {
      if (entity[0] === '#') {
        const codePoint = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return _match;
        }
      }
      const named: Record<string, string> = {
        amp: '&',
        lt: '<',
        gt: '>',
        quot: '"',
        apos: "'",
        nbsp: '\u00a0',
      };
      return named[entity.toLowerCase()] ?? _match;
    });
    if (decoded === text) break;
    text = decoded;
  }
  return text.replace(/<\/?[a-z][^>]*>/gi, ' ');
}

function normalizeDescription(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[\t \u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

function isWeChatArticleUrl(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase() === 'mp.weixin.qq.com';
  } catch {
    return false;
  }
}

/** Read the plain-text body of a WeChat text page without evaluating its script. */
function extractWeChatTextPage(html: string): string {
  const match = /\btext_page_info\s*:\s*\{\s*content\s*:\s*'((?:\\[\s\S]|[^'\\])*)'/.exec(html);
  if (!match) return '';
  return decodeJsString(match[1]).replace(/\r\n?/g, '\n').trim();
}

function decodeJsString(value: string): string {
  return value.replace(/\\(?:x([\da-fA-F]{2})|u\{([\da-fA-F]{1,6})\}|u([\da-fA-F]{4})|([\\'"/nrtbfv0]))/g,
    (_match, hex: string | undefined, codePoint: string | undefined, unicode: string | undefined, escaped: string | undefined) => {
      if (hex) return String.fromCharCode(parseInt(hex, 16));
      if (codePoint) {
        const parsed = parseInt(codePoint, 16);
        return parsed <= 0x10ffff ? String.fromCodePoint(parsed) : _match;
      }
      if (unicode) return String.fromCharCode(parseInt(unicode, 16));
      const chars: Record<string, string> = {
        n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0',
      };
      return chars[escaped ?? ''] ?? escaped ?? _match;
    });
}

/**
 * Drop <script> blocks before parsing: on mp.weixin.qq.com they are 95-98% of
 * the payload while the body we read is under 4%, so the parser would build a
 * full DOM for bytes we never touch. The regex pass is far cheaper than that.
 * Second pass handles an unterminated trailing <script from a truncated body.
 */
function stripScripts(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<script\b[^>]*>[\s\S]*$/i, '');
}

/**
 * Official-account name on a WeChat article page lives in #js_name. Generic
 * web pages are not grouped (they have no account), so there is no fallback:
 * '' means the article lands flat in the article folder.
 */
function accountName(doc: Document): string {
  return doc.querySelector('#js_name')?.textContent?.trim() ?? '';
}

/**
 * Download every collected image through a small worker pool (3 in flight).
 * The pool size is the throttle for the throttling CDN; one retry per image
 * (with a pause before the retry). Failures keep the remote link and are
 * logged so the cause shows up in the developer console.
 *
 * Images are best-effort: once the deadline passes we stop starting downloads
 * and the remaining ones keep their remote link, so a slow CDN costs image
 * files but never the article note.
 */
const IMAGE_CONCURRENCY = 5;

async function downloadImages(transport: HttpTransport, images: ArticleImage[], deadline: number): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < images.length) {
      const img = images[next++];
      const candidates = buildXImageDownloadCandidates(img.url);
      for (const candidateUrl of candidates) {
        if (img.data) break;
        const maxAttempts = candidates.length > 1 ? 1 : 2;
        for (let attempt = 0; attempt < maxAttempts && !img.data; attempt++) {
          const left = deadline - Date.now();
          if (left <= 0) {
            console.warn(`wxlink: article image deadline reached, keeping remote link: ${img.url}`);
            return;
          }
          if (attempt > 0) {
            if (left < 3000) return;
            await sleep(1500);
          }
          const perReqTimeout =
            candidates.length > 1 && candidateUrl === candidates[0]
              ? Math.min(5000, left)
              : Math.min(IMAGE_TIMEOUT_MS, left);
          try {
            const resp = await transport.get(candidateUrl, { 'User-Agent': UA }, perReqTimeout);
            const bytes = new Uint8Array(resp.body);
            if (resp.status === 200 && bytes.byteLength > 0) {
              img.data = bytes;
            } else {
              console.warn(`wxlink: article image HTTP ${resp.status}: ${candidateUrl}`);
            }
          } catch (e) {
            console.warn(
              `wxlink: article image download failed: ${String((e as Error)?.message ?? e)}`,
              candidateUrl,
            );
          }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(IMAGE_CONCURRENCY, images.length) }, worker));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'figure', 'figcaption', 'ul', 'ol', 'table', 'pre', 'hr',
]);

function toMd(node: Node, images: ArticleImage[], inlineMath = false): string {
  if (node.nodeType === 3) return collapseWs(node.textContent ?? ''); // TEXT_NODE
  if (node.nodeType !== 1) return ''; // ELEMENT_NODE
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const inner = (singleLine = inlineMath): string => Array.from(el.childNodes).map((n) => toMd(n, images, singleLine)).join('');

  // Read the authoring source before discarding SVG or traversing duplicate
  // rendered layers (e.g. KaTeX's MathML + HTML representations).
  const formula = formulaSource(el);
  if (formula) {
    const display = isDisplayFormula(el);
    if (display && !inlineMath) return `\n\n$$\n${formula}\n$$\n\n`;
    return display || BLOCK_TAGS.has(tag) ? ` $${formula}$ ` : `$${formula}$`;
  }

  switch (tag) {
    case 'img': {
      const src =
        el.getAttribute('data-src') ??
        el.getAttribute('data-original') ??
        el.getAttribute('data-lazy-src') ??
        el.getAttribute('data-actualsrc') ??
        el.getAttribute('src') ??
        '';
      if (!src || src.startsWith('data:')) return '';
      if (images.length >= 10) {
        console.warn(`wxlink: article image cap (10) reached, keeping remote link: ${src}`);
        return `![image](${src})`;
      }
      images.push({ url: src, ext: imageExt(src), data: null });
      return ` ![[img:${images.length - 1}]] `;
    }
    case 'table':
      return tableToMd(el, images);
    case 'br':
      return '\n';
    case 'strong':
    case 'b':
      return `**${inner()}**`;
    case 'em':
    case 'i':
      return `*${inner()}*`;
    case 'code':
      return `\`${(el.textContent ?? '').trim()}\``;
    case 'a': {
      const href = el.getAttribute('href') ?? '';
      const text = cleanText(inner(true));
      return href.startsWith('http') && text ? `[${text}](${href})` : text;
    }
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Number(tag[1]);
      return `\n\n${'#'.repeat(level)} ${cleanText(inner(true))}\n\n`;
    }
    case 'li':
      return `\n- ${cleanText(inner(true))}`;
    case 'blockquote':
      return `\n\n> ${cleanText(inner(true))}\n\n`;
    case 'pre':
      return `\n\n\`\`\`\n${(el.textContent ?? '').trim()}\n\`\`\`\n\n`;
    case 'script':
    case 'style':
    case 'svg':
      return '';
    default:
      if (BLOCK_TAGS.has(tag)) return `\n\n${inner()}\n\n`;
      return inner();
  }
}

/** Formula attributes are already HTML-entity decoded by the DOM parser. */
function formulaSource(el: Element): string {
  const direct = el.getAttribute('data-formula') ?? el.getAttribute('data-latex');
  if (direct?.trim()) return direct.trim();
  const classes = (el.getAttribute('class') ?? '').split(/\s+/);
  if (el.tagName.toLowerCase() === 'math' || classes.some((c) =>
    ['katex', 'katex-display', 'math-inline', 'math-block', 'block-equation', 'inline-equation'].includes(c))) {
    const source = el.querySelector('[data-formula], [data-latex]');
    const latex = source?.getAttribute('data-formula') ?? source?.getAttribute('data-latex') ??
      el.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    return latex?.trim() ?? '';
  }
  return '';
}

function isDisplayFormula(el: Element): boolean {
  for (let current: Element | null = el; current; current = current.parentElement) {
    if ((current.getAttribute('class') ?? '').split(/\s+/).some((c) =>
      ['math-block', 'block-equation', 'katex-display'].includes(c)) ||
      current.getAttribute('data-formula-type') === 'block-equation' ||
      current.getAttribute('display') === 'block') return true;
  }
  return false;
}

/** Markdown has no merged cells: retain their positions with empty grid slots. */
function tableToMd(table: Element, images: ArticleImage[]): string {
  const rows = Array.from(table.querySelectorAll('tr')).filter((row) => row.closest('table') === table);
  const grid: string[][] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = grid[rowIndex] ?? (grid[rowIndex] = []);
    let column = 0;
    for (const cell of Array.from(rows[rowIndex].children)) {
      if (!['td', 'th'].includes(cell.tagName.toLowerCase())) continue;
      while (row[column] !== undefined) column++;
      const span = (name: string, limit: number): number => {
        const value = Number(cell.getAttribute(name) ?? 1);
        return Number.isInteger(value) && value > 0 ? Math.min(value, limit) : 1;
      };
      const width = span('colspan', 100);
      const height = span('rowspan', rows.length - rowIndex);
      // A cell occupies one Markdown line; paragraph breaks become soft breaks.
      const content = normalizeBlocks(Array.from(cell.childNodes).map((n) => toMd(n, images, true)).join(''))
        .replace(/\|/g, '\\|').replace(/\n+/g, '<br>');
      for (let r = rowIndex; r < rowIndex + height; r++) {
        const target = grid[r] ?? (grid[r] = []);
        for (let c = column; c < column + width; c++) target[c] = r === rowIndex && c === column ? content : '';
      }
      column += width;
    }
  }
  const columns = grid.reduce((max, row) => Math.max(max, row.length), 0);
  if (!columns) return '';
  const line = (row: string[]): string => `| ${Array.from({ length: columns }, (_, i) => row[i] ?? '').join(' | ')} |`;
  const lines = grid.map(line);
  lines.splice(1, 0, line(Array.from({ length: columns }, () => '---')));
  const caption = Array.from(table.children).find((child) => child.tagName.toLowerCase() === 'caption');
  const title = caption ? normalizeBlocks(Array.from(caption.childNodes).map((n) => toMd(n, images)).join('')) : '';
  return `\n\n${title ? `${title}\n\n` : ''}${lines.join('\n')}\n\n`;
}

/** Collapse runs of blank lines and stray spaces around line breaks */
function normalizeBlocks(md: string): string {
  return md
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collapseWs(s: string): string {
  return s.replace(/\s+/g, ' ');
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function imageExt(src: string): string {
  const fmt = /[?&]wx_fmt=([a-z]+)/i.exec(src)?.[1];
  if (fmt) return fmt.toLowerCase() === 'jpeg' ? 'jpg' : fmt.toLowerCase();
  const m = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(src.split('/').pop() ?? '');
  const ext = m?.[1]?.toLowerCase() ?? '';
  return ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext) ? ext : 'jpg';
}
