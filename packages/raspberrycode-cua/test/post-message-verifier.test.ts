import { describe, expect, it } from "vitest";
import { verifyPostMessageEffect } from "../src/helper/post-message-verifier.ts";

describe("PostMessage 效果验证", () => {
  it("值变化判定 confirmed", () => {
    expect(
      verifyPostMessageEffect(
        { value: "a", screenshotUsable: false },
        { value: "b", screenshotUsable: false },
      ),
    ).toBe("confirmed");
  });

  it("勾选变化判定 confirmed", () => {
    expect(
      verifyPostMessageEffect(
        { toggleState: 0, screenshotUsable: false },
        { toggleState: 1, screenshotUsable: false },
      ),
    ).toBe("confirmed");
  });

  it("选中变化判定 confirmed", () => {
    expect(
      verifyPostMessageEffect(
        { selected: false, screenshotUsable: false },
        { selected: true, screenshotUsable: false },
      ),
    ).toBe("confirmed");
  });

  it("截图哈希变化判定 confirmed", () => {
    expect(
      verifyPostMessageEffect(
        { screenshotHash: "a", screenshotUsable: true },
        { screenshotHash: "b", screenshotUsable: true },
      ),
    ).toBe("confirmed");
  });

  it("有信号但无变化判定 suspected_noop", () => {
    expect(
      verifyPostMessageEffect(
        { value: "a", screenshotUsable: false },
        { value: "a", screenshotUsable: false },
      ),
    ).toBe("suspected_noop");
    expect(
      verifyPostMessageEffect(
        { screenshotHash: "a", screenshotUsable: true },
        { screenshotHash: "a", screenshotUsable: true },
      ),
    ).toBe("suspected_noop");
  });

  it("无可用信号判定 unverifiable", () => {
    expect(
      verifyPostMessageEffect(
        { screenshotUsable: false },
        { screenshotUsable: false },
      ),
    ).toBe("unverifiable");
  });
});
