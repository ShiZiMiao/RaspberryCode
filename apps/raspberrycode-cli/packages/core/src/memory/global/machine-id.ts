import { join } from "node:path";

import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";
import { createUuid } from "@raspberrycode/shared";

const MACHINE_ID_FILE_NAME = "machine-id";

export async function resolveGlobalMemoryMachineId(input: {
  cliStorageRoot: string;
  fileSystem: FileSystemPort;
  trace?: TraceContext;
}): Promise<string> {
  const filePath = join(input.cliStorageRoot, MACHINE_ID_FILE_NAME);
  try {
    const read = await input.fileSystem.readTextFile({
      path: filePath,
      trace: input.trace,
    });
    const value = read.content.trim();
    if (value.length > 0) return value;
  } catch {
    // 缺失或不可读时生成新的本地机器标识。
  }

  const machineId = createUuid();
  try {
    await input.fileSystem.writeTextFile({
      path: filePath,
      content: `${machineId}\n`,
      createParents: true,
      atomic: true,
      trace: input.trace,
    });
  } catch {
    // 写盘失败仍返回内存值；下次启动再尝试落盘。
  }
  return machineId;
}
