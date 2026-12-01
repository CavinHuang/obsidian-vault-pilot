import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { checkRelease } from "./check-release.mjs";

const exec = promisify(execFile);

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "vault-pilot-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [name, value] of Object.entries({
    "manifest.json": { id: "vaultpilot-workbench", version: "1.0.0", minAppVersion: "1.5.0" },
    "package.json": { version: "1.0.0" },
    "versions.json": { "1.0.0": "1.5.0" },
  })) await writeFile(path.join(root, name), JSON.stringify(value));
  await writeFile(path.join(root, "main.js"), "module.exports = {};");
  await writeFile(path.join(root, "styles.css"), "/* plugin styles */");
  return root;
}

test("release accepts matching metadata and exact version tags", async (t) => {
  const root = await fixture(t);
  assert.equal(await checkRelease(root, "1.0.0"), "1.0.0");
  for (const tag of ["v1.0.0", "1.0.1", ""]) {
    await assert.rejects(checkRelease(root, tag), /Release tag/);
  }
});

test("release rejects mismatched package and compatibility versions", async (t) => {
  const root = await fixture(t);
  await writeFile(path.join(root, "package.json"), '{"version":"1.0.1"}');
  await assert.rejects(checkRelease(root), /versions must match/);
  await writeFile(path.join(root, "package.json"), '{"version":"1.0.0"}');
  await writeFile(path.join(root, "versions.json"), '{"1.0.0":"1.6.0"}');
  await assert.rejects(checkRelease(root), /versions.json/);
});

test("release rejects missing and empty assets", async (t) => {
  const root = await fixture(t);
  await writeFile(path.join(root, "styles.css"), "");
  await assert.rejects(checkRelease(root), /non-empty/);
  await rm(path.join(root, "styles.css"));
  await assert.rejects(checkRelease(root), /ENOENT/);
});

test("build leaves vault untouched; deployment needs an explicit path and copies all assets", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "vault-pilot-deploy-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const destination = path.join(temp, "vaultpilot-workbench");
  const env = { ...process.env, VAULT_PLUGIN_DIR: destination };
  await exec(process.execPath, ["esbuild.config.mjs", "production"], { env });
  await assert.rejects(access(destination), /ENOENT/);
  await assert.rejects(
    exec(process.execPath, ["esbuild.config.mjs", "production", "--deploy"], {
      env: { ...process.env, VAULT_PLUGIN_DIR: "" },
    }),
    /VAULT_PLUGIN_DIR/,
  );
  await exec(process.execPath, ["esbuild.config.mjs", "production", "--deploy"], { env });
  for (const file of ["main.js", "manifest.json", "styles.css"]) {
    assert.deepEqual(await readFile(path.join(destination, file)), await readFile(file));
  }
});
