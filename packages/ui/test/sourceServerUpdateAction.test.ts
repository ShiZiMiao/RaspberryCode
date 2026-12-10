import { describe, expect, it, vi } from "vitest";
import type { ISourceServerManagementService } from "@raspberrycode/services";
import {
  resolveSourceServerLifecycleActionAvailability,
  runSourceServerUpdate,
} from "@/lib/sourceServerUpdateAction.js";

const profileId = "17ef20b3-622d-4a53-98c1-0cdff29f3e6d";
const snapshot = { generation: 1 } as never;

describe("runSourceServerUpdate", () => {
  it("必须先普通更新，不把版本不兼容等价为强制中断", async () => {
    const updateSource = vi.fn(async () => snapshot);
    const confirmForce = vi.fn(async () => true);

    await runSourceServerUpdate({
      management: { updateSource } as unknown as ISourceServerManagementService,
      profileId,
      confirmForce,
    });

    expect(updateSource).toHaveBeenCalledOnce();
    expect(updateSource).toHaveBeenCalledWith({ profileId, force: false });
    expect(confirmForce).not.toHaveBeenCalled();
  });

  it("只在运行中 Task guard 后二次确认并强制重试", async () => {
    const guard = Object.assign(new Error("running tasks"), {
      code: "source-server-update-running-tasks",
    });
    const updateSource = vi.fn().mockRejectedValueOnce(guard).mockResolvedValueOnce(snapshot);
    const confirmForce = vi.fn(async () => true);

    await runSourceServerUpdate({
      management: { updateSource } as unknown as ISourceServerManagementService,
      profileId,
      confirmForce,
    });

    expect(confirmForce).toHaveBeenCalledOnce();
    expect(updateSource.mock.calls).toEqual([
      [{ profileId, force: false }],
      [{ profileId, force: true }],
    ]);
  });

  it("用户取消强制更新时不发送 force=true", async () => {
    const updateSource = vi.fn(async () => {
      throw Object.assign(new Error("running tasks"), {
        code: "source-server-update-running-tasks",
      });
    });

    await expect(
      runSourceServerUpdate({
        management: { updateSource } as unknown as ISourceServerManagementService,
        profileId,
        confirmForce: async () => false,
      }),
    ).resolves.toBeNull();
    expect(updateSource).toHaveBeenCalledOnce();
  });
});

it("force 确认后继续携带原 expectedTarget", async () => {
  const expectedTarget = { kind: "wsl", distro: "Ubuntu", user: "dev" } as const;
  const updateSource = vi
    .fn()
    .mockRejectedValueOnce(
      Object.assign(new Error("running"), { code: "source-server-update-running-tasks" }),
    )
    .mockResolvedValue(snapshot);
  await runSourceServerUpdate({
    management: { updateSource } as unknown as ISourceServerManagementService,
    profileId,
    expectedTarget,
    confirmForce: async () => true,
  });
  expect(updateSource.mock.calls).toEqual([
    [{ profileId, expectedTarget, force: false }],
    [{ profileId, expectedTarget, force: true }],
  ]);
});

describe("resolveSourceServerLifecycleActionAvailability", () => {
  // Bug 回归：门禁曾沿用上游 3.17.0，本仓库 0.x 远端（如 0.3.1）全部被禁用。
  it("本仓库 0.x 远端版本达到首个支持版本时可用", () => {
    expect(
      resolveSourceServerLifecycleActionAvailability({
        status: "online",
        deviceBusy: false,
        lastSeenVersion: "0.3.1",
      }),
    ).toEqual({ visible: true, enabled: true, requiresRemoteUpdate: false });
    expect(
      resolveSourceServerLifecycleActionAvailability({
        status: "offline",
        deviceBusy: false,
        lastSeenVersion: "0.2.0",
      }),
    ).toEqual({ visible: true, enabled: true, requiresRemoteUpdate: false });
  });

  it("低于首个支持版本或版本未知时禁用并提示更新", () => {
    expect(
      resolveSourceServerLifecycleActionAvailability({
        status: "online",
        deviceBusy: false,
        lastSeenVersion: "0.1.0",
      }),
    ).toEqual({ visible: true, enabled: false, requiresRemoteUpdate: true });
    expect(
      resolveSourceServerLifecycleActionAvailability({
        status: "offline",
        deviceBusy: false,
      }),
    ).toEqual({ visible: true, enabled: false, requiresRemoteUpdate: true });
  });

  it("需要处理时隐藏，连接中或本设备有其他操作时禁用", () => {
    expect(
      resolveSourceServerLifecycleActionAvailability({
        status: "pending",
        deviceBusy: false,
        lastSeenVersion: "0.3.1",
      }),
    ).toEqual({ visible: false });
    expect(
      resolveSourceServerLifecycleActionAvailability({
        status: "connecting",
        deviceBusy: false,
        lastSeenVersion: "0.3.1",
      }),
    ).toEqual({ visible: true, enabled: false, requiresRemoteUpdate: false });
    expect(
      resolveSourceServerLifecycleActionAvailability({
        status: "online",
        deviceBusy: true,
        lastSeenVersion: "0.3.1",
      }),
    ).toEqual({ visible: true, enabled: false, requiresRemoteUpdate: false });
  });
});
