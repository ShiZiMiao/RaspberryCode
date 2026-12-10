import { describe, expect, it } from "vitest";
import {
  POSIX_SHELL_STRATEGY,
  WINDOWS_SHELL_STRATEGY,
  resolveRemoteShellStrategy,
} from "@raspberrycode/server/remote/posixShell.js";
import { buildWindowsRemoteArtifactDownloadCommand } from "@raspberrycode/server/remote/remoteAssetInstaller.js";
import { buildWindowsSourceServerProbeCommand } from "@raspberrycode/server/source-server/sourceServerProbe.js";
import {
  buildWindowsInstallCommand,
  buildWindowsPrepareBootstrapRootCommand,
} from "@raspberrycode/server/source-server/transportAdapter.js";

function decodeEncodedCommand(command: string): string {
  const match = /-EncodedCommand ([A-Za-z0-9+/=]+)$/u.exec(command);
  if (!match) throw new Error(`missing encoded command: ${command}`);
  return Buffer.from(match[1]!, "base64").toString("utf16le");
}

describe("RemoteShellStrategy", () => {
  it("keeps the POSIX shell wrapper and quoting unchanged", () => {
    expect(POSIX_SHELL_STRATEGY.wrapCommand("echo hi")).toBe("/bin/sh -c 'echo hi'");
    expect(POSIX_SHELL_STRATEGY.quotePath("~/a b")).toBe(`"$HOME"'/a b'`);
    expect(POSIX_SHELL_STRATEGY.mkdir("~/x")).toBe(`mkdir -p "$HOME"'/x'`);
    expect(POSIX_SHELL_STRATEGY.launchCli("~/.raspberrycode/server", ["status"])).toBe(
      `"$HOME"'/.raspberrycode/server/bin/raspberrycode' 'status'`,
    );
  });

  it("wraps Windows commands in an encoded PowerShell invocation", () => {
    const command = WINDOWS_SHELL_STRATEGY.wrapCommand("Write-Output 'hi'");
    expect(command).toMatch(/^powershell -NoProfile -NonInteractive -EncodedCommand /u);
    expect(decodeEncodedCommand(command)).toBe("Write-Output 'hi'");
  });

  it("expands ~/ to USERPROFILE and quotes absolute Windows paths", () => {
    expect(WINDOWS_SHELL_STRATEGY.quotePath("~")).toBe('"$env:USERPROFILE"');
    expect(WINDOWS_SHELL_STRATEGY.quotePath("~/.raspberrycode/server")).toBe(
      '"$env:USERPROFILE\\.raspberrycode\\server"',
    );
    expect(WINDOWS_SHELL_STRATEGY.quotePath("C:\\Program Files\\RaspberryCode")).toBe(
      "'C:\\Program Files\\RaspberryCode'",
    );
  });

  it("resolves ~/ against the detected home directory", () => {
    expect(WINDOWS_SHELL_STRATEGY.resolveHomePath("~/a/b", "C:\\Users\\me")).toBe(
      "C:\\Users\\me\\a\\b",
    );
    expect(WINDOWS_SHELL_STRATEGY.resolveHomePath("C:\\x", "C:\\Users\\me")).toBe("C:\\x");
  });

  it("maps Windows primitives to PowerShell cmdlets", () => {
    expect(WINDOWS_SHELL_STRATEGY.mkdir("~/x")).toContain("New-Item -ItemType Directory -Force");
    expect(WINDOWS_SHELL_STRATEGY.move("~/a", "~/b")).toContain("Move-Item");
    expect(WINDOWS_SHELL_STRATEGY.remove("~/a", { recursive: true })).toContain("-Recurse");
    expect(WINDOWS_SHELL_STRATEGY.extractArchive("~/a.zip", "~/out")).toContain("tar.exe -xf");
    expect(WINDOWS_SHELL_STRATEGY.launchCli("~/.raspberrycode/server", ["status"])).toContain(
      "raspberrycode.cmd",
    );
    expect(WINDOWS_SHELL_STRATEGY.chmodExecutable("~/x")).toBe("$null = $null");
  });

  it("selects the strategy from the detected platform", () => {
    expect(resolveRemoteShellStrategy("win32")).toBe(WINDOWS_SHELL_STRATEGY);
    expect(resolveRemoteShellStrategy("linux")).toBe(POSIX_SHELL_STRATEGY);
    expect(resolveRemoteShellStrategy("darwin")).toBe(POSIX_SHELL_STRATEGY);
  });
});

describe("Windows Source Server commands", () => {
  it("builds a marker-based probe that reads CLI persisted files", () => {
    const command = buildWindowsSourceServerProbeCommand(true);
    expect(command).toContain("__RASPBERRYCODE_PROBE_PLATFORM__");
    expect(command).toContain("__RASPBERRYCODE_PROBE_ROOT__");
    expect(command).toContain("__RASPBERRYCODE_PROBE_RELEASE__");
    expect(command).toContain("__RASPBERRYCODE_PROBE_STATUS__");
    expect(command).toContain("$env:USERPROFILE");
    expect(command).toContain("current.json");
    expect(command).toContain("run\\status.json");
    expect(command).toContain("raspberrycode.cmd");
  });

  it("omits the release identity section when not requested", () => {
    expect(buildWindowsSourceServerProbeCommand(false)).not.toContain(
      "__RASPBERRYCODE_PROBE_RELEASE__",
    );
  });

  it("downloads with curl.exe and verifies with Get-FileHash", () => {
    const command = buildWindowsRemoteArtifactDownloadCommand({
      urls: ["https://example.com/a.zip", "https://mirror.example.com/a.zip"],
      outputPath: "~/.raspberrycode/server/.bootstrap-1/a.zip",
      progressLabel: "Source Server win32-x64",
      expectedSha256: "A".repeat(64),
    });
    expect(command).toContain("curl.exe -fL");
    expect(command).toContain("Get-FileHash");
    expect(command).toContain("a".repeat(64));
    expect(command).toContain("https://mirror.example.com/a.zip");
  });

  it("prepares bootstrap staging and runs the CLI archive update", () => {
    const prepare = buildWindowsPrepareBootstrapRootCommand(
      WINDOWS_SHELL_STRATEGY,
      "~/.raspberrycode/server",
      "~/.raspberrycode/server/.bootstrap-1",
    );
    expect(prepare).toContain(".bootstrap-*");
    expect(prepare).toContain("New-Item -ItemType Directory -Force");

    const install = buildWindowsInstallCommand({
      strategy: WINDOWS_SHELL_STRATEGY,
      serverRoot: "~/.raspberrycode/server",
      bootstrapRoot: "~/.raspberrycode/server/.bootstrap-1",
      bootstrapDir: "~/.raspberrycode/server/.bootstrap-1/extract",
      remoteArchive: "~/.raspberrycode/server/.bootstrap-1/raspberrycode-server.zip",
      force: true,
      allowDowngrade: true,
    });
    expect(install).toContain("tar.exe -xf");
    expect(install).toContain("--strip-components=1");
    expect(install).toContain("raspberrycode.cmd");
    expect(install).toContain("--from-archive");
    expect(install).toContain("--server-root");
    expect(install).toContain("--force");
    expect(install).toContain("--allow-downgrade");
    expect(install).toContain("finally");
  });
});
