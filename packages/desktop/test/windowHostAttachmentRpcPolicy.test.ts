import { ChannelClient, ChannelServer, createQueuePair } from "@raspberrycode/rpc";
import {
  IFileService,
  ISettingService,
  ISourceServerManagementService,
  ServiceCollection,
} from "@raspberrycode/services";
import { describe, expect, it, vi } from "vitest";
import { ServiceChannels } from "@raspberrycode/shared";
import {
  exposeWindowHostAttachmentServices,
  resolveWindowHostServiceExposurePolicy,
} from "../src/host/windowHostAttachmentRpcPolicy.js";

describe("Window Host attachment RPC policy", () => {
  it("allows only the reviewed channel contract for mobile attachments", () => {
    const policy = resolveWindowHostServiceExposurePolicy("web-remote-replayable");

    expect(policy?.allowedChannels.has(ServiceChannels.Setting)).toBe(true);
    expect(policy?.allowedChannels.has(ServiceChannels.RaspberryCodeTask)).toBe(true);
    // 手机终端已配对 attachment 复用原终端服务；文件写方法仍由 scopeFileServiceForMobile 拒绝。
    expect(policy?.allowedChannels.has(ServiceChannels.Terminal)).toBe(true);
    expect(policy?.allowedChannels.has(ServiceChannels.SourceServerManagement)).toBe(false);
    expect(policy?.allowedChannels.has(ServiceChannels.ProviderProvisioningTarget)).toBe(false);
    expect(policy?.allowedChannels.has(ServiceChannels.ProviderSettings)).toBe(true);
    expect(policy?.allowedChannels.has(ServiceChannels.ModelSelection)).toBe(true);
    expect(policy?.allowedChannels.has(ServiceChannels.MediaPreview)).toBe(true);
    // 手机重建远程 Root 后会读引导记录；漏放行时调用超时，UI 回退 settings 判定而误弹引导。
    expect(policy?.allowedChannels.has(ServiceChannels.OnboardingRecord)).toBe(true);
    expect(policy?.allowedChannels.has("future-unreviewed-channel")).toBe(false);
    expect(policy?.allowedChannels.has(ServiceChannels.Project)).toBe(true);
    expect(policy?.allowedChannels.has(ServiceChannels.TaskGroups)).toBe(true);
    expect(policy?.allowedChannels.has(ServiceChannels.RemoteProjects)).toBe(true);
    expect(policy?.allowedChannels.has("repo-wiki")).toBe(false);
    const registeredChannels = new Set<string>(Object.values(ServiceChannels));
    expect([...policy!.allowedChannels].every((channel) => registeredChannels.has(channel))).toBe(
      true,
    );
    expect(policy?.allowedChannels.size).toBe(40);
  });

  it("keeps the complete service surface for desktop attachments", () => {
    expect(resolveWindowHostServiceExposurePolicy("desktop-continuous")).toBeUndefined();
  });

  it("rejects SourceServerManagement RPC before the mobile call reaches the registered service", async () => {
    const getRecentOperationLogs = vi.fn(async () => []);
    const services = new ServiceCollection()
      .register(ISettingService, { get: async () => ({ locale: "zh-CN" }) } as never)
      .register(ISourceServerManagementService, { getRecentOperationLogs } as never);
    const [serverProtocol, clientProtocol] = createQueuePair();
    const server = new ChannelServer(serverProtocol, "host", 20);
    const client = new ChannelClient(clientProtocol);

    try {
      exposeWindowHostAttachmentServices({
        server,
        services,
        clientMode: "web-remote-replayable",
      });

      await expect(client.getChannel(ISettingService.channelName).call("get", [])).resolves.toEqual(
        {
          locale: "zh-CN",
        },
      );
      await expect(
        client
          .getChannel(ISourceServerManagementService.channelName)
          .call("getRecentOperationLogs", ["profile-1"]),
      ).rejects.toThrow("Channel name 'source-server-management' timed out");
      expect(getRecentOperationLogs).not.toHaveBeenCalled();
    } finally {
      client.dispose();
      server.dispose();
    }
  });

  it("keeps SourceServerManagement RPC available to desktop attachments", async () => {
    const getRecentOperationLogs = vi.fn(async () => []);
    const services = new ServiceCollection().register(ISourceServerManagementService, {
      getRecentOperationLogs,
    } as never);
    const [serverProtocol, clientProtocol] = createQueuePair();
    const server = new ChannelServer(serverProtocol, "host", 20);
    const client = new ChannelClient(clientProtocol);

    try {
      exposeWindowHostAttachmentServices({
        server,
        services,
        clientMode: "desktop-continuous",
      });

      await expect(
        client
          .getChannel(ISourceServerManagementService.channelName)
          .call("getRecentOperationLogs", ["profile-1"]),
      ).resolves.toEqual([]);
      expect(getRecentOperationLogs).toHaveBeenCalledOnce();
    } finally {
      client.dispose();
      server.dispose();
    }
  });

  it("rejects file write RPC and reports no write capabilities for mobile attachments", async () => {
    const writeTextFile = vi.fn(async () => ({
      path: "/repo/note.txt",
      revision: { sizeBytes: 1 },
      written: true,
    }));
    const readTextFileFull = vi.fn(async () => ({
      path: "/repo/note.txt",
      content: "hello",
      offset: 0,
      bytesRead: 5,
      totalBytes: 5,
      truncated: false,
      isBinary: false,
      revision: { sizeBytes: 5 },
    }));
    const services = new ServiceCollection().register(IFileService, {
      writeTextFile,
      readTextFileFull,
      getWriteCapabilities: async () => ({
        writeTextFile: true,
        createFile: true,
        createDirectory: true,
        renamePath: true,
        deletePath: true,
        writeFileBytes: true,
      }),
    } as never);
    const [serverProtocol, clientProtocol] = createQueuePair();
    const server = new ChannelServer(serverProtocol, "host", 20);
    const client = new ChannelClient(clientProtocol);

    try {
      exposeWindowHostAttachmentServices({
        server,
        services,
        clientMode: "web-remote-replayable",
      });

      const fileChannel = client.getChannel(IFileService.channelName);
      await expect(fileChannel.call("getWriteCapabilities", [])).resolves.toEqual({
        writeTextFile: false,
        createFile: false,
        createDirectory: false,
        renamePath: false,
        deletePath: false,
        writeFileBytes: false,
      });
      await expect(
        fileChannel.call("writeTextFile", [
          { workspacePath: "/repo", path: "/repo/note.txt", content: "changed" },
        ]),
      ).rejects.toThrow("File editing is only available from Desktop");
      expect(writeTextFile).not.toHaveBeenCalled();
      await expect(fileChannel.call("readTextFileFull", [{ path: "/repo/note.txt" }])).resolves.toMatchObject(
        { content: "hello" },
      );
    } finally {
      client.dispose();
      server.dispose();
    }
  });
});
