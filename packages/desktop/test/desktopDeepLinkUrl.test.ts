// Modified for RaspberryCode: 断言随产品名同步
import { describe, expect, it } from "vitest";

describe("desktop deep link url helpers", () => {
  it("recognizes workspace open urls and extracts the encoded folder path", async () => {
    const { extractWorkspaceOpenPath, isWorkspaceOpenUrl } =
      await import("../src/main/desktopDeepLinkUrl.js");

    const workspaceUrl = new URL("raspberrycode://workspace/open?path=%2FUsers%2Fdemo%2FProject%20A%26B");
    expect(isWorkspaceOpenUrl(workspaceUrl)).toBe(true);
    expect(extractWorkspaceOpenPath(workspaceUrl)).toBe("/Users/demo/Project A&B");
    expect(isWorkspaceOpenUrl(new URL("raspberrycode://workspace/other?path=%2Ftmp"))).toBe(false);
    expect(extractWorkspaceOpenPath(new URL("raspberrycode://workspace/open"))).toBeNull();
  });

  it("extracts protocol urls from desktop argv variants", async () => {
    const { extractDeepLinkUrlFromArgs } = await import("../src/main/desktopDeepLinkUrl.js");

    expect(
      extractDeepLinkUrlFromArgs([
        "/opt/RaspberryCode/raspberrycode",
        "raspberrycode://workspace/open?path=%2Ftmp%2Fdemo",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2Ftmp%2Fdemo");
    expect(
      extractDeepLinkUrlFromArgs([
        "/opt/RaspberryCode/raspberrycode",
        "--open-url=raspberrycode://workspace/open?path=%2Ftmp%2Fdemo",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2Ftmp%2Fdemo");
    expect(
      extractDeepLinkUrlFromArgs([
        "/opt/RaspberryCode/raspberrycode",
        "raspberrycode%3A%2F%2Fworkspace%2Fopen%3Fpath%3D%252Ftmp%252Fdemo",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2Ftmp%2Fdemo");
    expect(
      extractDeepLinkUrlFromArgs([
        "/opt/RaspberryCode/raspberrycode",
        "raspberrycode%253A%252F%252Fworkspace%252Fopen%253Fpath%253D%25252Ftmp%25252Fdemo",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2Ftmp%2Fdemo");
    expect(
      extractDeepLinkUrlFromArgs([
        "/opt/RaspberryCode/raspberrycode",
        "raspberrycode://workspace/open?path=%2Ftmp%2Fdemo",
        "&x=1",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2Ftmp%2Fdemo&x=1");
    expect(
      extractDeepLinkUrlFromArgs([
        "/opt/RaspberryCode/raspberrycode",
        "raspberrycode://workspace/open?path=%2Ftmp%2Fdemo&amp;x=1",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2Ftmp%2Fdemo&x=1");
    expect(
      extractDeepLinkUrlFromArgs([
        "/opt/RaspberryCode/raspberrycode",
        "raspberrycode://workspace/open",
        "?path=%2Ftmp%2Fdemo",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2Ftmp%2Fdemo");
    expect(
      extractDeepLinkUrlFromArgs([
        "/Applications/RaspberryCode.app/Contents/MacOS/RaspberryCode",
        "raspberrycode://workspace/open?path=%2FUsers%2Fdemo%2FProject%2520A",
      ]),
    ).toBe("raspberrycode://workspace/open?path=%2FUsers%2Fdemo%2FProject%2520A");
  });

  it("returns null when argv does not contain a deep link", async () => {
    const { extractDeepLinkUrlFromArgs } = await import("../src/main/desktopDeepLinkUrl.js");

    expect(extractDeepLinkUrlFromArgs(["/opt/RaspberryCode/raspberrycode", "--no-sandbox"])).toBeNull();
  });

  it("extracts Windows open workspace argv without URL decoding", async () => {
    const { extractOpenWorkspacePathFromArgs } = await import("../src/main/desktopDeepLinkUrl.js");

    expect(
      extractOpenWorkspacePathFromArgs([
        "C:\\Program Files\\RaspberryCode\\RaspberryCode.exe",
        "--open-workspace",
        "C:\\Users\\demo\\Project A&B#1",
      ]),
    ).toBe("C:\\Users\\demo\\Project A&B#1");
    expect(
      extractOpenWorkspacePathFromArgs([
        "C:\\Program Files\\RaspberryCode\\RaspberryCode.exe",
        "--open-workspace=C:\\Users\\demo\\Project%20A",
      ]),
    ).toBe("C:\\Users\\demo\\Project%20A");
    expect(extractOpenWorkspacePathFromArgs(["RaspberryCode.exe", "--open-workspace", 'C:"'])).toBe("C:\\");
    expect(extractOpenWorkspacePathFromArgs(["RaspberryCode.exe", "--open-workspace", 'C:\\repo"'])).toBe(
      "C:\\repo\\",
    );
    expect(extractOpenWorkspacePathFromArgs(["RaspberryCode.exe", "--open-workspace"])).toBeNull();
  });

  it("passes parsed deep links through single instance additionalData", async () => {
    const {
      createDeepLinkSingleInstanceData,
      extractDeepLinkUrlFromSingleInstanceData,
      extractOpenWorkspacePathFromSingleInstanceData,
    } = await import("../src/main/desktopDeepLinkUrl.js");

    const additionalData = createDeepLinkSingleInstanceData([
      "/opt/RaspberryCode/raspberrycode",
      "raspberrycode%253A%252F%252Fworkspace%252Fopen%253Fpath%253D%25252Ftmp%25252Fdemo",
      "--open-workspace=C:\\Users\\demo\\Project A",
    ]);

    expect(extractDeepLinkUrlFromSingleInstanceData(additionalData)).toBe(
      "raspberrycode://workspace/open?path=%2Ftmp%2Fdemo",
    );
    expect(extractOpenWorkspacePathFromSingleInstanceData(additionalData)).toBe(
      "C:\\Users\\demo\\Project A",
    );
    expect(extractDeepLinkUrlFromSingleInstanceData({ deepLinkUrl: "https://example.com" })).toBe(
      null,
    );
  });

  it("builds Windows Explorer registry operations for folder context menu", async () => {
    const { buildWindowsOpenFolderCommand, buildWindowsOpenFolderRegistryOperations } =
      await import("../src/main/desktopWindowsOpenFolderContextMenu.js");

    expect(buildWindowsOpenFolderCommand("C:\\Program Files\\RaspberryCode\\RaspberryCode.exe")).toBe(
      '"C:\\Program Files\\RaspberryCode\\RaspberryCode.exe" --open-workspace "%1"',
    );
    expect(
      buildWindowsOpenFolderCommand("C:\\Electron\\electron.exe", ["C:\\repo\\desktop\\main.js"]),
    ).toBe('"C:\\Electron\\electron.exe" "C:\\repo\\desktop\\main.js" --open-workspace "%1"');

    const operations = buildWindowsOpenFolderRegistryOperations({
      executablePath: "C:\\Program Files\\RaspberryCode\\RaspberryCode.exe",
      locale: "en-US",
    });

    expect(operations).toContainEqual({
      args: [
        "add",
        "HKCU\\Software\\Classes\\Directory\\shell\\RaspberryCode.OpenInRaspberryCode\\command",
        "/ve",
        "/d",
        '"C:\\Program Files\\RaspberryCode\\RaspberryCode.exe" --open-workspace "%1"',
        "/f",
      ],
    });
    expect(operations).toContainEqual({
      args: [
        "add",
        "HKCU\\Software\\Classes\\Drive\\shell\\RaspberryCode.OpenInRaspberryCode\\command",
        "/ve",
        "/d",
        '"C:\\Program Files\\RaspberryCode\\RaspberryCode.exe" --open-workspace "%1"',
        "/f",
      ],
    });
  });

  it("builds localized Windows Explorer registry menu labels", async () => {
    const { buildWindowsOpenFolderRegistryOperations, getWindowsOpenFolderMenuName } =
      await import("../src/main/desktopWindowsOpenFolderContextMenu.js");

    expect(getWindowsOpenFolderMenuName("zh-CN")).toBe("在RaspberryCode中打开");
    expect(getWindowsOpenFolderMenuName("en-US")).toBe("Open in RaspberryCode");

    const operations = buildWindowsOpenFolderRegistryOperations({
      executablePath: "C:\\Program Files\\RaspberryCode\\RaspberryCode.exe",
      locale: "zh-CN",
    });

    expect(operations).toContainEqual({
      args: [
        "add",
        "HKCU\\Software\\Classes\\Directory\\shell\\RaspberryCode.OpenInRaspberryCode",
        "/ve",
        "/d",
        "在RaspberryCode中打开",
        "/f",
      ],
    });
    expect(operations).toContainEqual({
      args: [
        "add",
        "HKCU\\Software\\Classes\\Directory\\shell\\RaspberryCode.OpenInRaspberryCode",
        "/v",
        "MUIVerb",
        "/t",
        "REG_SZ",
        "/d",
        "在RaspberryCode中打开",
        "/f",
      ],
    });
  });
});
