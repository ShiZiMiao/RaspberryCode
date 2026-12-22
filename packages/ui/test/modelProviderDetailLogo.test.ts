import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSettingsFormProvider } from "@/lib/providerSettingsFormTypes.js";
import { ModelProviderSectionDetail } from "@/settings/model-provider-section/Detail.js";

const capturedProps: Array<Record<string, unknown>> = [];

vi.mock("@/settings/model-provider-section/InlineEditableProviderCard.js", () => ({
  InlineEditableProviderCard: (props: Record<string, unknown>) => {
    capturedProps.push(props);
    return createElement("div", { "data-logo-editable": String(props.logoEditable) });
  },
}));

vi.mock("@/hooks/useProviderSettingsView.js", () => ({
  useProviderSettingsView: () => ({ state: { status: "ready", view: null } }),
}));

vi.mock("@/i18n/IntlProvider.js", () => ({
  useRaspberryCodeIntl: () => ({
    intl: { formatMessage: ({ id }: { id: string }) => id },
  }),
}));

function createCustomProvider(
  overrides: Partial<ProviderSettingsFormProvider> = {},
): ProviderSettingsFormProvider {
  return {
    providerId: "custom-1",
    providerName: "Custom",
    enabled: true,
    executable: true,
    hasPersonalConfig: true,
    personalConfig: {},
    config: { group: "standard-personal" },
    models: [],
    ...overrides,
  };
}

function renderDetail(provider: ProviderSettingsFormProvider) {
  return renderToStaticMarkup(
    createElement(ModelProviderSectionDetail, {
      selectedNavItem: {
        key: `custom:${provider.providerId}`,
        type: "custom",
        label: provider.providerName ?? provider.providerId,
        provider,
        statusActive: true,
      },
      presetLoading: false,
      onSave: vi.fn(),
      onDelete: vi.fn(),
      onTestModel: vi.fn(),
      onOpenApiKeyUrl: vi.fn(),
    }),
  );
}

beforeEach(() => {
  capturedProps.length = 0;
});

describe("ModelProviderSectionDetail logo editability", () => {
  it("纯自定义供应商允许编辑图标", () => {
    renderDetail(createCustomProvider());
    expect(capturedProps[0]?.logoEditable).toBe(true);
  });

  it("模板创建的个人供应商继续继承模板 Logo", () => {
    renderDetail(createCustomProvider({ templateId: "deepseek" }));
    expect(capturedProps[0]?.logoEditable).toBe(false);
  });
});
