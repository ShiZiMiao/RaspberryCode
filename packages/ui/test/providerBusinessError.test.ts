import { describe, expect, it } from "vitest";
import { normalizeRaspberryCodeUiError } from "@/lib/raspberrycodeUiError.js";
import {
  getProviderBusinessErrorMessageId,
  isProviderBusinessErrorCode,
  resolveProviderQuotaBannerBusinessCode,
  shouldRefreshQuotaOnProviderBusinessRetry,
} from "@/lib/providerBusinessError.js";

describe("providerBusinessError", () => {
  it("refreshes quota snapshot before retrying upstream failures", () => {
    expect(shouldRefreshQuotaOnProviderBusinessRetry("2007")).toBe(true);
    expect(shouldRefreshQuotaOnProviderBusinessRetry("1005")).toBe(true);
    expect(shouldRefreshQuotaOnProviderBusinessRetry("3007")).toBe(false);
  });

  it("只把 GLM 额度套餐类错误码归一到聊天升级横幅", () => {
    expect(resolveProviderQuotaBannerBusinessCode("1308")).toBe("1308");
    expect(resolveProviderQuotaBannerBusinessCode("1309")).toBe("1309");
    expect(resolveProviderQuotaBannerBusinessCode("1321")).toBe("1321");
    expect(resolveProviderQuotaBannerBusinessCode(" 1315 ")).toBe("1315");
    expect(resolveProviderQuotaBannerBusinessCode("1302")).toBeUndefined();
    expect(resolveProviderQuotaBannerBusinessCode("1305")).toBeUndefined();
    expect(resolveProviderQuotaBannerBusinessCode("1000")).toBeUndefined();
  });

  it("recognizes provider business codes for localized banners", () => {
    expect(isProviderBusinessErrorCode("3007")).toBe(true);
    expect(getProviderBusinessErrorMessageId("1005")).toBe(
      "raspberrycode.error.providerBusiness.1005",
    );
    expect(isProviderBusinessErrorCode("3010")).toBe(true);
    expect(getProviderBusinessErrorMessageId("3010")).toBe(
      "raspberrycode.error.providerBusiness.3010",
    );
    expect(isProviderBusinessErrorCode("invalid_model_request")).toBe(false);
  });

  it("从 detail provider_code 读取 GLM 业务码供横幅分类使用", () => {
    const normalized = normalizeRaspberryCodeUiError({
      code: "PROVIDER_BUSINESS_ERROR",
      message: "Provider request failed",
      detail: "provider_code=1308 upstream quota limit",
    });

    expect(normalized.code).toBe("1308");
    expect(resolveProviderQuotaBannerBusinessCode(normalized.code)).toBe("1308");
  });
});
