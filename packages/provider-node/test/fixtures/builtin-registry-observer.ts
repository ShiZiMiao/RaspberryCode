import { NodeProviderRegistryRuntime } from "../../src/provider-registry-runtime.js";

// 真实子进程只消费共享文件，模拟不拥有下载器的 Worker。
const runtime = new NodeProviderRegistryRuntime({
  raspberrycodeBuiltinFilePath: process.argv[2]!,
  personalFilePath: process.argv[3]!,
  personalPollingIntervalMs: false,
});
function report() {
  const snapshot = runtime.registryService.getSnapshot()!;
  process.send?.({
    pid: process.pid,
    builtin: snapshot.config.raspberrycodeBuiltinRevision,
    // 账号子系统已移除；保留同版字段供跨进程一致性断言使用。
    account: snapshot.config.raspberrycodeBuiltinRevision,
  });
}
runtime.registryService.onDidChange(report);
await runtime.start();
report();
process.on("message", () => {
  runtime.dispose();
  process.disconnect();
});
process.on("disconnect", () => {
  runtime.dispose();
});
