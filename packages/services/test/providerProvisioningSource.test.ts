import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelConfigRules, parsePersonalProviderConfigMap } from "@raspberrycode/provider";
import {
  NodePersonalProviderConfigRepository,
  encodeProviderConfigFile,
} from "@raspberrycode/provider-node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProviderProvisioningSource } from "../src/model-provider/providerProvisioningSource.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
function personalRepository(root: string) {
  const repo = new NodePersonalProviderConfigRepository({
    filePath: join(root, "provider_config.json"),
    pollingIntervalMs: false,
  });
  cleanups.push(async () => {
    repo.dispose();
    await rm(root, { recursive: true, force: true });
  });
  return repo;
}

describe("Provider Provisioning Source", () => {
  it("exports sparse Personal Config, default and account settings without credentials", async () => {
    const root = await mkdtemp(join(tmpdir(), "raspberrycode-provider-provisioning-source-"));
    const repository = personalRepository(root);
    await repository.update(() => ({
      providers: parsePersonalProviderConfigMap({
        providerRules: [
          {
            providerId: "custom",
            config: {
              group: "standard-personal",
              access: { type: "api-key", apiKey: "provider-key" },
              api: { type: "openai-chat-completions", baseUrl: "https://example.com/v1" },
              personalModelIds: ["model-a"],
            },
          },
        ],
      }),
      models: ModelConfigRules.empty(),
      providerOrder: ["custom"],
      defaultModelSelection: { providerId: "custom", modelId: "model-a" },
    }));
    const source = createProviderProvisioningSource({
      personalRepository: repository,
      settingService: {
        get: vi.fn(async () => ({
          providerFamilyConnectionSelections: { zai: { kind: "individual-coding-plan" } },
        })),
      } as never,
      personalConfigFilePath: join(root, "provider_config.json"),
    });

    const snapshot = await source.read("sync-source");
    expect(snapshot.schemaVersion).toBe(2);
    expect(snapshot.personalConfig).toEqual(
      encodeProviderConfigFile(await repository.read()).config,
    );
    expect(snapshot.personalConfig.defaultModelSelection).toEqual({
      providerId: "custom",
      modelId: "model-a",
    });
    // 登录体系已移除：Source 不再导出任何凭据。
    expect(snapshot.credentials).toEqual([]);
    expect(snapshot).not.toHaveProperty("sourceRevision");
    repository.dispose();
  });
});
