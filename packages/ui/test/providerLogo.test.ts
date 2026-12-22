// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ProviderLogo,
  resolveProviderIcon,
  resolveProviderLogoSource,
} from "@/settings/model-provider-section/ProviderLogo.js";
import { ProviderCardHeader } from "@/settings/model-provider-section/ProviderCardSections.js";
import { TID_MODEL_PROVIDER_LOGO_TRIGGER } from "@raspberrycode/shared/test-ids";

vi.mock("@/i18n/IntlProvider.js", () => ({
  useRaspberryCodeIntl: () => ({
    locale: "zh-CN",
    intl: {
      formatMessage: ({ id }: { id: string }) => id,
    },
  }),
}));

afterEach(cleanup);

describe("ProviderLogo", () => {
  it("渲染通用图标并回退未知 key", () => {
    const bot = renderToStaticMarkup(
      createElement(ProviderLogo, { logo: { type: "icon", key: "bot" }, className: "size-4" }),
    );
    expect(bot).toContain("lucide-bot");

    const unknown = renderToStaticMarkup(
      createElement(ProviderLogo, { logo: { type: "icon", key: "unknown" }, className: "size-4" }),
    );
    expect(unknown).toContain("lucide-package");
  });

  it("渲染 URL 与 Data URL 图片", () => {
    const url = renderToStaticMarkup(
      createElement(ProviderLogo, {
        logo: { type: "url", url: "https://example.com/icon.png" },
      }),
    );
    expect(url).toContain("<img");
    expect(url).toContain('src="https://example.com/icon.png"');

    const data = renderToStaticMarkup(
      createElement(ProviderLogo, {
        logo: { type: "data", dataUrl: "data:image/png;base64,iVBORw0KGgo=" },
      }),
    );
    expect(data).toContain('src="data:image/png;base64,iVBORw0KGgo="');
  });

  it("缺失 Logo 回退通用图标", () => {
    const html = renderToStaticMarkup(createElement(ProviderLogo, { logo: null }));
    expect(html).toContain("lucide-package");
  });

  it("图片加载失败时回退通用图标", () => {
    const { container } = render(
      createElement(ProviderLogo, {
        logo: { type: "url", url: "https://example.com/broken.png" },
      }),
    );
    const image = container.querySelector("img");
    expect(image).toBeTruthy();
    fireEvent.error(image!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).toContain("lucide-package");
  });

  it("解析内置 Logo 资源与通用图标", () => {
    expect(resolveProviderIcon("bot")).toBeTruthy();
    expect(resolveProviderIcon("unknown")).toBeNull();
    expect(
      resolveProviderLogoSource({ type: "url", url: "https://example.com/a.png" }, "light"),
    ).toBe("https://example.com/a.png");
    expect(
      resolveProviderLogoSource({ type: "data", dataUrl: "data:image/png;base64,AAAA" }, "dark"),
    ).toBe("data:image/png;base64,AAAA");
    expect(resolveProviderLogoSource({ type: "builtin", key: "deepseek" }, "light")).toBeTruthy();
    expect(resolveProviderLogoSource({ type: "builtin", key: "unknown" }, "light")).toBeNull();
  });
});

describe("ProviderCardHeader logo editability", () => {
  const baseProps = {
    providerName: "Demo",
    editingName: false,
    nameValue: "Demo",
    onNameChange: vi.fn(),
    onNameBlur: vi.fn(),
    onNameKeyDown: vi.fn(),
    onStartEditName: vi.fn(),
  };

  it("可编辑时渲染图标选择触发器", () => {
    const html = renderToStaticMarkup(
      createElement(ProviderCardHeader, {
        ...baseProps,
        logoEditable: true,
        onLogoChange: vi.fn(),
      }),
    );
    expect(html).toContain(`data-testid="${TID_MODEL_PROVIDER_LOGO_TRIGGER}"`);
  });

  it("不可编辑时只渲染静态 Logo", () => {
    const html = renderToStaticMarkup(createElement(ProviderCardHeader, baseProps));
    expect(html).not.toContain(`data-testid="${TID_MODEL_PROVIDER_LOGO_TRIGGER}"`);
  });
});
