import { Notice } from "obsidian";

/** DOM/Obsidian 回调不会等待 Promise；同步开始工作并在唯一边界报告失败。 */
export function uiAction<Args extends unknown[]>(
  action: (...args: Args) => unknown,
  failureMessage = "操作失败，请重试并确认更改已保存",
): (...args: Args) => void {
  const reportFailure = () => {
    // 不输出异常原文，避免文件正文、接口凭据随网络/文件错误进入日志。
    console.error("[VaultPilot] UI action failed");
    new Notice(failureMessage);
  };
  return (...args) => {
    try {
      void Promise.resolve(action(...args)).catch(reportFailure);
    } catch {
      reportFailure();
    }
  };
}
