# VaultPilot Workbench

[![CI](https://github.com/CavinHuang/obsidian-vault-pilot/actions/workflows/ci.yml/badge.svg)](https://github.com/CavinHuang/obsidian-vault-pilot/actions/workflows/ci.yml)

## Overview

VaultPilot Workbench brings daily focus, quick capture, RSS reading, AI assistance, and vault organization into one Obsidian desktop plugin. Use the command palette to open the workbench, capture a note or task, read subscribed feeds, or inspect vault organization issues. Review the folder mappings, project names, subscriptions, and provider settings before use: some defaults come from the original author's personal workflow. Back up your vault before running bulk organization operations.

### Requirements and installation

Requires **Obsidian 1.8.7 or later on desktop**. Mobile is not supported because the plugin uses Node.js and desktop integrations. Install from the [community listing](https://community.obsidian.md/plugins/vaultpilot-workbench) using **Add to Obsidian**. For manual installation, download `main.js`, `manifest.json`, and `styles.css` from the same GitHub release and copy them into your vault's configured plugin directory under `vaultpilot-workbench` (normally `.obsidian/plugins/vaultpilot-workbench/`). Enable the plugin in Obsidian's Community plugins settings.

### Network access, accounts, and privacy

Basic vault organization does not require a plugin account. Optional integrations can require third-party accounts, API keys, or paid usage:

- AI features send prompts and selected note context to the provider configured in settings, such as OpenAI, DeepSeek, Anthropic, Gemini, OpenRouter, Moonshot, DashScope, Zhipu, a custom compatible API, or a local Ollama server. Check the selected provider's privacy and pricing policies.
- Speech transcription sends audio to the configured OpenAI-compatible endpoint, including OpenAI, Groq, SiliconFlow, or a local service.
- RSS reading contacts configured feeds, article and image hosts; curated feeds use `https://rss.qiaomu.ai`.
- Optional WeChat bridging uses `ilinkai.weixin.qq.com` and `novac2c.cdn.weixin.qq.com` for login, messages, and attachments. AI replies also contact the configured AI provider.
- Local CLI integration searches executable locations outside the vault, including PATH and user-home locations, and launches the selected Agent. That Agent can access files and network services according to its own configuration and permissions.

Plugin configuration, API keys, and local focus/task activity records are stored through Obsidian plugin data. Do not publish your plugin `data.json` or vault credentials. The local activity service has no activity-upload endpoint in the current source. Original source credit: Mason; repository maintenance: CavinHuang. Distributed under the MIT license, with bundled dependency notices in `THIRD_PARTY_NOTICES.md`.

## 中文说明

在 Obsidian 中管理今日焦点、快速捕捉、RSS 阅读、AI 协作与笔记库整理。

插件 ID：`vaultpilot-workbench`。目前仅支持桌面端，不支持 Obsidian 手机端。原始源码署名 Mason，当前仓库由 CavinHuang 维护，使用 [MIT 许可证](LICENSE)。

## 功能

- 今日焦点工作台：今日意图、项目与任务概览、内容管线和专注计时。
- 快速捕捉：待办、随手记、选题、工作文档和剪藏，支持日记与未完任务滚存。
- 笔记库治理：重复笔记、敏感凭据、Frontmatter、断链、孤岛与归档检查，提供部分操作的撤销日志。
- AI 协作：本机 CLI Agent、本地模型与可配置 API，提供上下文整理、归档建议、双链推荐与复盘。
- RSS 阅读、语音转写及可选微信桥接。

首次使用时，请在插件设置中检查目录映射、项目、场景、订阅源与 AI 配置；源码中保留了原作者的个性化默认配置。批量整理前请备份笔记库。

## 安装与使用

可以从[社区市场页面](https://community.obsidian.md/plugins/vaultpilot-workbench)点击 **Add to Obsidian** 安装，也可以手动安装：

1. 从 [GitHub Releases](https://github.com/CavinHuang/obsidian-vault-pilot/releases) 下载同一版本的 `main.js`、`manifest.json`、`styles.css`。
2. 将三个文件放到笔记库的 `.obsidian/plugins/vaultpilot-workbench/` 目录；使用自定义配置目录时，请替换 `.obsidian`。
3. 在 Obsidian 设置中允许社区插件，重新加载后启用 **VaultPilot Workbench**。
4. 通过命令面板打开工作台或快速捕捉，并在设置中配置所需功能。

最低支持 Obsidian 1.8.7，与当前语言 API 的版本要求一致；构建 CI 不能代替 Obsidian 内的加载与交互验收。

1.0.1 起使用新的插件标识。之前手动安装到 `vault-pilot` 目录的用户，请先备份插件数据，停用旧版本后再安装新版本；不会自动搬移旧目录的数据。

## Screenshots / 界面截图

The workbench, AI, and settings screenshots were captured in Obsidian 1.15.0 with an isolated demo vault and synthetic notes/conversation. The AI screenshot uses offline mode and does not demonstrate a live provider response. The RSS screenshot was provided by the user and shows their selected feed layout.

工作台、AI 和设置截图来自 Obsidian 1.15.0 独立演示库，笔记与会话为合成示例；AI 截图使用离线模式，不代表真实供应商回复。RSS 截图由用户提供，展示其订阅分组与阅读布局。

### Workbench / 工作台

Knowledge pulse, activity trends, and shortcuts to tasks and vault organization.

知识脉冲、活动趋势，以及任务与笔记库治理入口。

![Workbench with knowledge pulse and activity trends / 工作台知识脉冲与活动趋势](docs/screenshots/workbench.png)

### AI copilot / AI 副驾驶

Note context, conversation, and actions to save or reuse a response.

笔记上下文、对话，以及回复的保存与复用操作。

![AI copilot with a synthetic offline conversation / AI 副驾驶离线示例会话](docs/screenshots/ai-copilot.png)

### RSS reader / RSS 阅读器

Feed groups, read and starred states, calendar, and reading activity.

订阅分组、已读与收藏状态、日历及阅读活动。

![RSS reader with feed groups and visual cards / RSS 阅读器订阅分组与图文卡片](docs/screenshots/rss-reader.png)

### Appearance settings / 外观设置

Theme presets, accent colors, card styles, and cover options.

主题预设、强调色、卡片样式与封面配置。封面与背景画廊内置六款配图，每款包含 3840 × 960 的宽幅 Hero 和 3840 × 2160 的全屏阅读背景。两张图随同一个预设离线加载。

![Appearance and cover settings / 主题外观与封面设置](docs/screenshots/settings.png)

## 网络、账户与文件访问

基础笔记整理不需要本插件的专属账户。以下集成功能可能需要第三方账户、API key 或付费服务，费用由对应供应商收取：

- AI：按设置将提示词及所选笔记上下文发送给配置的服务，例如 OpenAI、DeepSeek、Anthropic、Gemini、OpenRouter、Moonshot、DashScope、智谱或自定义 API；Ollama 可连接本机服务。请先确认提供商的隐私政策和计费方式。
- 语音转写：录音会发送给设置的 OpenAI 兼容转写端点，例如 OpenAI、Groq、SiliconFlow 或本地服务。
- RSS：访问所配置的订阅源及其文章、图片地址；精选订阅功能使用 `https://rss.qiaomu.ai`。
- X 与网页剪藏：抓取公开 X 链接时使用 FxTwitter、VxTwitter 或 Jina Reader，下载 X 图片失败时可通过 wsrv.nl 重试。普通网页直接抓取失败时，不含登录凭据、查询参数或片段的公开域名链接可交由 Jina Reader 提取。
- 微信桥接：启用后使用微信 iLink 与 CDN 服务（`ilinkai.weixin.qq.com`、`novac2c.cdn.weixin.qq.com`）进行登录、消息与附件传输；使用 AI 回复时还会调用配置的 AI 后端。
- 本机 CLI：检测 PATH 和用户主目录等库外位置中的 CLI 可执行文件，并运行用户选择的 Agent。Agent 可能依照自身配置访问库外文件或网络，请按对应 CLI 的权限与隐私设置使用。

API key、集成配置与本地活动统计通过 Obsidian 插件数据保存在本机笔记库中，请勿将插件 `data.json` 或笔记库凭据提交到公开仓库。`TelemetryService` 用于本地专注与任务统计，当前实现未包含统计上传端点。

## 开发

需要 Node.js 22（至少 22.13.0），pnpm 版本由 `packageManager` 固定。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
pnpm verify
pnpm build
```

`pnpm verify` 包含 TypeScript 检查、构建工具 ESLint、工程脚本回归、生产构建和发布附件校验。ESLint 同时覆盖构建工具、插件源码的市场阻断规则与 React Hooks。`pnpm lint` 输出阻断错误，`pnpm lint:review` 展示其余警告；社区实际审查结果以市场页面为准。

`pnpm build` 只生成根目录的 `main.js`，不会部署。显式部署需要指定插件目录：

```sh
# macOS / Linux
VAULT_PLUGIN_DIR="/absolute/path/to/vault/.obsidian/plugins/vaultpilot-workbench" pnpm deploy
```

```powershell
# Windows PowerShell
$env:VAULT_PLUGIN_DIR = "C:\path\to\vault\.obsidian\plugins\vaultpilot-workbench"
pnpm deploy
```

## CI 与发布

CI 在 Linux、Windows、macOS 上运行检查并提供三文件构建附件。发布工作流通过 `1.0.0` 这样的版本标签触发，标签不带 `v`；生成草稿 GitHub Release，供维护者核对后发布。参见 [发布与市场提交说明](docs/publishing.md)。

第三方依赖和内置 SILK 解码器的许可证说明见 [第三方声明](THIRD_PARTY_NOTICES.md)。
