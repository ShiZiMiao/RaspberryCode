import { describe, expect, it } from "vitest";
import {
  buildSessionQuotaBannerDismissKey,
  buildSessionQuotaBannerState,
  normalizeProviderLimitedBannerMessage,
} from "@/v4/sessionQuotaBannerState.js";
import { resolveMcpUnavailableNoticeInPartition } from "@/v4/mcpUnavailableBannerNotice.js";
import type { ConversationRow } from "@raspberrycode/shared/raspberrycode-protocol-v4";

describe("V4 session quota banner state", () => {
  it("官方 MCP 不可用时按 code 分流，且不阻断输入", () => {
    const quotaState = buildSessionQuotaBannerState({
      modelId: "glm-5.2",
      mcpUnavailableNotice: {
        code: "quota_exceeded",
        rowId: 12,
        serverName: "raspberrycode-official",
        toolName: "search_image",
      },
    });
    expect(quotaState.kind).toBe("mcp-quota-exhausted");
    expect(quotaState.mcpServerName).toBe("raspberrycode-official");
    expect(quotaState.dismissible).toBe(true);
    expect(quotaState.blocksSubmit).toBe(false);

    const planState = buildSessionQuotaBannerState({
      modelId: "glm-5.2",
      mcpUnavailableNotice: {
        code: "coding_plan_required",
        rowId: 12,
        serverName: "raspberrycode-official",
        toolName: "search_image",
      },
    });
    expect(planState.kind).toBe("mcp-plan-required");
  });

  it("MCP 提示的 dismiss key 跟随 server 与具体调用", () => {
    const build = (rowId: number, serverName: string) =>
      buildSessionQuotaBannerDismissKey(
        buildSessionQuotaBannerState({
          modelId: "glm-5.2",
          mcpUnavailableNotice: {
            code: "quota_exceeded",
            rowId,
            serverName,
            toolName: "search_image",
          },
        }),
      );
    // 关闭一次后同一次调用不再弹；新的失败调用或另一个 server 会重新弹。
    expect(build(12, "raspberrycode-official")).toBe(build(12, "raspberrycode-official"));
    expect(build(12, "raspberrycode-official")).not.toBe(build(13, "raspberrycode-official"));
    expect(build(12, "raspberrycode-official")).not.toBe(build(12, "raspberrycode-video-edit"));
  });

  it("从 rows 里取最新一条带标识的官方 MCP 调用", () => {
    const toolRow = (rowId: number, unavailable?: { code: "quota_exceeded" }): ConversationRow =>
      ({
        rowId,
        turnId: "t1",
        kind: "toolCall",
        toolCallId: `call-${rowId}`,
        toolName: "mcp__raspberrycode-official__search_image",
        status: "success",
        inputText: "{}",
        display: {
          kind: "mcp_tool",
          serverName: "raspberrycode-official",
          toolName: "search_image",
          ...(unavailable ? { unavailable } : {}),
        },
      }) as unknown as ConversationRow;

    expect(resolveMcpUnavailableNoticeInPartition(null)).toBeNull();
    expect(resolveMcpUnavailableNoticeInPartition({ history: [], tail: [toolRow(1)] })).toBeNull();
    expect(
      resolveMcpUnavailableNoticeInPartition({
        history: [],
        tail: [
          toolRow(1, { code: "quota_exceeded" }),
          toolRow(2),
          toolRow(3, { code: "quota_exceeded" }),
        ],
      }),
    ).toEqual({
      code: "quota_exceeded",
      rowId: 3,
      serverName: "raspberrycode-official",
      toolName: "search_image",
    });
  });

  it("同一 MCP 工具的新成功调用覆盖旧失败，其他工具失败不受影响", () => {
    const toolRow = (
      rowId: number,
      serverName: string,
      toolName: string,
      unavailable?: { code: "quota_exceeded" },
    ): ConversationRow =>
      ({
        rowId,
        turnId: "t1",
        kind: "toolCall",
        toolCallId: `call-${rowId}`,
        toolName: `mcp__${serverName}__${toolName}`,
        status: "success",
        inputText: "{}",
        display: {
          kind: "mcp_tool",
          serverName,
          toolName,
          ...(unavailable ? { unavailable } : {}),
        },
      }) as unknown as ConversationRow;

    expect(
      resolveMcpUnavailableNoticeInPartition({
        history: [],
        tail: [
          toolRow(1, "official", "search_image", { code: "quota_exceeded" }),
          toolRow(2, "official", "search_image"),
        ],
      }),
    ).toBeNull();
    expect(
      resolveMcpUnavailableNoticeInPartition({
        history: [],
        tail: [
          toolRow(1, "official", "search_image", { code: "quota_exceeded" }),
          toolRow(2, "official", "speech_synthesize"),
        ],
      }),
    ).toMatchObject({ rowId: 1, toolName: "search_image" });
  });

  it("清洗 GLM bracket 文案", () => {
    expect(
      normalizeProviderLimitedBannerMessage("[1113][余额不足或无可用资源包,请充值。][request-id]"),
    ).toBe("余额不足或无可用资源包,请充值。");
  });
});
