# 发布与 Obsidian 社区目录提交

核对日期：2026-12-01。仓库地址：<https://github.com/CavinHuang/obsidian-vault-pilot>。

## 发布版本

1. 更新 `manifest.json` 和 `package.json` 的 `version`，在 `versions.json` 增加该版本到 `minAppVersion` 的映射。
2. 在隔离的测试笔记库中检查启用、工作台、捕捉、设置、停用和重启；涉及批量写入的功能先在测试数据上验证。`minAppVersion` 自 1.0.2 起为 1.8.7，与使用的官方语言 API 一致。
3. 运行 `pnpm install --frozen-lockfile` 和 `pnpm verify`，提交并推送 main，等待三个平台 CI 通过。
4. 创建并推送与 manifest 完全一致的标签，例如 `git tag 1.0.0` 与 `git push origin 1.0.0`。
5. Release 工作流重新检查并构建，在草稿中附上 `main.js`、`manifest.json`、`styles.css`。下载核对后正式发布草稿；已发布版本禁止覆盖，修复应增加版本。
6. 如需重试，可在 Actions 的 Release 工作流使用已存在的标签手动运行。

## 首次市场提交

当前官方入口是 [Obsidian Community](https://community.obsidian.md)，以[最新提交文档](https://docs.obsidian.md/plugins/releasing/submit-plugin)为准。部分旧教程和 sample-plugin README 中的 community-plugins.json PR 流程已不是该文档指定的入口。

1. 使用 Obsidian 账户登录社区目录，在 Profile 的 GitHub 区域连接 GitHub，证明仓库归属。
2. 打开 Plugins → New plugin，填写公开仓库 URL，选择 Owner。
3. 阅读并确认开发者政策及维护承诺，再提交。该步骤需要使用维护者自己的账户。
4. 确认提交结果后检查自动审核；有错误时修正源码、提交、递增版本并发布新 Release。
5. 在目录中完成 Publish；审核错误解除前，插件不能从 Obsidian 内安装。后续正常更新通常只需要新 GitHub Release。

## 提交前核对

- 已有公开仓库、README、MIT LICENSE、默认分支根目录 manifest。源码保留 Mason 署名；维护者已确认拥有开源及市场发布授权。
- 根目录 manifest 与 Release manifest 一致，三个附件以独立文件上传，标签等于版本且无 v 前缀。
- 插件 id 为 `vaultpilot-workbench`；旧 id `vault-pilot` 已被其他插件占用，不能复用；仓库名可以包含 obsidian，但插件 id 不能。
- 使用 Node/Electron 能力，保持 `isDesktopOnly: true`。
- README 已披露 AI、转写、RSS、微信桥接、CLI 库外访问及第三方账户费用。
- 仍需以社区自动审核和实际 Obsidian 验收确认源码规则、第三方声明与最低版本兼容性；CI 通过不代表市场审核通过。若按 fork 提交，还需满足官方对原作者公开可验证授权或停更接管的要求。

官方资料：[账户与 GitHub 连接](https://docs.obsidian.md/community-directory/set-up-and-claim)、[开发者政策](https://docs.obsidian.md/community-directory/developer-policies)、[插件提交要求](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)。
