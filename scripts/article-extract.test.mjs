import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { extractLinks } from "./src/wxlink/core/article";
      export { importArticleUrl } from "./src/wxlink/core/importer";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  plugins: [
    {
      name: "obsidian-stub",
      setup(builder) {
        builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: `
            export class TFolder {}
            export class TFile {}
            export class Notice {}
            export function getLanguage() { return "zh"; }
            export function normalizePath(p) { return String(p).replace(/\\\\/g, "/").replace(/\\/+/g, "/"); }
          `,
        }));
      },
    },
  ],
});

const { extractLinks, importArticleUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`
);

function makeMemoryApp() {
  const files = new Map();
  const folders = new Set();

  const adapter = {
    async exists(p) {
      return files.has(p) || folders.has(p);
    },
    async read(p) {
      const val = files.get(p);
      if (typeof val !== "string") throw new Error(`missing text file: ${p}`);
      return val;
    },
    async writeBinary(p, ab) {
      files.set(p, new Uint8Array(ab));
    },
    async remove(p) {
      files.delete(p);
    },
    async list(folder) {
      const prefix = `${folder}/`;
      return {
        files: [...files.keys()].filter((k) => k.startsWith(prefix)),
        folders: [...folders].filter((k) => k.startsWith(prefix)),
      };
    },
  };

  const app = {
    vault: {
      adapter,
      async createFolder(p) {
        folders.add(p);
      },
      async create(p, content) {
        files.set(p, content);
      },
    },
  };

  return { app, files, folders };
}

function makeEl(tag, attrs = {}, childNodes = [], text = "") {
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    parentElement: null,
    childNodes,
    textContent: text,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    querySelector() {
      return null;
    },
  };
  for (const ch of childNodes) {
    if (ch && ch.nodeType === 1) ch.parentElement = el;
  }
  return el;
}

function makeText(text) {
  return { nodeType: 3, textContent: text };
}

function makeMockWeChatParser({ title, description, account, imageUrl, paragraph }) {
  return () => {
    const imgEl = makeEl("img", { "data-src": imageUrl });
    const pEl = makeEl("p", {}, [makeText(paragraph), imgEl]);
    const jsContent = makeEl("div", { id: "js_content" }, [pEl]);
    const jsName = makeEl("a", { id: "js_name" }, [makeText(account)], account);
    const metaTitle = makeEl("meta", { property: "og:title", content: title });
    const metaDesc = makeEl("meta", { property: "og:description", content: description });

    return {
      title,
      body: jsContent,
      querySelector(sel) {
        if (sel === 'meta[property="og:title"]') return metaTitle;
        if (sel === 'meta[property="og:description"]') return metaDesc;
        if (sel === "#js_content") return jsContent;
        if (sel === "#js_name") return jsName;
        return null;
      },
    };
  };
}

test("extractLinks parses multi-line links and Chinese share snippets without trailing punctuation", () => {
  const raw = [
    "看看这篇深度长文：https://mp.weixin.qq.com/s/abcDEF_123。",
    "还有这条帖子 https://x.com/obsidian/status/1899999999999！",
    "以及文档 https://docs.obsidian.md/Home,",
  ].join("\n");

  const links = extractLinks(raw);
  assert.deepEqual(links, [
    "https://mp.weixin.qq.com/s/abcDEF_123",
    "https://x.com/obsidian/status/1899999999999",
    "https://docs.obsidian.md/Home",
  ]);
});

test("importArticleUrl saves article markdown, downloads images, groups by account, and cleans orphans on refetch", async () => {
  const { app, files } = makeMemoryApp();
  const articleUrl = "https://mp.weixin.qq.com/s/demo-article";
  const imageUrl = "https://mmbiz.qpic.cn/demo/0?wx_fmt=png";
  const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer;

  const transport = {
    async get(url) {
      if (url === articleUrl) {
        return {
          status: 200,
          headers: {},
          body: new TextEncoder().encode("<html></html>").buffer,
        };
      }
      if (url === imageUrl) {
        return {
          status: 200,
          headers: {},
          body: imgBytes,
        };
      }
      throw new Error(`unexpected URL ${url}`);
    },
  };

  const fixedTime = new Date(2026, 11, 5, 10, 30, 0).getTime();
  const parseHtml = makeMockWeChatParser({
    title: "测试公众号文章: Markdown 指南",
    description: "摘要第一行\n摘要第二行",
    account: "效率研究所",
    imageUrl,
    paragraph: "这是一段正文。",
  });

  const first = await importArticleUrl(app, transport, articleUrl, {
    articleFolder: "VaultPilot/Articles",
    groupArticlesByAccount: true,
    sender: "vaultpilot",
    timeMs: fixedTime,
    parseHtml,
  });

  assert.equal(first.note, "VaultPilot/Articles/效率研究所/2026-12-05 测试公众号文章_ Markdown 指南.md");
  assert.equal(first.assetsDir, "VaultPilot/Articles/效率研究所/assets");
  assert.equal(first.assetCount, 1);

  const savedMd = files.get(first.note);
  assert.equal(typeof savedMd, "string");
  assert.ok(savedMd.includes('sender: "vaultpilot"'));
  assert.ok(savedMd.includes('source: "https://mp.weixin.qq.com/s/demo-article"'));
  assert.ok(savedMd.includes("![[VaultPilot/Articles/效率研究所/assets/2026-12-05_1030_article0.png]]"));

  const assetKeysAfterFirst = [...files.keys()].filter((k) => k.endsWith(".png"));
  assert.equal(assetKeysAfterFirst.length, 1);

  // Re-fetch slightly later on the same day -> old asset should be cleaned up, not duplicated
  const second = await importArticleUrl(app, transport, articleUrl, {
    articleFolder: "VaultPilot/Articles",
    groupArticlesByAccount: true,
    sender: "vaultpilot",
    timeMs: fixedTime + 60_000,
    parseHtml,
  });

  assert.equal(second.note, first.note);
  const assetKeysAfterSecond = [...files.keys()].filter((k) => k.endsWith(".png"));
  assert.equal(assetKeysAfterSecond.length, 1);
  assert.equal(assetKeysAfterSecond[0], "VaultPilot/Articles/效率研究所/assets/2026-12-05_1031_article0.png");

  // With groupArticlesByAccount = false, save flat under articleFolder
  const flat = await importArticleUrl(app, transport, articleUrl, {
    articleFolder: "VaultPilot/Articles",
    groupArticlesByAccount: false,
    sender: "vaultpilot",
    timeMs: fixedTime,
    parseHtml,
  });
  assert.equal(flat.note, "VaultPilot/Articles/2026-12-05 测试公众号文章_ Markdown 指南.md");
  assert.equal(flat.assetsDir, "VaultPilot/Articles/assets");
});
