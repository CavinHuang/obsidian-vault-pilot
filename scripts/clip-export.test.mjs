import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { buildSafeJinaFallbackUrl } from "./src/core/RssService";
      export { extractRelativeImagePathCandidates } from "./src/features/ArticleImageExporter";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  external: ["node:*"],
  plugins: [
    {
      name: "obsidian-stub",
      setup(builder) {
        builder.onResolve({ filter: /^(?:obsidian|modern-screenshot)$/ }, (args) => ({
          path: args.path,
          namespace: "stub",
        }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: `
            const noop = () => {};
            export const Notice = class {};
            export const TFile = class {};
            export const TFolder = class {};
            export const Modal = class {};
            export const Component = class {};
            export const MarkdownRenderer = { render: noop };
            export const requestUrl = noop;
            export const normalizePath = (p) => p;
            export const htmlToMarkdown = (s) => s;
            export const parseYaml = JSON.parse;
            export const stringifyYaml = JSON.stringify;
            export const domToPng = noop;
            export const domToCanvas = noop;
          `,
        }));
      },
    },
  ],
});

const { buildSafeJinaFallbackUrl, extractRelativeImagePathCandidates } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`
);

test("buildSafeJinaFallbackUrl allows public URLs with normal query params and strips hash", () => {
  assert.equal(
    buildSafeJinaFallbackUrl(
      new URL("https://mp.weixin.qq.com/s?__biz=MzA1&mid=265&idx=1&sn=abc#rd")
    ),
    "https://mp.weixin.qq.com/s?__biz=MzA1&mid=265&idx=1&sn=abc"
  );
  assert.equal(
    buildSafeJinaFallbackUrl(new URL("https://example.com/post?utm_source=rss#top")),
    "https://example.com/post?utm_source=rss"
  );
});

test("buildSafeJinaFallbackUrl rejects private hosts, credentials, and sensitive query keys", () => {
  assert.equal(buildSafeJinaFallbackUrl(new URL("http://192.168.1.10/article")), null);
  assert.equal(buildSafeJinaFallbackUrl(new URL("http://127.0.0.1:8080/note")), null);
  assert.equal(buildSafeJinaFallbackUrl(new URL("https://notes.local/doc")), null);
  assert.equal(buildSafeJinaFallbackUrl(new URL("https://wiki.internal/page")), null);
  assert.equal(buildSafeJinaFallbackUrl(new URL("https://user:pass@example.com/private")), null);
  assert.equal(buildSafeJinaFallbackUrl(new URL("https://example.com/doc?token=secret")), null);
  assert.equal(buildSafeJinaFallbackUrl(new URL("https://example.com/doc?api_key=123")), null);
  assert.equal(
    buildSafeJinaFallbackUrl(new URL("https://s3.example.com/file?X-Amz-Signature=deadbeef")),
    null
  );
  assert.equal(buildSafeJinaFallbackUrl(new URL("ftp://example.com/file")), null);
});

test("extractRelativeImagePathCandidates safely decodes percent-encoded paths", () => {
  assert.deepEqual(
    extractRelativeImagePathCandidates("assets/%E6%B5%8B%E8%AF%95%201.png?w=800#center"),
    ["assets/测试 1.png", "assets/%E6%B5%8B%E8%AF%95%201.png"]
  );
  assert.deepEqual(extractRelativeImagePathCandidates("assets/plain.png"), ["assets/plain.png"]);
  assert.deepEqual(extractRelativeImagePathCandidates("assets/100%real.png"), ["assets/100%real.png"]);
  assert.deepEqual(extractRelativeImagePathCandidates("?only-query"), []);
});
