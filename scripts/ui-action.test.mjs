import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// 仅验证工程调度边界，不模拟业务服务或新增 App 业务单测。
const { outputFiles } = await build({
  entryPoints: ["src/utils/uiAction.ts"], bundle: true, write: false, format: "esm",
  plugins: [{ name: "notice-stub", setup(builder) {
    builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents:
      "export class Notice { constructor(message) { console.info(message); } }" }));
  } }],
});
const { uiAction } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);

test("UI boundary invokes immediately, preserves arguments, returns void, and catches rejection", async (t) => {
  const errors = [];
  const notices = [];
  t.mock.method(console, "info", (message) => notices.push(message));
  t.mock.method(console, "error", (...args) => errors.push(args));
  let invoked = false;
  let reject;
  const pending = new Promise((_, fail) => { reject = fail; });
  const callback = uiAction((value) => { assert.equal(value, 7); invoked = true; return pending; });
  assert.equal(callback(7), undefined);
  assert.equal(invoked, true);
  reject(new Error("private token"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(errors, [["[VaultPilot] UI action failed"]]);
  assert.deepEqual(notices, ["操作失败，请重试并确认更改已保存"]);
});

test("UI boundary catches synchronous throws and leaves successful actions alone", async (t) => {
  const errors = [];
  const notices = [];
  t.mock.method(console, "info", (message) => notices.push(message));
  t.mock.method(console, "error", (...args) => errors.push(args));
  assert.doesNotThrow(() => uiAction(() => { throw new Error("private text"); }, "保存失败")());
  uiAction(async () => {})();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(errors.length, 1);
  assert.deepEqual(notices, ["保存失败"]);
});
