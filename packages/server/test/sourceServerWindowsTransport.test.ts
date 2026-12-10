import { PassThrough } from "node:stream";
import { Emitter } from "@raspberrycode/rpc";
import type {
  IRemoteBackend,
  RemoteEnvironment,
  StdioStream,
} from "@raspberrycode/server/remote/backend.js";
import { WINDOWS_SHELL_STRATEGY } from "@raspberrycode/server/remote/posixShell.js";
import { createSourceServerTransportAdapter } from "@raspberrycode/server/source-server/transportAdapter.js";
import { describe, expect, it } from "vitest";

function completedStream(stdout: string, stderr = "", exitCode = 0): StdioStream {
  const stdin = new PassThrough();
  const stdoutStream = new PassThrough();
  const stderrStream = new PassThrough();
  const closed = new Emitter<number>();
  setTimeout(() => {
    stdoutStream.end(stdout);
    stderrStream.end(stderr);
    closed.fire(exitCode);
  }, 0);
  return { stdin, stdout: stdoutStream, stderr: stderrStream, onClose: closed.event };
}

class FakeWindowsBackend implements IRemoteBackend {
  readonly shellStrategy = WINDOWS_SHELL_STRATEGY;
  readonly commands: string[] = [];
  readonly uploads: Array<{ localPath: string; remotePath: string }> = [];

  dispose(): void {}

  detect(): Promise<RemoteEnvironment> {
    return Promise.resolve({ platform: "win32", arch: "x64" });
  }

  upload(localPath: string, remotePath: string): Promise<void> {
    this.uploads.push({ localPath, remotePath });
    return Promise.resolve();
  }

  exists(): Promise<boolean> {
    return Promise.resolve(false);
  }

  readFile(): Promise<string> {
    return Promise.resolve("ingress-token-value");
  }

  exec(command: string): Promise<StdioStream> {
    this.commands.push(command);
    if (command.includes("__RASPBERRYCODE_PROBE_PLATFORM__")) {
      return Promise.resolve(
        completedStream(
          "__RASPBERRYCODE_PROBE_PLATFORM__\nwin32\n" +
            "__RASPBERRYCODE_PROBE_ARCH__\nX64\n" +
            "__RASPBERRYCODE_PROBE_ROOT__\nC:\\Users\\me\\.raspberrycode\\server\n" +
            "__RASPBERRYCODE_PROBE_KERNEL__\n\n" +
            "__RASPBERRYCODE_PROBE_LIBC__\n\n" +
            "__RASPBERRYCODE_PROBE_INSTALLED__\n0\n" +
            "__RASPBERRYCODE_PROBE_END__\n",
        ),
      );
    }
    if (command.includes("Get-Command tar.exe")) {
      return Promise.resolve(completedStream("tar=tar\n"));
    }
    if (command.includes("tar.exe -xf")) {
      return Promise.resolve(completedStream('{"ok":true,"applied":true}\n'));
    }
    if (command.includes("'serve'")) {
      return Promise.resolve(
        completedStream('{"state":"ready","port":43123,"serviceRegistered":false}\n'),
      );
    }
    return Promise.resolve(completedStream(""));
  }
}

const target = {
  kind: "ssh" as const,
  host: "windows.example.com",
  port: 22,
  username: "me",
  assetInstallMode: "local-download-upload" as const,
};

describe("Windows Source Server transport", () => {
  it("probes with the PowerShell marker script", async () => {
    const backend = new FakeWindowsBackend();
    const adapter = createSourceServerTransportAdapter("ssh", {
      createBackend: async () => backend,
    });

    await expect(adapter.probe(target, {})).resolves.toMatchObject({
      platform: "win32",
      arch: "x64",
      installed: false,
    });
    expect(backend.commands[0]).toContain("__RASPBERRYCODE_PROBE_PLATFORM__");
    expect(backend.commands[0]).toContain("$env:USERPROFILE");
  });

  it("installs the zip archive through tar.exe and the Windows launcher", async () => {
    const backend = new FakeWindowsBackend();
    const adapter = createSourceServerTransportAdapter("ssh", {
      createBackend: async () => backend,
    });

    await adapter.installOrUpdate(
      target,
      {
        localArchivePath: "C:\\cache\\raspberrycode-server-win32-x64.zip",
        target: "win32-x64",
        version: "0.3.1",
        sha256: "a".repeat(64),
        sizeBytes: 1024,
        urls: ["raspberrycode-server-win32-x64.zip"],
      },
      {},
    );

    expect(backend.uploads).toHaveLength(1);
    expect(backend.uploads[0]?.remotePath).toContain("raspberrycode-server.zip");
    const installCommand = backend.commands.find((command) => command.includes("tar.exe -xf"));
    expect(installCommand).toContain("raspberrycode.cmd");
    expect(installCommand).toContain("--from-archive");
    expect(installCommand).toContain("--server-root");
  });

  it("launches the daemon and CLI commands through raspberrycode.cmd", async () => {
    const backend = new FakeWindowsBackend();
    const adapter = createSourceServerTransportAdapter("ssh", {
      createBackend: async () => backend,
    });

    await expect(adapter.ensureDaemon(target, {})).resolves.toMatchObject({
      port: 43123,
      ingressToken: "ingress-token-value",
    });
    const serveCommand = backend.commands.find((command) => command.includes("'serve'"));
    expect(serveCommand).toContain("raspberrycode.cmd");
    expect(serveCommand).toContain("$env:USERPROFILE");

    await adapter.exec(target, ["status"], {});
    const statusCommand = backend.commands.at(-1);
    expect(statusCommand).toContain("raspberrycode.cmd");
    expect(statusCommand).toContain("'status'");
    expect(statusCommand).toContain("--server-root");
  });
});
