import { basename, join } from "node:path";

import { createConfig, resolvePath } from "@raspberrycode/adapters/config";
import { createNodeFileSystemAdapter } from "@raspberrycode/adapters/fs";
import {
  deleteGlobalMemory,
  getGlobalMemoryStatus,
  listGlobalMemories,
  readGlobalMemory,
  verifyGlobalMemory,
} from "@raspberrycode/core";
import type { TuiSubmitPromptResult } from "@raspberrycode/tui";

import type { CommandCenterDeps } from "../types.js";

const MEMORY_USAGE =
  "Usage: /memory [list|show <name>|delete <name>|verify <name>|status]";

export async function handleMemoryCommand(
  args: string,
  deps: CommandCenterDeps,
): Promise<TuiSubmitPromptResult> {
  const [subcommand = "list", ...rest] = args.trim().split(/\s+/u).filter(Boolean);
  const fileSystem = createNodeFileSystemAdapter();
  const config = createConfig();
  const storageRoot = resolvePath(config.config.storage.dir);
  const cliStorageRoot = basename(storageRoot) === "cli" ? storageRoot : join(storageRoot, "cli");
  const enabled = config.config.memory.global.enabled === true;

  try {
    switch (subcommand) {
      case "list": {
        if (rest.length > 0) return usage(deps);
        const memories = await listGlobalMemories({ fileSystem, cliStorageRoot });
        if (memories.length === 0) {
          return { mode: deps.getMode?.(), response: "No global memories." };
        }
        return {
          mode: deps.getMode?.(),
          response: memories
            .map((memory) => {
              const flags = [
                memory.type,
                memory.explicit ? "explicit" : undefined,
                memory.stale ? "stale" : undefined,
              ]
                .filter(Boolean)
                .join(", ");
              return `${memory.name} [${flags}] — ${memory.description}`;
            })
            .join("\n"),
        };
      }
      case "show": {
        if (rest.length !== 1) return usage(deps);
        const memory = await readGlobalMemory({
          fileSystem,
          cliStorageRoot,
          name: rest[0]!,
        });
        return {
          mode: deps.getMode?.(),
          response: memory ? memory.content : `Global memory not found: ${rest[0]}`,
        };
      }
      case "delete": {
        if (rest.length !== 1) return usage(deps);
        const deleted = await deleteGlobalMemory({
          fileSystem,
          cliStorageRoot,
          name: rest[0]!,
        });
        return {
          mode: deps.getMode?.(),
          response: deleted
            ? `Deleted global memory: ${rest[0]}`
            : `Global memory not found: ${rest[0]}`,
        };
      }
      case "verify": {
        if (rest.length !== 1) return usage(deps);
        const verified = await verifyGlobalMemory({
          fileSystem,
          cliStorageRoot,
          name: rest[0]!,
        });
        return {
          mode: deps.getMode?.(),
          response: verified
            ? `Verified global memory: ${rest[0]}`
            : `Global memory not found: ${rest[0]}`,
        };
      }
      case "status": {
        if (rest.length > 0) return usage(deps);
        const status = await getGlobalMemoryStatus({ fileSystem, cliStorageRoot, enabled });
        return {
          mode: deps.getMode?.(),
          response: [
            `Global Memory: ${status.enabled ? "enabled" : "disabled"}`,
            `Root: ${status.rootDir}`,
            `Facts: ${status.count} (stale: ${status.staleCount})`,
            `Candidates: ${status.candidateCount}`,
            `Rejected: ${status.rejectedCount}`,
          ].join("\n"),
        };
      }
      default:
        return usage(deps);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      mode: deps.getMode?.(),
      response: `Global Memory command failed: ${message}`,
    };
  }
}

function usage(deps: CommandCenterDeps): TuiSubmitPromptResult {
  return { mode: deps.getMode?.(), response: MEMORY_USAGE };
}
