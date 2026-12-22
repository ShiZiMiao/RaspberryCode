// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PROVIDER_LOGO_MAX_DATA_URL_LENGTH,
  PROVIDER_LOGO_MAX_SOURCE_BYTES,
  PROVIDER_LOGO_MAX_SVG_BYTES,
  ProviderLogoUploadFailure,
  isProviderLogoDataUrl,
  normalizeProviderLogoUrl,
  readProviderLogoFile,
  resolveProviderLogoUploadError,
} from "@/settings/model-provider-section/providerLogoImage.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("providerLogoImage", () => {
  it("校验上传文件类型与大小", () => {
    expect(resolveProviderLogoUploadError({ type: "text/plain", size: 10 })).toBe(
      "unsupported-type",
    );
    expect(
      resolveProviderLogoUploadError({
        type: "image/png",
        size: PROVIDER_LOGO_MAX_SOURCE_BYTES + 1,
      }),
    ).toBe("too-large");
    expect(
      resolveProviderLogoUploadError({
        type: "image/svg+xml",
        size: PROVIDER_LOGO_MAX_SVG_BYTES + 1,
      }),
    ).toBe("too-large");
    expect(resolveProviderLogoUploadError({ type: "image/png", size: 1024 })).toBeNull();
    expect(resolveProviderLogoUploadError({ type: "image/svg+xml", size: 1024 })).toBeNull();
  });

  it("规范化 http(s) 图片地址并拒绝其他协议", () => {
    expect(normalizeProviderLogoUrl("  https://example.com/icon.png  ")).toBe(
      "https://example.com/icon.png",
    );
    expect(normalizeProviderLogoUrl("http://example.com/icon.png")).toBe(
      "http://example.com/icon.png",
    );
    expect(normalizeProviderLogoUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeProviderLogoUrl("ftp://example.com/icon.png")).toBeNull();
    expect(normalizeProviderLogoUrl("")).toBeNull();
    expect(normalizeProviderLogoUrl(`https://example.com/${"a".repeat(2048)}`)).toBeNull();
  });

  it("校验图片 Data URL 的 MIME、base64 形态与长度", () => {
    expect(isProviderLogoDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isProviderLogoDataUrl("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
    expect(isProviderLogoDataUrl("data:image/webp;base64,UklGRg==")).toBe(true);
    expect(isProviderLogoDataUrl("data:image/gif;base64,R0lGODlh")).toBe(true);
    expect(isProviderLogoDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(true);
    expect(isProviderLogoDataUrl("data:text/plain;base64,aGVsbG8=")).toBe(false);
    expect(isProviderLogoDataUrl("data:image/png,not-base64")).toBe(false);
    expect(isProviderLogoDataUrl("data:image/png;base64,")).toBe(false);
    expect(
      isProviderLogoDataUrl(
        `data:image/png;base64,${"A".repeat(PROVIDER_LOGO_MAX_DATA_URL_LENGTH)}`,
      ),
    ).toBe(false);
  });

  it("SVG 直接读取为 Data URL", async () => {
    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], "icon.svg", {
      type: "image/svg+xml",
    });
    const result = await readProviderLogoFile(file);
    expect(result.type).toBe("data");
    if (result.type === "data") {
      expect(result.dataUrl.startsWith("data:image/svg+xml;base64,")).toBe(true);
    }
  });

  it("位图等比缩放并居中绘制到 128×128 画布", async () => {
    const drawImage = vi.fn();
    const toDataURL = vi.fn(() => "data:image/png;base64,iVBORw0KGgo=");
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      if (tagName === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            imageSmoothingEnabled: false,
            imageSmoothingQuality: "low",
            drawImage,
          }),
          toDataURL,
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tagName);
    });
    class MockURL extends URL {}
    MockURL.createObjectURL = vi.fn(() => "blob:provider-logo");
    MockURL.revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", MockURL);
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 200;
      naturalHeight = 100;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", MockImage);

    const file = new File(["fake"], "icon.png", { type: "image/png" });
    const result = await readProviderLogoFile(file);

    expect(result).toEqual({ type: "data", dataUrl: "data:image/png;base64,iVBORw0KGgo=" });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 32, 128, 64);
    expect(toDataURL).toHaveBeenCalledWith("image/png");
  });

  it("图片解码失败时抛出处理失败错误", async () => {
    class MockURL extends URL {}
    MockURL.createObjectURL = vi.fn(() => "blob:provider-logo");
    MockURL.revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", MockURL);
    class BrokenImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal("Image", BrokenImage);

    const file = new File(["fake"], "icon.png", { type: "image/png" });
    await expect(readProviderLogoFile(file)).rejects.toMatchObject({
      name: "ProviderLogoUploadFailure",
      code: "processing-failed",
    });
  });

  it("不支持的文件类型直接拒绝", async () => {
    const file = new File(["hello"], "icon.txt", { type: "text/plain" });
    await expect(readProviderLogoFile(file)).rejects.toBeInstanceOf(ProviderLogoUploadFailure);
  });
});
