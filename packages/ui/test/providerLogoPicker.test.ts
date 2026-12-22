// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TID_MODEL_PROVIDER_LOGO_ICON_OPTION,
  TID_MODEL_PROVIDER_LOGO_PICKER,
  TID_MODEL_PROVIDER_LOGO_RESET_BUTTON,
  TID_MODEL_PROVIDER_LOGO_TRIGGER,
  TID_MODEL_PROVIDER_LOGO_URL_APPLY_BUTTON,
  TID_MODEL_PROVIDER_LOGO_URL_INPUT,
  testId,
} from "@raspberrycode/shared/test-ids";
import { ProviderLogoPicker } from "@/settings/model-provider-section/ProviderLogoPicker.js";
import {
  PROVIDER_LOGO_MAX_SOURCE_BYTES,
  ProviderLogoUploadFailure,
  readProviderLogoFile,
} from "@/settings/model-provider-section/providerLogoImage.js";

vi.mock("@/settings/model-provider-section/providerLogoImage.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/settings/model-provider-section/providerLogoImage.js")>();
  return { ...actual, readProviderLogoFile: vi.fn() };
});

vi.mock("@/i18n/IntlProvider.js", () => ({
  useRaspberryCodeIntl: () => ({
    locale: "zh-CN",
    intl: {
      formatMessage: ({ id }: { id: string }, values?: Record<string, string>) => {
        const message =
          {
            "settings.modelProvider.logoPicker.trigger": "更换图标",
            "settings.modelProvider.logoPicker.title": "供应商图标",
            "settings.modelProvider.logoPicker.tab.icons": "内置图标",
            "settings.modelProvider.logoPicker.tab.upload": "上传",
            "settings.modelProvider.logoPicker.tab.url": "链接",
            "settings.modelProvider.logoPicker.genericIcons": "通用图标",
            "settings.modelProvider.logoPicker.brandIcons": "品牌图标",
            "settings.modelProvider.logoPicker.iconOption": "图标 {name}",
            "settings.modelProvider.logoPicker.brandOption": "品牌图标 {name}",
            "settings.modelProvider.logoPicker.uploadAction": "选择图片",
            "settings.modelProvider.logoPicker.processing": "处理中…",
            "settings.modelProvider.logoPicker.uploadHint": "上传说明",
            "settings.modelProvider.logoPicker.urlPlaceholder": "https://example.com/icon.png",
            "settings.modelProvider.logoPicker.urlApply": "应用",
            "settings.modelProvider.logoPicker.urlHint": "链接说明",
            "settings.modelProvider.logoPicker.urlInvalid": "请输入有效的 http(s) 图片地址",
            "settings.modelProvider.logoPicker.reset": "恢复默认图标",
            "settings.modelProvider.logoPicker.saveFailed": "保存图标失败，请重试",
            "settings.modelProvider.logoPicker.uploadError.unsupported-type":
              "仅支持 PNG、JPG、WebP、GIF 或 SVG 图片",
            "settings.modelProvider.logoPicker.uploadError.too-large": "图片过大",
            "settings.modelProvider.logoPicker.uploadError.processing-failed": "图片处理失败",
          }[id] ?? id;
        return message.replace("{name}", values?.name ?? "");
      },
    },
  }),
}));

beforeEach(() => {
  vi.mocked(readProviderLogoFile).mockReset();
});

afterEach(cleanup);

function selectTab(name: string) {
  const tab = screen.getByRole("tab", { name });
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.focus(tab);
}

describe("ProviderLogoPicker", () => {
  it("选择内置通用图标后提交 icon Logo", async () => {
    const onChange = vi.fn(async () => undefined);
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    fireEvent.click(screen.getByTestId(testId(TID_MODEL_PROVIDER_LOGO_ICON_OPTION, "bot")));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ type: "icon", key: "bot" }));
  });

  it("选择内置品牌图标后提交 builtin Logo", async () => {
    const onChange = vi.fn(async () => undefined);
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    fireEvent.click(screen.getByTestId(testId(TID_MODEL_PROVIDER_LOGO_ICON_OPTION, "deepseek")));

    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({ type: "builtin", key: "deepseek" }),
    );
  });

  it("应用图片 URL 并拒绝非法地址", async () => {
    const onChange = vi.fn(async () => undefined);
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    selectTab("链接");

    const input = screen.getByTestId(TID_MODEL_PROVIDER_LOGO_URL_INPUT);
    fireEvent.change(input, { target: { value: "javascript:alert(1)" } });
    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_URL_APPLY_BUTTON));
    expect((await screen.findByRole("alert")).textContent).toBe("请输入有效的 http(s) 图片地址");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "https://example.com/icon.png" } });
    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_URL_APPLY_BUTTON));
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        type: "url",
        url: "https://example.com/icon.png",
      }),
    );
  });

  it("已有图标时可以恢复默认图标", async () => {
    const onChange = vi.fn(async () => undefined);
    render(
      createElement(ProviderLogoPicker, {
        logo: { type: "icon", key: "bot" },
        onChange,
      }),
    );

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_RESET_BUTTON));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });

  it("上传不支持的文件类型时显示错误", async () => {
    const onChange = vi.fn(async () => undefined);
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    selectTab("上传");

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["hello"], "icon.txt", { type: "text/plain" })] },
    });

    expect((await screen.findByRole("alert")).textContent).toBe(
      "仅支持 PNG、JPG、WebP、GIF 或 SVG 图片",
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("上传合法图片后提交 Data URL Logo", async () => {
    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    vi.mocked(readProviderLogoFile).mockResolvedValue({ type: "data", dataUrl });
    const onChange = vi.fn(async () => undefined);
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    selectTab("上传");

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["fake"], "icon.png", { type: "image/png" })] },
    });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ type: "data", dataUrl }));
  });

  it("上传超大图片时显示错误", async () => {
    const onChange = vi.fn(async () => undefined);
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    selectTab("上传");

    const file = new File(["fake"], "big.png", { type: "image/png" });
    Object.defineProperty(file, "size", { value: PROVIDER_LOGO_MAX_SOURCE_BYTES + 1 });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    expect((await screen.findByRole("alert")).textContent).toBe("图片过大");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("图片处理失败时显示错误", async () => {
    vi.mocked(readProviderLogoFile).mockRejectedValue(
      new ProviderLogoUploadFailure("processing-failed"),
    );
    const onChange = vi.fn(async () => undefined);
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    selectTab("上传");

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["fake"], "icon.png", { type: "image/png" })] },
    });

    expect((await screen.findByRole("alert")).textContent).toBe("图片处理失败");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("保存失败时保留浮层并显示错误", async () => {
    const onChange = vi.fn(async () => {
      throw new Error("save failed");
    });
    render(createElement(ProviderLogoPicker, { onChange }));

    fireEvent.click(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_TRIGGER));
    await screen.findByTestId(TID_MODEL_PROVIDER_LOGO_PICKER);
    fireEvent.click(screen.getByTestId(testId(TID_MODEL_PROVIDER_LOGO_ICON_OPTION, "bot")));

    expect((await screen.findByRole("alert")).textContent).toBe("保存图标失败，请重试");
    expect(screen.getByTestId(TID_MODEL_PROVIDER_LOGO_PICKER)).toBeTruthy();
  });
});
