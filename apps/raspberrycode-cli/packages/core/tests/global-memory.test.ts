import { describe, expect, it } from "vitest";

import {
  serializeGlobalCandidateEvent,
  writeGlobalCandidatesFromProjectMemory,
} from "../src/memory/global/global-candidates.js";
import { mergeGlobalMemoryFacts } from "../src/memory/global/global-conflict.js";
import { deleteGlobalMemoryFact } from "../src/memory/global/global-delete.js";
import {
  parseGlobalFact,
  serializeGlobalFact,
  type GlobalMemoryFact,
} from "../src/memory/global/global-fact.js";
import { buildGlobalMemoryIndex } from "../src/memory/global/global-index.js";
import {
  applyGlobalMemorySyncSnapshot,
  buildGlobalMemorySyncSnapshot,
} from "../src/memory/global/global-memory-sync.js";
import { promoteGlobalMemoryCandidates } from "../src/memory/global/global-promotion.js";
import {
  isGlobalReferencePromotable,
  writeGlobalReferenceCandidatesFromProjectMemory,
} from "../src/memory/global/global-reference.js";
import { resolveEnabledGlobalMemoryRoot } from "../src/runtime/helpers/project-memory.js";
import { isGlobalMemoryStale } from "../src/memory/global/global-stale.js";
import {
  readGlobalSyncState,
  writeGlobalSyncState,
} from "../src/memory/global/global-sync-state.js";
import { resolveGlobalMemoryMachineId } from "../src/memory/global/machine-id.js";
import { redactSecrets } from "../src/memory/global/secret-sanitizer.js";
import { MemoryFileSystem } from "./memory-test-utils.js";

const DAY_MS = 86_400_000;

function fact(overrides: Partial<GlobalMemoryFact> = {}): GlobalMemoryFact {
  return {
    name: "no-rejected-options",
    description: "Do not mention rejected options after applying the chosen one.",
    type: "feedback",
    body: "After applying the chosen option, do not mention the rejected option again.",
    explicit: false,
    lastVerifiedAt: new Date(0).toISOString(),
    modifiedAt: new Date(0).toISOString(),
    sources: [
      {
        projectKey: "project-a",
        sessionId: "session-a",
        firstSeenAt: new Date(0).toISOString(),
        lastSeenAt: new Date(0).toISOString(),
        evidenceCount: 1,
      },
    ],
    ...overrides,
  };
}

describe("global memory fact", () => {
  it("round-trips frontmatter and body", () => {
    const original = fact({ explicit: true, referenceKind: undefined });
    const parsed = parseGlobalFact(serializeGlobalFact(original));
    expect(parsed).toMatchObject({
      name: original.name,
      description: original.description,
      type: original.type,
      body: original.body,
      explicit: true,
      sources: original.sources,
    });
  });

  it("rejects facts without a supported type", () => {
    const content = serializeGlobalFact(fact()).replace("type: feedback", "type: project");
    expect(parseGlobalFact(content)).toBeUndefined();
  });
});

describe("global memory index", () => {
  it("groups user/feedback and references", () => {
    const index = buildGlobalMemoryIndex([
      fact(),
      fact({
        name: "linear-platform",
        description: "Bugs are tracked in Linear.",
        type: "reference",
        referenceKind: "tool",
        explicit: true,
      }),
    ]);
    expect(index).toContain("## User & Feedback");
    expect(index).toContain("## References");
    expect(index).toContain("no-rejected-options.md");
    expect(index).toContain("linear-platform.md");
  });

  it("marks stale user/feedback and omits stale references", () => {
    const nowMs = 200 * DAY_MS;
    const staleUser = fact({
      lastVerifiedAt: new Date(0).toISOString(),
      modifiedAt: new Date(0).toISOString(),
    });
    const staleReference = fact({
      name: "stale-reference",
      type: "reference",
      referenceKind: "tool",
      lastVerifiedAt: new Date(0).toISOString(),
      modifiedAt: new Date(0).toISOString(),
    });
    const index = buildGlobalMemoryIndex([staleUser, staleReference], nowMs);
    expect(index).toContain("[stale:");
    expect(index).not.toContain("stale-reference.md");
  });

  it("never marks explicit facts stale", () => {
    const explicit = fact({ explicit: true });
    expect(isGlobalMemoryStale(explicit, 400 * DAY_MS)).toBe(false);
  });
});

describe("global memory conflict", () => {
  it("prefers explicit over non-explicit", () => {
    const local = fact({ explicit: true, body: "local" });
    const remote = fact({ explicit: false, body: "remote" });
    expect(mergeGlobalMemoryFacts(local, remote)?.fact.body).toBe("local");
  });

  it("reports a conflict when both explicit facts differ", () => {
    const local = fact({ explicit: true, body: "local", modifiedAt: "2026-01-01T00:00:00.000Z" });
    const remote = fact({ explicit: true, body: "remote", modifiedAt: "2026-02-01T00:00:00.000Z" });
    const result = mergeGlobalMemoryFacts(local, remote);
    expect(result?.fact.body).toBe("remote");
    expect(result?.conflict?.reason).toBe("both-explicit");
  });

  it("reports a conflict when both non-explicit facts differ", () => {
    const local = fact({ body: "local" });
    const remote = fact({ body: "remote" });
    expect(mergeGlobalMemoryFacts(local, remote)?.conflict?.reason).toBe("both-non-explicit");
  });
});

describe("global memory secret sanitizer", () => {
  it("redacts known token formats", () => {
    const result = redactSecrets("token=abcdefgh12345678 and sk-1234567890abcdefghij");
    expect(result.redacted).toBe(true);
    expect(result.text).toContain("[REDACTED]");
    expect(result.text).not.toContain("sk-1234567890abcdefghij");
  });

  it("leaves ordinary prose unchanged", () => {
    const result = redactSecrets("Use the real database for integration tests.");
    expect(result.redacted).toBe(false);
    expect(result.text).toBe("Use the real database for integration tests.");
  });
});

describe("global memory promotion", () => {
  it("promotes a candidate seen in two distinct projects", async () => {
    const fileSystem = new MemoryFileSystem({
      "/global/candidates/a.md": serializeGlobalCandidateEvent({
        name: "no-rejected-options",
        description: "Do not mention rejected options.",
        type: "feedback",
        body: "Do not mention rejected options.",
        projectKey: "project-a",
        sessionId: "session-a",
        observedAt: "2026-01-01T00:00:00.000Z",
        explicit: false,
      }),
      "/global/candidates/b.md": serializeGlobalCandidateEvent({
        name: "no-rejected-options",
        description: "Do not mention rejected options.",
        type: "feedback",
        body: "Do not mention rejected options.",
        projectKey: "project-b",
        sessionId: "session-b",
        observedAt: "2026-01-02T00:00:00.000Z",
        explicit: false,
      }),
    });

    const result = await promoteGlobalMemoryCandidates({
      fileSystem,
      memoryRoot: "/global/memory",
      candidatesRoot: "/global/candidates",
      rejectedRoot: "/global/rejected",
      nowMs: Date.parse("2026-01-03T00:00:00.000Z"),
    });

    expect(result.promoted).toEqual(["no-rejected-options"]);
    expect(fileSystem.files["/global/memory/no-rejected-options.md"]).toContain(
      "Do not mention rejected options.",
    );
    expect(fileSystem.files["/global/memory/MEMORY.md"]).toContain("no-rejected-options.md");
  });

  it("does not promote a candidate seen in only one project", async () => {
    const fileSystem = new MemoryFileSystem({
      "/global/candidates/a.md": serializeGlobalCandidateEvent({
        name: "single-project",
        description: "Only seen once.",
        type: "feedback",
        body: "Only seen once.",
        projectKey: "project-a",
        sessionId: "session-a",
        observedAt: "2026-01-01T00:00:00.000Z",
        explicit: false,
      }),
    });

    const result = await promoteGlobalMemoryCandidates({
      fileSystem,
      memoryRoot: "/global/memory",
      candidatesRoot: "/global/candidates",
      rejectedRoot: "/global/rejected",
      nowMs: Date.parse("2026-01-03T00:00:00.000Z"),
    });

    expect(result.promoted).toEqual([]);
    expect(fileSystem.files["/global/memory/single-project.md"]).toBeUndefined();
  });

  it("does not promote a tombstoned candidate", async () => {
    const fileSystem = new MemoryFileSystem({
      "/global/candidates/a.md": serializeGlobalCandidateEvent({
        name: "rejected-memory",
        description: "Rejected by the user.",
        type: "feedback",
        body: "Rejected by the user.",
        projectKey: "project-a",
        sessionId: "session-a",
        observedAt: "2026-01-01T00:00:00.000Z",
        explicit: true,
      }),
      "/global/rejected/rejected-memory.md": [
        "---",
        'name: "rejected-memory"',
        'description: "Rejected by the user."',
        'deletedAt: "2026-01-02T00:00:00.000Z"',
        "---",
        "",
      ].join("\n"),
    });

    const result = await promoteGlobalMemoryCandidates({
      fileSystem,
      memoryRoot: "/global/memory",
      candidatesRoot: "/global/candidates",
      rejectedRoot: "/global/rejected",
      nowMs: Date.parse("2026-01-03T00:00:00.000Z"),
    });

    expect(result.promoted).toEqual([]);
    expect(fileSystem.files["/global/memory/rejected-memory.md"]).toBeUndefined();
  });
});

describe("global candidates from project memory", () => {
  it("writes candidates for user/feedback facts only", async () => {
    const fileSystem = new MemoryFileSystem({
      "/project/memory/user-backend.md": serializeGlobalFact(
        fact({ name: "user-backend", type: "user", body: "Backend engineer." }),
      ),
      "/project/memory/project-fact.md": serializeGlobalFact(
        fact({ name: "project-fact", type: "user", body: "Project-only fact." }),
      ).replace("type: user", "type: project"),
    });

    const written = await writeGlobalCandidatesFromProjectMemory({
      fileSystem,
      projectMemoryRoot: "/project/memory",
      candidatesRoot: "/global/candidates",
      projectKey: "project-a",
      sessionId: "session-a",
      observedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(written).toEqual(["user-backend"]);
    expect(
      Object.keys(fileSystem.files).some(
        (path) => path.startsWith("/global/candidates/") && path.includes("user-backend"),
      ),
    ).toBe(true);
    expect(
      Object.keys(fileSystem.files).some(
        (path) => path.startsWith("/global/candidates/") && path.includes("project-fact"),
      ),
    ).toBe(false);
  });
});

describe("global memory sync", () => {
  it("builds a snapshot with user/feedback only and skips secrets", async () => {
    const fileSystem = new MemoryFileSystem({
      "/global/memory/user-backend.md": serializeGlobalFact(
        fact({ name: "user-backend", type: "user", body: "Backend engineer." }),
      ),
      "/global/memory/linear.md": serializeGlobalFact(
        fact({
          name: "linear",
          type: "reference",
          referenceKind: "tool",
          body: "Bugs are tracked in Linear.",
        }),
      ),
      "/global/memory/leaked-token.md": serializeGlobalFact(
        fact({ name: "leaked-token", body: "token=abcdefgh12345678" }),
      ),
      "/global/rejected/old-fact.md": [
        "---",
        'name: "old-fact"',
        'description: "Old fact."',
        'deletedAt: "2026-01-02T00:00:00.000Z"',
        "---",
        "",
      ].join("\n"),
    });

    const snapshot = await buildGlobalMemorySyncSnapshot({
      fileSystem,
      memoryRoot: "/global/memory",
      rejectedRoot: "/global/rejected",
      machineId: "machine-a",
    });

    expect(snapshot.machineId).toBe("machine-a");
    expect(snapshot.facts.map((item) => item.name)).toEqual(["user-backend"]);
    expect(snapshot.tombstones.map((item) => item.name)).toEqual(["old-fact"]);
  });

  it("applies remote facts and tombstones with conflict rules", async () => {
    const fileSystem = new MemoryFileSystem({
      "/remote/memory/local-explicit.md": serializeGlobalFact(
        fact({
          name: "local-explicit",
          explicit: true,
          body: "local",
          modifiedAt: "2026-01-01T00:00:00.000Z",
        }),
      ),
      "/remote/memory/local-non-explicit.md": serializeGlobalFact(
        fact({
          name: "local-non-explicit",
          explicit: false,
          body: "local",
          modifiedAt: "2026-01-01T00:00:00.000Z",
        }),
      ),
      "/remote/memory/deleted.md": serializeGlobalFact(
        fact({ name: "deleted", modifiedAt: "2026-01-01T00:00:00.000Z" }),
      ),
      "/remote/memory/newer-than-tombstone.md": serializeGlobalFact(
        fact({ name: "newer-than-tombstone", modifiedAt: "2026-03-01T00:00:00.000Z" }),
      ),
    });

    await applyGlobalMemorySyncSnapshot({
      fileSystem,
      memoryRoot: "/remote/memory",
      rejectedRoot: "/remote/rejected",
      snapshot: {
        version: 1,
        machineId: "machine-a",
        facts: [
          {
            name: "local-explicit",
            content: serializeGlobalFact(
              fact({
                name: "local-explicit",
                explicit: false,
                body: "remote",
                modifiedAt: "2026-02-01T00:00:00.000Z",
              }),
            ),
            hash: "remote-explicit",
          },
          {
            name: "local-non-explicit",
            content: serializeGlobalFact(
              fact({
                name: "local-non-explicit",
                explicit: true,
                body: "remote",
                modifiedAt: "2026-02-01T00:00:00.000Z",
              }),
            ),
            hash: "remote-non-explicit",
          },
          {
            name: "brand-new",
            content: serializeGlobalFact(fact({ name: "brand-new", body: "remote" })),
            hash: "brand-new",
          },
        ],
        tombstones: [
          {
            name: "deleted",
            description: "Deleted remotely.",
            deletedAt: "2026-02-01T00:00:00.000Z",
          },
          {
            name: "newer-than-tombstone",
            description: "Deleted remotely.",
            deletedAt: "2026-02-01T00:00:00.000Z",
          },
        ],
      },
    });

    expect(fileSystem.files["/remote/memory/local-explicit.md"]).toContain("local");
    expect(fileSystem.files["/remote/memory/local-non-explicit.md"]).toContain("remote");
    expect(fileSystem.files["/remote/memory/brand-new.md"]).toContain("remote");
    expect(fileSystem.files["/remote/memory/deleted.md"]).toBeUndefined();
    expect(fileSystem.files["/remote/rejected/deleted.md"]).toContain("Deleted remotely.");
    // 本地更新比 tombstone 新：保留本地事实，不写 tombstone。
    expect(fileSystem.files["/remote/memory/newer-than-tombstone.md"]).toBeDefined();
    expect(fileSystem.files["/remote/rejected/newer-than-tombstone.md"]).toBeUndefined();
    expect(fileSystem.files["/remote/memory/MEMORY.md"]).toContain("brand-new.md");
  });
});

describe("global memory task type isolation", () => {
  const memory = {
    cliStorageRoot: "/storage/cli",
    enabled: true,
    use: true,
    global: { enabled: true, machineId: "machine-a" },
  };

  it.each(["interactive", "fork", "selection_side_chat", "workflow_parent"] as const)(
    "resolves Global Memory for Main-equivalent %s",
    (taskType) => {
      expect(resolveEnabledGlobalMemoryRoot({ memory, taskType })).toBeDefined();
    },
  );

  it.each(["workflow_child", "subagent_child", "nested_workflow_child"] as const)(
    "does not resolve Global Memory for %s",
    (taskType) => {
      expect(resolveEnabledGlobalMemoryRoot({ memory, taskType })).toBeUndefined();
    },
  );

  it("uses the per-machine namespace for remote sessions", () => {
    const root = resolveEnabledGlobalMemoryRoot({
      memory,
      remoteSessionId: "remote-session-1",
      taskType: "interactive",
    });
    expect(root).toContain("machines");
    expect(root).toContain("machine-a");
  });
});

describe("global memory delete", () => {
  it("writes a tombstone, removes the fact, and rebuilds the index", async () => {
    const fileSystem = new MemoryFileSystem({
      "/global/memory/old-fact.md": serializeGlobalFact(
        fact({ name: "old-fact", body: "Old fact." }),
      ),
      "/global/memory/keep-fact.md": serializeGlobalFact(
        fact({ name: "keep-fact", body: "Keep fact." }),
      ),
    });

    await deleteGlobalMemoryFact({
      fileSystem,
      memoryRoot: "/global/memory",
      rejectedRoot: "/global/rejected",
      name: "old-fact",
      description: "Old fact.",
      nowMs: Date.parse("2026-02-01T00:00:00.000Z"),
      machineId: "machine-a",
      reason: "user-deleted",
    });

    expect(fileSystem.files["/global/memory/old-fact.md"]).toBeUndefined();
    expect(fileSystem.files["/global/memory/keep-fact.md"]).toBeDefined();
    expect(fileSystem.files["/global/rejected/old-fact.md"]).toContain(
      'deletedAt: "2026-02-01T00:00:00.000Z"',
    );
    expect(fileSystem.files["/global/rejected/old-fact.md"]).toContain('machineId: "machine-a"');
    expect(fileSystem.files["/global/rejected/old-fact.md"]).toContain('reason: "user-deleted"');
    expect(fileSystem.files["/global/memory/MEMORY.md"]).toContain("keep-fact.md");
    expect(fileSystem.files["/global/memory/MEMORY.md"]).not.toContain("old-fact.md");
  });
});

describe("global reference", () => {
  it("promotes explicit tool references and requires confirmation for non-explicit ones", () => {
    expect(
      isGlobalReferencePromotable({
        fact: { type: "reference", referenceKind: "tool", explicit: true },
        distinctProjects: 1,
        confirmed: false,
      }),
    ).toBe(true);
    expect(
      isGlobalReferencePromotable({
        fact: { type: "reference", referenceKind: "tool", explicit: false },
        distinctProjects: 2,
        confirmed: false,
      }),
    ).toBe(false);
    expect(
      isGlobalReferencePromotable({
        fact: { type: "reference", referenceKind: "tool", explicit: false },
        distinctProjects: 2,
        confirmed: true,
      }),
    ).toBe(true);
    expect(
      isGlobalReferencePromotable({
        fact: { type: "reference", referenceKind: "project-resource", explicit: true },
        distinctProjects: 3,
        confirmed: true,
      }),
    ).toBe(false);
  });

  it("writes reference candidates only for tool references", async () => {
    const fileSystem = new MemoryFileSystem({
      "/project/memory/tool-ref.md": serializeGlobalFact(
        fact({
          name: "tool-ref",
          type: "reference",
          referenceKind: "tool",
          body: "Use the Linear dashboard.",
        }),
      ),
      "/project/memory/project-ref.md": serializeGlobalFact(
        fact({
          name: "project-ref",
          type: "reference",
          referenceKind: "project-resource",
          body: "Project dashboard.",
        }),
      ),
    });

    const written = await writeGlobalReferenceCandidatesFromProjectMemory({
      fileSystem,
      projectMemoryRoot: "/project/memory",
      candidatesRoot: "/global/reference-candidates",
      projectKey: "project-a",
      sessionId: "session-a",
      observedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(written).toEqual(["tool-ref"]);
    expect(
      Object.keys(fileSystem.files).some(
        (path) => path.startsWith("/global/reference-candidates/") && path.includes("tool-ref"),
      ),
    ).toBe(true);
    expect(
      Object.keys(fileSystem.files).some(
        (path) =>
          path.startsWith("/global/reference-candidates/") && path.includes("project-ref"),
      ),
    ).toBe(false);
  });
});

describe("global sync state", () => {
  it("round-trips hashes and remote machine id", async () => {
    const fileSystem = new MemoryFileSystem({});
    await writeGlobalSyncState({
      fileSystem,
      path: "/global/.sync-state.json",
      state: {
        version: 1,
        lastSyncedAt: "2026-01-01T00:00:00.000Z",
        remoteMachineId: "machine-a",
        hashes: { "user-backend": "abc" },
      },
    });

    await expect(
      readGlobalSyncState({ fileSystem, path: "/global/.sync-state.json" }),
    ).resolves.toEqual({
      version: 1,
      lastSyncedAt: "2026-01-01T00:00:00.000Z",
      remoteMachineId: "machine-a",
      hashes: { "user-backend": "abc" },
    });
  });

  it("falls back to an empty state for missing or invalid files", async () => {
    const fileSystem = new MemoryFileSystem({
      "/global/.sync-state.json": "{not-json",
    });

    await expect(
      readGlobalSyncState({ fileSystem, path: "/global/.sync-state.json" }),
    ).resolves.toEqual({ version: 1, hashes: {} });
    await expect(
      readGlobalSyncState({ fileSystem, path: "/global/missing.json" }),
    ).resolves.toEqual({ version: 1, hashes: {} });
  });
});

describe("global machine id", () => {
  it("persists a generated id and reuses it", async () => {
    const fileSystem = new MemoryFileSystem({});
    const first = await resolveGlobalMemoryMachineId({
      cliStorageRoot: "/storage/cli",
      fileSystem,
    });
    const second = await resolveGlobalMemoryMachineId({
      cliStorageRoot: "/storage/cli",
      fileSystem,
    });

    expect(first.length).toBeGreaterThan(0);
    expect(second).toBe(first);
    expect(fileSystem.files["/storage/cli/machine-id"]).toContain(first);
  });
});
