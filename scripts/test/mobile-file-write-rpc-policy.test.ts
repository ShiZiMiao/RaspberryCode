import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChannelClient, ChannelServer, createQueuePair } from "../../packages/rpc/src/index.ts";
import { IFileService, ServiceCollection } from "../../packages/services/src/index.ts";
import { exposeWindowHostAttachmentServices } from "../../packages/desktop/src/host/windowHostAttachmentRpcPolicy.ts";

// 安全边界定向取样（WFE-S3）：手机 web-remote-replayable attachment 必须在 RPC 层
// 拒绝全部文件写方法，并报告无写能力；读取仍可用。桌面 attachment 不受影响。
// 按 docs/testing/unit-test-quality.md，这类安全取样作为按路径触发的定向 job 执行。

const MOBILE_WRITE_METHODS = [
  "writeTextFile",
  "createFile",
  "createDirectory",
  "renamePath",
  "deletePath",
  "writeFileBytes",
] as const;

function createFileServiceMock(calls: string[]) {
  const record = (method: string) => async () => {
    calls.push(method);
    return { path: "/repo/note.txt", revision: { sizeBytes: 1 }, written: true };
  };
  return {
    writeTextFile: record("writeTextFile"),
    createFile: record("createFile"),
    createDirectory: record("createDirectory"),
    renamePath: record("renamePath"),
    deletePath: record("deletePath"),
    writeFileBytes: record("writeFileBytes"),
    readTextFileFull: async () => ({
      path: "/repo/note.txt",
      content: "hello",
      offset: 0,
      bytesRead: 5,
      totalBytes: 5,
      truncated: false,
      isBinary: false,
      revision: { sizeBytes: 5 },
    }),
    getWriteCapabilities: async () => ({
      writeTextFile: true,
      createFile: true,
      createDirectory: true,
      renamePath: true,
      deletePath: true,
      writeFileBytes: true,
    }),
  };
}

async function withAttachment<T>(
  clientMode: "web-remote-replayable" | "desktop-continuous",
  run: (fileChannel: ReturnType<ChannelClient["getChannel"]>, calls: string[]) => Promise<T>,
): Promise<T> {
  const calls: string[] = [];
  const services = new ServiceCollection().register(
    IFileService,
    createFileServiceMock(calls) as never,
  );
  const [serverProtocol, clientProtocol] = createQueuePair();
  const server = new ChannelServer(serverProtocol, "host", 20);
  const client = new ChannelClient(clientProtocol);
  try {
    exposeWindowHostAttachmentServices({ server, services, clientMode });
    return await run(client.getChannel(IFileService.channelName), calls);
  } finally {
    client.dispose();
    server.dispose();
  }
}

describe("手机 attachment 文件写 RPC 安全边界", () => {
  it("拒绝全部文件写方法且不触达真实服务", async () => {
    await withAttachment("web-remote-replayable", async (fileChannel, calls) => {
      assert.deepEqual(await fileChannel.call("getWriteCapabilities", []), {
        writeTextFile: false,
        createFile: false,
        createDirectory: false,
        renamePath: false,
        deletePath: false,
        writeFileBytes: false,
      });
      for (const method of MOBILE_WRITE_METHODS) {
        await assert.rejects(
          fileChannel.call(method, [{}]),
          /File editing is only available from Desktop/u,
          method,
        );
      }
      assert.deepEqual(calls, []);
    });
  });

  it("读取仍可用，桌面 attachment 写方法不受影响", async () => {
    await withAttachment("web-remote-replayable", async (fileChannel) => {
      const result = (await fileChannel.call("readTextFileFull", [
        { path: "/repo/note.txt" },
      ])) as { content: string };
      assert.equal(result.content, "hello");
    });
    await withAttachment("desktop-continuous", async (fileChannel, calls) => {
      await fileChannel.call("writeTextFile", [
        { workspacePath: "/repo", path: "/repo/note.txt", content: "changed" },
      ]);
      assert.deepEqual(calls, ["writeTextFile"]);
    });
  });
});
