import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createNodeFileSystemAdapter } from "@raspberrycode/adapters/fs";
import type { GlobalOptions, RunContext } from "@raspberrycode/shared-types";

import { runMemoryCommand } from "../src/memory-command.js";

type CapturedWriteStream = NodeJS.WriteStream & {
  output: () => string;
};

const createWriteStream = (): CapturedWriteStream => {
  let output = "";
  return {
    output: () => output,
    write: (
      chunk: string | Uint8Array,
      encodingOrCallback?: BufferEncoding | ((err?: Error | null) => void),
      callback?: (err?: Error | null) => void,
    ): boolean => {
      output += typeof chunk === "string" ? chunk : chunk.toString();
      const writeCallback =
        typeof encodingOrCallback === "function" ? encodingOrCallback : callback;
      writeCallback?.();
      return true;
    },
  } as CapturedWriteStream;
};

const createContext = (): RunContext & {
  stderr: CapturedWriteStream;
  stdout: CapturedWriteStream;
} => ({
  argv: [],
  stderr: createWriteStream(),
  stdin: { isTTY: false } as NodeJS.ReadStream,
  stdout: createWriteStream(),
});

const createOptions = (json = false): GlobalOptions => ({
  force: false,
  json,
  noColor: true,
  verbose: false,
});

function globalFactContent(input: {
  name: string;
  description: string;
  type?: "user" | "feedback" | "reference";
  explicit?: boolean;
  body: string;
}): string {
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

async function createStorageRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "raspberrycode-memory-command-"));
  const memoryRoot = join(root, "memories", "global", "memory");
  await mkdir(memoryRoot, { recursive: true });
  await writeFile(
    join(memoryRoot, "user-backend.md"),
    globalFactContent({
      name: "user-backend",
      description: "Backend engineer.",
      explicit: true,
      body: "Backend engineer.",
    }),
    "utf8",
  );
  await writeFile(
    join(memoryRoot, "MEMORY.md"),
    "- [User backend](user-backend.md) — Backend engineer.\n",
    "utf8",
  );
  return root;
}

test("memory list prints global facts", async () => {
  const root = await createStorageRoot();
  try {
    const ctx = createContext();
    const exitCode = await runMemoryCommand(ctx, createOptions(), ["list"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });

    assert.equal(exitCode, 0);
    assert.match(ctx.stdout.output(), /user-backend\t\[user, explicit\]\tBackend engineer\./);
    assert.equal(ctx.stderr.output(), "");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("memory list --json returns structured summaries", async () => {
  const root = await createStorageRoot();
  try {
    const ctx = createContext();
    const exitCode = await runMemoryCommand(ctx, createOptions(true), ["list"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });

    assert.equal(exitCode, 0);
    const payload = JSON.parse(ctx.stdout.output()) as Array<{ name: string; explicit: boolean }>;
    assert.equal(payload[0]?.name, "user-backend");
    assert.equal(payload[0]?.explicit, true);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("memory show prints the raw fact and rejects unknown names", async () => {
  const root = await createStorageRoot();
  try {
    const ctx = createContext();
    const exitCode = await runMemoryCommand(ctx, createOptions(), ["show", "user-backend"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });
    assert.equal(exitCode, 0);
    assert.match(ctx.stdout.output(), /Backend engineer\./);

    const missingCtx = createContext();
    const missingExitCode = await runMemoryCommand(
      missingCtx,
      createOptions(),
      ["show", "missing"],
      {
        cliStorageRoot: root,
        enabled: true,
        fileSystem: createNodeFileSystemAdapter(),
      },
    );
    assert.equal(missingExitCode, 1);
    assert.match(missingCtx.stderr.output(), /Global memory not found: missing/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("memory delete removes the fact and writes a tombstone", async () => {
  const root = await createStorageRoot();
  try {
    const ctx = createContext();
    const exitCode = await runMemoryCommand(ctx, createOptions(), ["delete", "user-backend"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });

    assert.equal(exitCode, 0);
    assert.match(ctx.stdout.output(), /Deleted global memory: user-backend/);
    await assert.rejects(
      readFile(join(root, "memories", "global", "memory", "user-backend.md"), "utf8"),
    );
    const tombstone = await readFile(
      join(root, "memories", "global", ".rejected", "user-backend.md"),
      "utf8",
    );
    assert.match(tombstone, /deletedAt:/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("memory verify updates lastVerifiedAt", async () => {
  const root = await createStorageRoot();
  try {
    const ctx = createContext();
    const exitCode = await runMemoryCommand(ctx, createOptions(), ["verify", "user-backend"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });

    assert.equal(exitCode, 0);
    assert.match(ctx.stdout.output(), /Verified global memory: user-backend/);
    const content = await readFile(
      join(root, "memories", "global", "memory", "user-backend.md"),
      "utf8",
    );
    assert.doesNotMatch(content, /lastVerifiedAt: "2026-01-01T00:00:00.000Z"/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("memory status reports counts and enabled state", async () => {
  const root = await createStorageRoot();
  try {
    const ctx = createContext();
    const exitCode = await runMemoryCommand(ctx, createOptions(), ["status"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });

    assert.equal(exitCode, 0);
    assert.match(ctx.stdout.output(), /Global Memory: enabled/);
    assert.match(ctx.stdout.output(), /Facts: 1 \(stale: 0\)/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("memory rejects unknown subcommands and bad arity", async () => {
  const root = await createStorageRoot();
  try {
    const unknownCtx = createContext();
    const unknownExitCode = await runMemoryCommand(unknownCtx, createOptions(), ["unknown"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });
    assert.equal(unknownExitCode, 1);
    assert.match(unknownCtx.stderr.output(), /Unknown memory command: unknown/);

    const arityCtx = createContext();
    const arityExitCode = await runMemoryCommand(arityCtx, createOptions(), ["show"], {
      cliStorageRoot: root,
      enabled: true,
      fileSystem: createNodeFileSystemAdapter(),
    });
    assert.equal(arityExitCode, 1);
    assert.match(arityCtx.stderr.output(), /Usage: raspberrycode memory/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
