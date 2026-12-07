import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSessionAuthorizations,
  clearTaskAuthorization,
  getTaskAuthorization,
  grantTaskAuthorization,
} from "../src/runtime/task-authorization.ts";

describe("按任务授权", () => {
  beforeEach(() => clearSessionAuthorizations("s-1"));

  it("授权只对当前 session + turn 生效", () => {
    grantTaskAuthorization("s-1", "t-1", { windowActivation: true });
    expect(getTaskAuthorization("s-1", "t-1")).toEqual({ windowActivation: true });
    expect(getTaskAuthorization("s-1", "t-2")).toBeUndefined();
    expect(getTaskAuthorization("s-2", "t-1")).toBeUndefined();
  });

  it("clearTaskAuthorization 立即失效", () => {
    grantTaskAuthorization("s-1", "t-1", { physicalInjection: true });
    clearTaskAuthorization("s-1", "t-1");
    expect(getTaskAuthorization("s-1", "t-1")).toBeUndefined();
  });

  it("关闭会话清除全部授权", () => {
    grantTaskAuthorization("s-1", "t-1", { windowRestore: true });
    grantTaskAuthorization("s-1", "t-2", { windowActivation: true });
    clearSessionAuthorizations("s-1");
    expect(getTaskAuthorization("s-1", "t-1")).toBeUndefined();
    expect(getTaskAuthorization("s-1", "t-2")).toBeUndefined();
  });
});
