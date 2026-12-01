import js from "@eslint/js";
import globals from "globals";

// CI 本次仅新增构建工具；插件源码继续由 TypeScript 检查，市场规则另行审核。
export default [
  { ignores: ["node_modules/**", "main.js", "src/**"] },
  {
    files: ["**/*.mjs"],
    ...js.configs.recommended,
    languageOptions: { globals: globals.node },
  },
];
