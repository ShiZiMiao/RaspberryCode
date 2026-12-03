import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createNodeFileSystemAdapter } from "../../packages/adapters/dist/fs/index.js";

import {
  startScriptedProvider,
  stopScriptedProvider,
} from "../compact-microcompact/scripted-provider.mjs";
import { createApp, loadRaspberryCodeModules } from "./memory-e2e-runtime.mjs";

const modelId = "memory-e2e-model";

function completion(content) {
  return {
    body: {
      content: [{ text: content, type: "text" }],
      id: "msg_global_memory",
      model: modelId,
      role: "assistant",
      stop_reason: "end_turn",
      stop_sequence: null,
      type: "message",
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  };
}

function globalFactContent(input) {
  return [
    "---",
    `name: ${JSON.stringify(input.name)}`,
    `description: ${JSON.stringify(input.description)}`,
    "metadata:",
    "  node_type: memory",
    `  type: ${input.type ?? "user"}`,
    "  scope: global",
    `  explicit: ${input.explicit === true ? "true" : "false"}`,
    '  lastVerifiedAt: "2026-01-01T00:00:00.000Z"',
    '  modifiedAt: "2026-01-01T00:00:00.000Z"',
    "  sources: []",
    "---",
    "",
    input.body,
    "",
  ].join("\n");
}

test("global memory E2E: read path, remote sync, delete tombstone", async () => {
  const modules = await loadRaspberryCodeModules();
  const runRoot = await mkdtemp(join(tmpdir(), "raspberrycode-global-memory-e2e-"));
  const workspace = join(runRoot, "workspace");
  const storageRoot = join(runRoot, "storage");
  await mkdir(workspace, { recursive: true });
  await mkdir(storageRoot, { recursive: true });

  const cliStorageRoot = join(storageRoot, "cli");
  const globalRoot = modules.core.resolveGlobalMemoryRoot({ cliStorageRoot });
  const remoteRoot = join(
    cliStorageRoot,
    "memories",
    "global",
    "machines",
    "machine-a",
    "memory",
  );
  await mkdir(globalRoot, { recursive: true });
  await mkdir(remoteRoot, { recursive: true });
  await writeFile(
    join(globalRoot, "user-backend.md"),
    globalFactContent({
      name: "user-backend",
      description: "Backend engineer.",
      explicit: true,
      body: "Backend engineer.",
    }),
    "utf8",
  );
  await writeFile(
    join(globalRoot, "MEMORY.md"),
    "- [User backend](user-backend.md) — Backend engineer.\n",
    "utf8",
  );
  await writeFile(
    join(remoteRoot, "MEMORY.md"),
    "- [Remote fact](remote-fact.md) — Learned remotely.\n",
    "utf8",
  );

  const provider = await startScriptedProvider({
    name: "global-memory-e2e",
    handler: async () => completion("Global memory E2E completed."),
  });

  try {
    const localApp = await createApp({
      modules,
      provider,
      sessionId: "global-memory-e2e-local",
      storageRoot,
      workspace,
      globalMemory: { enabled: true, machineId: "machine-a" },
    });
    try {
      await localApp.submitPrompt("GlobalMemoryE2ELocal check");
    } finally {
      await localApp.close?.();
    }
    const localRequestText = provider.records
      .map((record) => record.requestBody)
      .join("\n");
    assert.match(localRequestText, /# Global Memory/);
    assert.match(localRequestText, /user-backend\.md/);

    const remoteApp = await createApp({
      modules,
      provider,
      sessionId: "global-memory-e2e-remote",
      storageRoot,
      workspace,
      globalMemory: { enabled: true, machineId: "machine-a" },
      remoteSessionId: "remote-session-1",
    });
    try {
      await remoteApp.submitPrompt("GlobalMemoryE2ERemote check");
      const remoteRequestText = provider.records
        .map((record) => record.requestBody)
        .join("\n");
      assert.match(remoteRequestText, /remote-fact\.md/);

      const snapshot = await remoteApp.runtime.syncGlobalMemory({
        version: 1,
        machineId: "machine-a",
        facts: [
          {
            name: "learned-remotely",
            content: globalFactContent({
              name: "learned-remotely",
              description: "Learned remotely.",
              body: "Learned remotely.",
            }),
            hash: "remote-hash",
          },
        ],
        tombstones: [],
      });
      assert.equal(snapshot?.machineId, "machine-a");
      assert.equal(
        snapshot?.facts.some((fact) => fact.name === "learned-remotely"),
        true,
      );
      const learnedContent = await readFile(
        join(remoteRoot, "learned-remotely.md"),
        "utf8",
      );
      assert.match(learnedContent, /Learned remotely\./);

      const rejected = await remoteApp.runtime.syncGlobalMemory({
        version: 1,
        machineId: "machine-b",
        facts: [],
        tombstones: [],
      });
      assert.equal(rejected, undefined);
    } finally {
      await remoteApp.close?.();
    }

    const deleted = await modules.core.deleteGlobalMemory({
      fileSystem: createNodeFileSystemAdapter(),
      cliStorageRoot,
      name: "user-backend",
    });
    assert.equal(deleted, true);
    await assert.rejects(readFile(join(globalRoot, "user-backend.md"), "utf8"));
    const tombstone = await readFile(
      join(cliStorageRoot, "memories", "global", ".rejected", "user-backend.md"),
      "utf8",
    );
    assert.match(tombstone, /deletedAt:/);
  } finally {
    await stopScriptedProvider(provider);
    await rm(runRoot, { force: true, recursive: true });
  }
});
