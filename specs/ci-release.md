# CI 与发布准备

## 范围与所有者

- 仓库：CavinHuang/obsidian-vault-pilot，用户确认后创建为公开；使用 manifest 标识 vaultpilot-workbench，保留 Mason 署名。
- 用户已于 2026-12-01 确认拥有开源及市场发布授权，采用 MIT 许可证，完成正式 Release 后提交市场。
- manifest.json 是插件版本与最低 Obsidian 版本的来源；package.json 与 versions.json 必须与它一致。
- GitHub Actions 负责检查和构建，Release 只携带 main.js、manifest.json、styles.css。

## 构建与部署

- Node.js 22，pnpm 10.11.0，冻结锁文件安装。
- pnpm build 只构建，不访问笔记库；pnpm deploy 需要显式设置 VAULT_PLUGIN_DIR，缺少时在构建前报错。
- 构建配置使用异步文件 IO；部署复制三个文件到调用者指定的插件目录。

## CI

- 分支 push、pull_request 及手动运行触发；只授予 contents: read。
- 执行类型检查、构建工具与源码市场阻断 lint、React Hooks 检查、工程脚本回归、生产构建和发布附件校验。
- 上传三个发布附件用于下载验收，缺少任何附件应失败。
- 工程脚本回归验证版本不一致、非法标签、缺少附件、空附件与部署隔离；不新增 App 业务单测。

## 发布

- 推送形如 1.0.0 的标签触发发布；不得带 v 前缀。标签与 manifest/package/versions 必须匹配。
- 先以只读权限构建验证并上传中间产物，仅发布 job 具有 contents: write；使用内置 GITHUB_TOKEN，无需个人令牌。
- 新版本创建草稿 Release 并上传附件，不自动发布到社区目录；禁止覆盖已经正式发布的同名版本。
- 发布流程可手动针对现有标签重跑。

## 验收

1. 全新冻结安装后 pnpm verify 成功。
2. 无部署参数的生产构建不创建笔记库目录；显式部署正确复制附件。
3. 三个平台的 GitHub CI 成功，附件完整。
4. 发布标签工作流成功，草稿中的附件与 CI 产物一致。
5. 市场提交前确认开源授权和许可证、公开仓库、插件 id 唯一性、最低兼容版本及实际 Obsidian 加载验收，并完成网络和库外文件访问披露。

## 执行顺序

源码与 manifest → 只读构建检查 → 三文件 artifact → 有写权限的草稿 Release job → 维护者检查并正式发布 → Obsidian Community 审核。

资料核对日期：2026-12-01。

## 2026-12-01：市场标识冲突修复

- 提交表单返回 `An entry with this ID already exists.`；现有条目 https://community.obsidian.md/plugins/vault-pilot 属于 cowxzzz-a11y，是已归档的 Canvas/视频插件，与本仓库不同。归档不释放标识。
- manifest 唯一标识改为 `vaultpilot-workbench`；显示名称与 GitHub 仓库名保持不变。
- 发布 1.0.1，不覆盖既有 1.0.0 发布包。README 的安装和部署目录同步为新标识。
- RSS 缓存路径优先使用 manifest.dir；缺失时从 vault.configDir 与 manifest.id 构造，避免继续写入旧插件目录。已有微信桥接采用同一规则。
- 视图类型、CSS、命令名和业务数据格式保持原契约；变更只涉及市场标识与插件文件归属。手动安装旧标识的用户需先备份并自行迁移插件数据，不自动移动用户文件。
- 验收：pnpm verify、三平台 CI、1.0.1 Release 附件，以及重新提交市场的返回结果。
