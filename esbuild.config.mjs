import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import fs from "node:fs/promises";
import path from "path";

const prod = process.argv.includes("production");
const shouldDeploy = process.argv.includes("--deploy");
const vaultPluginDir = process.env.VAULT_PLUGIN_DIR?.trim();
if (shouldDeploy && (!prod || !vaultPluginDir)) {
  throw new Error("Deployment requires production mode and VAULT_PLUGIN_DIR pointing to your vault's plugin directory.");
}

async function deployToVault() {
  if (!shouldDeploy) return;
  // 原生产构建会写入作者的固定笔记库路径；仅显式部署时写入调用者指定的目录。
  await fs.mkdir(vaultPluginDir, { recursive: true });
  for (const file of ["main.js", "manifest.json", "styles.css"]) {
    await fs.copyFile(path.resolve(file), path.join(vaultPluginDir, file));
  }
  console.log(`[vault-pilot] Deployed to ${vaultPluginDir}`);
}

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    "node:*",
    ...builtins,
    ...builtins.map((b) => `node:${b}`),
  ],
  format: "cjs",
  target: "es2022",
  banner: {
    js: "const { setTimeout, clearTimeout, setInterval, clearInterval } = require('node:timers'); const { performance } = require('node:perf_hooks');",
  },
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: prod,
});

if (prod) {
  try {
    await context.rebuild();
    await deployToVault();
  } finally {
    await context.dispose();
  }
} else {
  await context.watch();
}
