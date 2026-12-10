import type { IRemoteBackend } from "@raspberrycode/server/remote/backend.js";
import { getRemoteShellStrategy } from "@raspberrycode/server/remote/backend.js";
import {
  buildRemoteArtifactDownloadCommand,
  buildWindowsRemoteArtifactDownloadCommand,
} from "@raspberrycode/server/remote/remoteAssetInstaller.js";
import { detectRemoteAssetTools } from "@raspberrycode/server/remote/remoteAssetPreflight.js";
import type { ServerReleaseAsset } from "@raspberrycode/server/source-server/transportAdapter.js";

export async function buildSourceServerReleaseDownloadCommand(options: {
  backend: IRemoteBackend;
  release: ServerReleaseAsset;
  remoteArchive: string;
  onLog?: (message: string) => void;
}): Promise<string> {
  if (options.release.urls.length === 0) {
    throw new Error("Source Server release has no remote download URL");
  }
  const tools = await detectRemoteAssetTools(options.backend, {
    log: (message) => options.onLog?.(String(message)),
  });
  if (getRemoteShellStrategy(options.backend).kind === "windows") {
    return buildWindowsRemoteArtifactDownloadCommand({
      urls: options.release.urls,
      outputPath: options.remoteArchive,
      progressLabel: `Source Server ${options.release.target}`,
      expectedSha256: options.release.sha256,
    });
  }
  return buildRemoteArtifactDownloadCommand({
    tool: tools.download,
    urls: options.release.urls,
    outputPath: options.remoteArchive,
    progressLabel: `Source Server ${options.release.target}`,
    totalBytes: options.release.sizeBytes,
    expectedSha256: options.release.sha256,
    sha256Tool: tools.sha256,
    supportsProgress: tools.supportsProgress,
  });
}
