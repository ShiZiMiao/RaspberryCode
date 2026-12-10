import { describe, expect, it } from "vitest";
import { applyLinuxSingleChannelPatch } from "../src/main/autoUpdate/autoUpdateService.js";
import type { AutoUpdaterLike } from "../src/main/autoUpdate/contract.js";

function createFakeUpdater(): AutoUpdaterLike & { getChannelFilePrefix?: () => string } {
  return {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    allowDowngrade: true,
    setFeedURL: () => {},
    checkForUpdates: async () => undefined,
    downloadUpdate: async () => undefined,
    quitAndInstall: () => {},
    on: () => undefined,
    getChannelFilePrefix: () => "-linux-arm64",
  };
}

describe("Linux 单清单 channel patch", () => {
  it("Linux 上把 channel 前缀固定为 -linux", () => {
    const updater = createFakeUpdater();
    applyLinuxSingleChannelPatch(updater, "linux");
    expect(updater.getChannelFilePrefix?.()).toBe("-linux");
  });

  it("非 Linux 平台不修改", () => {
    const updater = createFakeUpdater();
    applyLinuxSingleChannelPatch(updater, "win32");
    expect(updater.getChannelFilePrefix?.()).toBe("-linux-arm64");
  });
});
