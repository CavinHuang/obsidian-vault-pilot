import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { TranslationService, splitFrontmatter } from "./src/ai/TranslationService";
      export { TranslationCache } from "./src/ai/TranslationCache";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: "esm",
  plugins: [{
    name: "obsidian-yaml-stub",
    setup(builder) {
      builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
      builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: "export const parseYaml = JSON.parse; export const stringifyYaml = JSON.stringify;",
      }));
    },
  }],
});
const { TranslationService, TranslationCache, splitFrontmatter } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`
);

test("article translation skips a long fenced block and preserves it in the output", async () => {
  const fence = ["````ts", ...Array(500).fill("const untouched = 'local code';"), "````"].join("\n");
  const markdown = `---\n---\n\nOpen paragraph.\n\n${fence}\n\n---\n\nClosing paragraph.`;
  const { frontmatter, body } = splitFrontmatter(markdown);
  assert.equal(frontmatter, "---\n---\n");
  assert.ok(body.includes("Open paragraph."));

  const prompts = [];
  const provider = {
    async streamChat(messages) {
      prompts.push(messages[0].content);
      return "测试译文";
    },
  };
  const service = new TranslationService(provider);
  const result = await service.translateArticle(markdown, { title: "Example", style: "faithful" });
  assert.ok(prompts.length > 0);
  assert.ok(prompts.every((prompt) => !prompt.includes("const untouched")));
  assert.ok(result.markdown.includes(fence));
});

test("translation cache preserves concurrent results and snapshots the source before writing", async () => {
  let stored = "";
  const cache = new TranslationCache({
    async exists() { return Boolean(stored); },
    async read() { return stored; },
    async write(_path, content) { stored = content; },
  }, "translation-cache.json");

  const first = [{ id: 0, translatable: true, translation: "第一篇" }];
  const second = [{ id: 0, translatable: true, translation: "第二篇" }];
  const writes = [
    cache.save("a.md", "faithful", "a", "A", first),
    cache.save("b.md", "faithful", "b", "B", second),
  ];
  first[0].translation = "Changed while saving";
  await Promise.all(writes);

  assert.equal((await cache.get("a.md", "faithful"))?.blocks[0].translation, "第一篇");
  assert.equal((await cache.get("b.md", "faithful"))?.blocks[0].translation, "第二篇");
});

test("article translation retries a chunk once when a protected placeholder is dropped", async () => {
  const markdown = "Intro text.\n\n![diagram](assets/diagram.png)\n\nClosing text.";
  let calls = 0;
  const service = new TranslationService({
    async streamChat(messages) {
      calls++;
      if (calls === 1) {
        return "引言正文。\n\n结语正文。";
      }
      assert.ok(messages[0].content.includes("@@VP_T0@@"));
      return "引言正文。\n\n@@VP_T0@@\n\n结语正文。";
    },
  });

  const result = await service.translateArticle(markdown, { title: "Demo", style: "faithful" });
  assert.equal(calls, 2);
  assert.ok(result.markdown.includes("![diagram](assets/diagram.png)"));
  assert.ok(result.markdown.includes("引言正文。"));
});

test("article translation throws after retry if a protected placeholder is still missing", async () => {
  const markdown = "Intro text.\n\n![diagram](assets/diagram.png)";
  let calls = 0;
  const service = new TranslationService({
    async streamChat() {
      calls++;
      return "引言正文。";
    },
  });

  await assert.rejects(
    () => service.translateArticle(markdown, { title: "Demo", style: "faithful" }),
    /模型返回的译文不完整/
  );
  assert.equal(calls, 2);
});
