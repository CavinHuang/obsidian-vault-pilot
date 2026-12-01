import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function checkRelease(root, tag) {
  const json = async (file) => JSON.parse(await readFile(path.join(root, file), "utf8"));
  const manifest = await json("manifest.json");
  const pkg = await json("package.json");
  const versions = await json("versions.json");
  assert.match(manifest.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, "Version must be x.y.z without a v prefix");
  assert.equal(pkg.version, manifest.version, "package.json and manifest.json versions must match");
  assert.equal(versions[manifest.version], manifest.minAppVersion, "versions.json must map the current release to minAppVersion");
  assert.match(manifest.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid plugin id");
  assert.ok(!manifest.id.includes("obsidian"), "Plugin id must not contain obsidian");
  if (tag !== undefined) assert.equal(tag, manifest.version, "Release tag must exactly match manifest.version");
  for (const file of ["main.js", "manifest.json", "styles.css"]) {
    const info = await stat(path.join(root, file));
    assert.ok(info.isFile() && info.size > 0, `${file} must be a non-empty file`);
  }
  return manifest.version;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = await checkRelease(process.cwd(), process.env.RELEASE_TAG);
  console.log(`Release ${version}: metadata and all three assets verified.`);
}
