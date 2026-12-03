import { describe, expect, it } from "vitest";

import type { PermissionDecisionResult } from "../src/permission/service.js";
import { applyMemoryFilePermission } from "../src/tool/executor/memory-file-permission.js";

const WORKSPACE_ROOT = "/workspace/project";
const PROJECT_MEMORY_ROOT = "/storage/cli/memories/projects/project-abc/memory";
const GLOBAL_MEMORY_ROOT = "/storage/cli/memories/global/memory";

function askDecision(overrides: Partial<PermissionDecisionResult> = {}): PermissionDecisionResult {
  return {
    decision: "ask",
    allowed: false,
    escalated: false,
    mode: "build",
    ruleId: "rule.default.ask",
    riskLevel: "medium",
    ...overrides,
  };
}

function apply(input: {
  filePath: string;
  toolName?: "Write" | "Edit";
  decision?: PermissionDecisionResult;
  globalMemoryRoot?: string;
}) {
  return applyMemoryFilePermission({
    decision: input.decision ?? askDecision(),
    executionInput: { file_path: input.filePath },
    globalMemoryRoot: input.globalMemoryRoot ?? GLOBAL_MEMORY_ROOT,
    memoryRoot: PROJECT_MEMORY_ROOT,
    toolName: input.toolName ?? "Write",
    workingDirectory: WORKSPACE_ROOT,
    workspaceRoot: WORKSPACE_ROOT,
  });
}

describe("memory file permission", () => {
  it("auto-allows Markdown writes inside the global memory root", () => {
    const result = apply({ filePath: `${GLOBAL_MEMORY_ROOT}/user-backend.md` });

    expect(result.allowed).toBe(true);
    expect(result.decision).toBe("allow");
    expect(result.ruleId).toBe("memory.file.markdown");
  });

  it("auto-allows Markdown edits inside the project memory root", () => {
    const result = apply({
      filePath: `${PROJECT_MEMORY_ROOT}/database-policy.md`,
      toolName: "Edit",
    });

    expect(result.allowed).toBe(true);
    expect(result.ruleId).toBe("memory.file.markdown");
  });

  it("does not auto-allow sensitive path segments", () => {
    const result = apply({ filePath: `${GLOBAL_MEMORY_ROOT}/.git/config.md` });

    expect(result.allowed).toBe(false);
    expect(result.decision).toBe("ask");
  });

  it("does not auto-allow non-Markdown files", () => {
    const result = apply({ filePath: `${GLOBAL_MEMORY_ROOT}/user-backend.json` });

    expect(result.allowed).toBe(false);
    expect(result.decision).toBe("ask");
  });

  it("does not auto-allow paths outside the memory roots", () => {
    const result = apply({ filePath: `${WORKSPACE_ROOT}/src/index.ts` });

    expect(result.allowed).toBe(false);
    expect(result.decision).toBe("ask");
  });

  it("preserves an explicit deny decision", () => {
    const result = apply({
      filePath: `${GLOBAL_MEMORY_ROOT}/user-backend.md`,
      decision: askDecision({ decision: "deny", ruleId: "rule.deny" }),
    });

    expect(result.allowed).toBe(false);
    expect(result.decision).toBe("deny");
  });

  it("preserves alwaysAsk decisions", () => {
    const result = apply({
      filePath: `${GLOBAL_MEMORY_ROOT}/user-backend.md`,
      decision: askDecision({ alwaysAsk: true }),
    });

    expect(result.allowed).toBe(false);
    expect(result.decision).toBe("ask");
  });
});
