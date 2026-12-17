import { PermissionCapabilityGroup, type PermissionUpdate } from "@raspberrycode/contracts";
import { OFFICIAL_CUA_PERMISSION_RULE_TOOL_NAME } from "@raspberrycode/shared";
import { domainRuleSubject } from "../../permission/rule-matching.js";

const PROJECT_RULE_INPUT_KEYS = ["command", "url", "file_path", "path", "pattern"] as const;

export function buildDefaultPermissionUpdates(
  toolName: string,
  input: unknown,
  capabilityGroup?: PermissionCapabilityGroup,
): PermissionUpdate[] {
  if (capabilityGroup) {
    if (capabilityGroup !== PermissionCapabilityGroup.OfficialCua) {
      throw new Error(`Unsupported permission capability group: ${capabilityGroup}`);
    }
    return [
      {
        behavior: "allow",
        rules: [{ toolName: OFFICIAL_CUA_PERMISSION_RULE_TOOL_NAME }],
        type: "addRules",
      },
    ];
  }

  const ruleContent = ruleContentFromInput(toolName, input);
  return [
    {
      behavior: "allow",
      rules: [
        {
          toolName,
          ...(ruleContent ? { ruleContent } : {}),
        },
      ],
      type: "addRules",
    },
  ];
}

function ruleContentFromInput(toolName: string, input: unknown): string | undefined {
  if (typeof input === "string" && input.trim().length > 0) return input;
  if (typeof input !== "object" || input === null) return undefined;
  const record = input as Record<string, unknown>;
  // 修复原因：WebFetch 的项目规则按 domain:<hostname> 匹配（PermissionService.ruleSubjects →
  // webFetchRuleSubjects），这里若保存完整 URL，用户选「始终允许本项目」后规则永远命中不了，
  // 同一域名仍会反复询问。建议规则必须与匹配侧同形态（docs/design/v2/tool/05-webfetch.md「权限模型」）。
  // URL 无法解析时保留原文，避免退化成不限域名的 tool-only 规则。
  if (toolName === "WebFetch" && typeof record.url === "string") {
    return domainRuleSubject(record.url) ?? record.url;
  }
  for (const key of PROJECT_RULE_INPUT_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}
