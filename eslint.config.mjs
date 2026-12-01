import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import { fileURLToPath } from "node:url";

// 按官方社区扫描器的新提交分层保留阻断项，其余源码诊断仍输出为警告。
// https://github.com/obsidianmd/eslint-plugin/blob/master/docs/configuration.md#community-plugin-scanner-configuration
const blockingRules = new Set([
  "no-eval", "no-implied-eval", "no-new-func",
  "@typescript-eslint/no-implied-eval",
  "no-unsanitized/method", "no-unsanitized/property",
  "obsidianmd/regex-lookbehind", "obsidianmd/no-forbidden-elements",
  "obsidianmd/settings-tab/no-manual-html-headings",
  "obsidianmd/settings-tab/no-problematic-settings-headings",
  "obsidianmd/sample-names", "obsidianmd/no-sample-code", "obsidianmd/platform",
  "obsidianmd/no-plugin-as-component", "obsidianmd/detach-leaves",
  "obsidianmd/no-static-styles-assignment", "obsidianmd/no-view-references-in-plugin",
  "obsidianmd/no-unsupported-api", "obsidianmd/no-await-chainable",
  "obsidianmd/rule-custom-message",
]);
const scannerConfig = obsidianmd.configs.recommended.map((config) => ({
  ...config,
  ...(config.rules ? {
    rules: Object.fromEntries(Object.entries(config.rules).map(([name, value]) => {
      const [severity, ...options] = Array.isArray(value) ? value : [value];
      const blocking = blockingRules.has(name) || name.startsWith("eslint-comments/");
      return [name, [!blocking && (severity === "error" || severity === 2) ? "warn" : severity, ...options]];
    })),
  } : {}),
}));

export default defineConfig([
  { ignores: ["node_modules/**", "main.js", "src/wxlink/vendor/**"] },
  {
    files: ["**/*.mjs"],
    ...js.configs.recommended,
    languageOptions: { globals: globals.node },
  },
  {
    files: ["src/**/*.{ts,tsx,js}", "package.json", "manifest.json", "LICENSE"],
    extends: scannerConfig,
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: fileURLToPath(new URL(".", import.meta.url)) },
    },
    rules: {
      // 只重写 Function 构造器的安全诊断；普通 console 的质量提示不应变成安全阻断。
      "obsidianmd/rule-custom-message": ["error", { "no-new-func": { messages: { "The Function constructor is eval": "Dynamic Function construction executes arbitrary code." } } }],
      "no-console": ["warn", { allow: ["warn", "error", "debug"] }],
    },
  },
  {
    files: ["src/**/*.tsx"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
]);
