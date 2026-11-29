import { describe, expect, it } from "vitest";
import type { ProviderSettingsView } from "@raspberrycode/services";
import {
  projectProviderSettingsViewToFormProviders,
  resolveProviderSettingsFormProviders,
  resolveProviderOrdering,
  resolvePersonalProviderIds,
} from "@/lib/providerSettingsFormProjection.js";

describe("providerSettingsFormProjection", () => {
  it("API Provider 的投影只使用 Settings View", () => {
    const settings: ProviderSettingsView = {
      revision: 7,
      addableProviders: [],
      providerOrder: ["api-provider"],
      providers: [
        {
          providerId: "api-provider",
          enabled: true,
          executable: true,
          personalConfig: {
            access: { type: "api-key", apiKey: "new-key" },
            personalModelIds: ["model-a"],
          },
          effectiveConfig: {
            label: "API Provider",
            group: "standard-personal",
            access: { type: "api-key", apiKey: "new-key" },
            api: {
              type: "openai-chat-completions",
              baseUrl: "https://new.example.com/v1",
            },
            personalModelIds: ["model-a"],
          },
          issues: [],
          models: [
            {
              kind: "candidate",
              modelId: "model-a",
              builtin: false,
              personalConfig: { properties: { contextWindow: 128_000 } },
              effectiveConfig: {
                properties: {
                  requiresMfjsToolSchema: false,
                  contextWindow: 128_000,
                  inputFormat: {
                    supportsText: true,
                    supportsImage: true,
                    supportsVideo: true,
                    supportsAudio: false,
                    supportsPdf: false,
                  },
                  outputFormat: { supportsText: true },
                  supportsToolCall: true,
                  supportsJsonSchemaOutput: true,
                  supportsNativeWebSearch: false,
                  supportsMidConversationSystem: false,
                },
                optionSpecs: {
                  reasoningLevel: {
                    values: ["low", "high"],
                    map: "{'reasoning_effort': reasoningLevel}",
                  },
                  maxOutputTokens: {
                    max: 32_000,
                    map: "{'max_completion_tokens': maxOutputTokens}",
                  },
                },
              },
              enabled: true,
              executable: true,
              selectable: true,
              issues: [],
            },
          ],
        },
      ],
    };
    const result = projectProviderSettingsViewToFormProviders(settings);

    expect(result.map((provider) => provider.providerId)).toEqual(["api-provider"]);
    expect(result[0]).toMatchObject({
      providerId: "api-provider",
      executable: true,
      config: {
        label: "API Provider",
        access: { type: "api-key", apiKey: "new-key" },
        api: {
          type: "openai-chat-completions",
          baseUrl: "https://new.example.com/v1",
        },
      },
    });
    expect(result[0]?.models[0]).toMatchObject({
      modelId: "model-a",
      config: {
        properties: { contextWindow: 128_000 },
        optionSpecs: {
          maxOutputTokens: { max: 32_000 },
        },
      },
    });
    expect(resolvePersonalProviderIds(settings)).toEqual(["api-provider"]);
    expect(
      resolveProviderOrdering({
        view: settings,
        providers: result,
      }),
    ).toEqual({
      displayOrder: {
        providerIds: ["api-provider"],
      },
      reorderableProviderIds: new Set(["api-provider"]),
    });
  });

  it("Settings View 已发布时不追加旧快照独有的 Provider", () => {
    const settings: ProviderSettingsView = {
      revision: 9,
      providers: [],
    };

    expect(projectProviderSettingsViewToFormProviders(settings)).toEqual([]);
  });

  it("Settings View 尚未发布时保持空列表", () => {
    expect(
      resolveProviderSettingsFormProviders({
        view: null,
      }),
    ).toEqual([]);
  });
});
