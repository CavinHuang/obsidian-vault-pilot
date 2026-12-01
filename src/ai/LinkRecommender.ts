import { App, normalizePath, Notice, TFile } from "obsidian";
import { AIProvider } from "./AIProvider";

export interface LinkSuggestion {
  path: string;
  basename: string;
  score: number;
  reason: string;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "have",
  "你的", "我们", "可以", "一个", "没有", "已经", "通过", "使用", "需要", "进行", "或者", "因为", "所以", "如果", "这个", "那个",
]);

function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
  // English / code identifiers
  const en = lower.match(/[a-z][a-z0-9_-]{2,}/g) ?? [];
  for (const w of en) {
    if (!STOP_WORDS.has(w)) tokens.push(w);
  }
  // Chinese 2-char bigrams for crisp offline matching
  const zhRuns = lower.match(/[\u4e00-\u9fa5]{2,}/g) ?? [];
  for (const run of zhRuns) {
    for (let i = 0; i < run.length - 1; i++) {
      const bi = run.slice(i, i + 2);
      if (!STOP_WORDS.has(bi)) tokens.push(bi);
    }
  }
  return tokens;
}

export class LinkRecommender {
  constructor(private app: App, private ai: AIProvider) {}

  async suggestForFile(targetFile: TFile, useAI = false): Promise<LinkSuggestion[]> {
    const targetPath = normalizePath(targetFile.path);
    const targetContent = await this.app.vault.cachedRead(targetFile);
    const targetTokens = new Set(tokenize(`${targetFile.basename} ${targetContent.slice(0, 3500)}`));

    if (targetTokens.size === 0) return [];

    const existingLinks = new Set(
      Object.keys(this.app.metadataCache.resolvedLinks[targetPath] ?? {})
    );

    const candidates: LinkSuggestion[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const p = normalizePath(file.path);
      if (p === targetPath || existingLinks.has(p) || p.startsWith("_workbench/")) continue;

      const cache = this.app.metadataCache.getFileCache(file);
      const fmTitle = String(cache?.frontmatter?.title ?? "");
      const fmTags = Array.isArray(cache?.frontmatter?.tags)
        ? cache.frontmatter.tags.join(" ")
        : "";
      const headings = (cache?.headings ?? []).map((h) => h.heading).join(" ");
      const candidateText = `${file.basename} ${fmTitle} ${fmTags} ${headings}`;
      const candTokens = new Set(tokenize(candidateText));

      let overlap = 0;
      const matchedTerms: string[] = [];
      for (const tok of candTokens) {
        if (targetTokens.has(tok)) {
          overlap++;
          if (matchedTerms.length < 4) matchedTerms.push(tok);
        }
      }

      if (overlap >= 2) {
        const score = overlap / Math.sqrt(Math.max(1, candTokens.size));
        candidates.push({
          path: p,
          basename: file.basename,
          score: Number(score.toFixed(2)),
          reason: `关键词重合：${matchedTerms.join("、")}`,
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const topLocal = candidates.slice(0, 12);

    if (useAI && this.ai.isConfigured() && topLocal.length > 0) {
      try {
        const listStr = topLocal
          .map((c, idx) => `${idx + 1}. ${c.path} (${c.reason})`)
          .join("\n");
        const reply = await this.ai.complete(
          "你是 Obsidian 知识库双链推荐助手。请从候选笔记中选出最值得建立双链的最多 5 篇，返回严格 JSON 数组：[{\"index\":1,\"reason\":\"一句话关联理由\"}]，不要输出其他文字。",
          `当前笔记：${targetFile.path}\n摘要：\n${targetContent.slice(0, 1800)}\n\n候选笔记：\n${listStr}`
        );
        const jsonMatch = reply.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          const parsed: { index: number; reason: string }[] = JSON.parse(jsonMatch[0]);
          const reranked: LinkSuggestion[] = [];
          for (const item of parsed) {
            const c = topLocal[item.index - 1];
            if (c) {
              reranked.push({ ...c, reason: item.reason || c.reason });
            }
          }
          if (reranked.length > 0) return reranked.slice(0, 5);
        }
      } catch (err) {
        console.warn("[VaultPilot] AI rerank fallback to local BM25:", err);
      }
    }

    return topLocal.slice(0, 6);
  }

  async insertLinksIntoFile(targetFile: TFile, suggestions: LinkSuggestion[]): Promise<void> {
    if (suggestions.length === 0) return;
    const linksBlock = suggestions
      .map((s) => `- [[${s.path.replace(/\.md$/, "")}|${s.basename}]] — ${s.reason}`)
      .join("\n");

    const current = await this.app.vault.read(targetFile);
    if (current.includes("## 相关笔记")) {
      await this.app.vault.append(targetFile, `\n${linksBlock}\n`);
    } else {
      await this.app.vault.append(targetFile, `\n\n## 相关笔记\n\n${linksBlock}\n`);
    }
    new Notice(`已插入 ${suggestions.length} 条双链到 ${targetFile.basename}`);
  }
}
