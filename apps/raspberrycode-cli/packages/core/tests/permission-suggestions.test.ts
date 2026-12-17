import { describe, expect, it } from "vitest";
import { PermissionService, type PermissionToolCapability } from "../src/permission/service.js";
import { applyPermissionUpdates } from "../src/tool/executor/permission-rules.js";
import { buildDefaultPermissionUpdates } from "../src/tool/executor/permission-suggestions.js";

const webFetchCapability: PermissionToolCapability = {
  destructive: false,
  needsApproval: true,
  permission: {
    denyPriority: "beforeAsk",
    needsApproval: true,
    permission: "webfetch",
    reason: "Fetch a URL",
    riskLevel: "medium",
    sideEffectScope: "network",
  },
  readOnly: true,
  riskLevel: "medium",
  sideEffectScope: "network",
};

function checkWebFetch(url: string, ruleset: ReturnType<typeof applyPermissionUpdates>) {
  return new PermissionService().checkPermission(
    {
      input: { url },
      mode: "build",
      riskLevel: "medium",
      toolName: "WebFetch",
    },
    webFetchCapability,
    ruleset,
  );
}

describe("buildDefaultPermissionUpdates", () => {
  // 回归：WebFetch 的项目规则按 domain:<hostname> 匹配，建议规则若保存完整 URL，
  // 用户选「始终允许本项目」后同一域名仍会反复询问。
  it("saves WebFetch project rules as normalized domain subjects", () => {
    const updates = buildDefaultPermissionUpdates("WebFetch", {
      url: "  https://WWW.Example.com/docs?token=redacted  ",
    });

    expect(updates).toEqual([
      {
        behavior: "allow",
        rules: [{ ruleContent: "domain:www.example.com", toolName: "WebFetch" }],
        type: "addRules",
      },
    ]);
  });

  it("lets the saved WebFetch rule allow the same domain without asking again", () => {
    const ruleset = applyPermissionUpdates(
      { version: 1 },
      buildDefaultPermissionUpdates("WebFetch", { url: "https://www.example.com/docs" }),
    );

    expect(checkWebFetch("https://www.example.com/other?q=1", ruleset)).toMatchObject({
      allowed: true,
      decision: "allow",
      ruleId: "rule.project.allow",
    });
  });

  it("still asks for a different WebFetch domain", () => {
    const ruleset = applyPermissionUpdates(
      { version: 1 },
      buildDefaultPermissionUpdates("WebFetch", { url: "https://www.example.com/docs" }),
    );

    expect(checkWebFetch("https://www.bing.com/search?q=example", ruleset)).toMatchObject({
      allowed: false,
      decision: "ask",
    });
  });

  // URL 无法解析时保留原文：规则不会命中任何域名，但也不能退化成不限域名的 tool-only 规则。
  it("keeps the raw URL when WebFetch input cannot be parsed as a URL", () => {
    expect(buildDefaultPermissionUpdates("WebFetch", { url: "not a url" })).toEqual([
      {
        behavior: "allow",
        rules: [{ ruleContent: "not a url", toolName: "WebFetch" }],
        type: "addRules",
      },
    ]);
  });

  it("keeps other tools' rule content unchanged", () => {
    expect(buildDefaultPermissionUpdates("Write", { file_path: "src/a.ts" })).toEqual([
      {
        behavior: "allow",
        rules: [{ ruleContent: "src/a.ts", toolName: "Write" }],
        type: "addRules",
      },
    ]);
  });
});
