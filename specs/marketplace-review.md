# Obsidian 市场审核修复（1.0.2）

## 审核证据与范围

2026-12-01，社区目录对 1.0.1（f9c19ad）的审查为 Failed，37 个 error：静态 style 赋值 14 处、最低 API 版本不匹配 11 处、设置标题 7 处、不安全 innerHTML 3 处、缺少说明的 lint 指令 2 处。另有英文 README 警告。构建可重现与依赖检查已通过。

审核入口：https://community.obsidian.md/account/plugins/vaultpilot-workbench

## 产品与兼容性规则

- 保留工作台、新标签页主题切换、悬浮转写拖动、公众号富文本复制和设置页面现有功能。
- HTML/SVG 片段经 Obsidian 官方 sanitizeHTMLToDom 解析后插入 DOM，禁止直接赋值 innerHTML。富文本剪贴板的 HTML 数据也应使用同一安全来源，保留原有公众号排版需要的内联样式及正常链接/图片。
- 静态样式迁入 CSS 类；拖动与尺寸等动态样式保留动态更新。设置标题使用 Setting.setHeading，并沿用样式类与层级视觉。
- 最低版本据实际使用的官方 API 确定：getLanguage 从 1.8.7 可用，revealLeaf 的当前 Promise 契约从 1.7.2 可用，因此最低版本设为 1.8.7。异步视图打开应 await revealLeaf，保持打开时序。
- lint 指令注明真实原因，不新增禁用审核规则的指令。
- README 增加完整英文用途、安装、网络与文件访问披露；保留中文说明。

## 检查与验收

- 安装并使用官方 eslint-plugin-obsidianmd，以其市场阻断规则在修复前产生失败，修复后零 error；同等 error 规则加入 pnpm verify/CI。保留完整审查命令，用于显示非阻断警告，不将已有警告写成通过。
- 不新增 App 业务单测；使用可重复的 DOM/浏览器或 Obsidian 测试笔记库验收验证消毒、主题切换、富文本复制、悬浮位置与设置标题。工具新增非平凡逻辑需要工程回归。
- 必须执行 pnpm typecheck、pnpm lint、pnpm verify，复核改动涉及 React Hooks 的依赖与调用规则。
- 代码审查后发布 1.0.2，保留既有版本，核对三个 Release 附件与本机构建一致。确认社区扫描返回通过且 Add to Obsidian 按钮可用；新的 error 必须继续处理。

## 所有者与顺序

manifest/versions 负责兼容版本；DOM 插入位置负责渲染安全；CSS 负责静态布局；原插件方法继续负责交互和销毁；ESLint 与 CI 负责防止同类审查错误回归。

仓库修复 → 本地门禁与运行时验收 → GitHub CI → Release 1.0.2 → 社区自动审查 → 市场安装入口验证。

## 本地检查证据

- 原 1.0.1 完整快照保存在 `/tmp/vaultpilot-review-baseline-1.0.1`。官方 eslint-plugin-obsidianmd 0.6.0 配置复现 18 个 error；目录原审查为 37 个 error，两者规则版本在自定义标题和旧 API 重载判断上存在差异，原报告所列位置全部修复。
- 工具链检查必须使用 `rtk proxy pnpm ...` 保留脚本参数。类型检查期间发现整套生成 JS，已移出源码树保留到临时备份；tsconfig 显式 noEmit 防止后续编译工具误写源码旁文件，只有 esbuild 负责生成根目录 main.js。
- 样式变量从代码转入 CSS 时，清理之前的行内壁纸变量，避免照片→极光/窗口模式切换后被旧行内值覆盖。

## 运行时环境记录

- 已准备独立验收笔记库 `/tmp/VaultPilot-Review-1.0.2-20261201` 及六组真实 Obsidian 集成场景（消毒/主题/预览与剪贴板/拖动/壁纸切换/设置布局）。
- 当前原生控制返回 cannotClickOffscreenElement，无法打开测试库；官方 CLI 未启用。尚未执行这些实机断言，不能将其记录为通过。已请用户把窗口移到主屏幕；其余检查与市场重审继续进行。
- 代码审查未发现 Critical/Important/Minor 问题；仍须以运行时及社区审核的实际返回为准。
