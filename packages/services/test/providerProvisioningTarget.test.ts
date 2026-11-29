import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelConfigRules, ProviderConfigMap } from "@raspberrycode/provider";
import { NodePersonalProviderConfigRepository } from "@raspberrycode/provider-node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProviderProvisioningTarget } from "../src/model-provider/providerProvisioningTarget.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function createEnvelope(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    syncId: "sync-1",
    personalConfig: {
      providerConfigRules: {
        providerRules: [
          {
            providerId: "custom",
            config: {
              group: "standard-personal",
              access: { type: "api-key", apiKey: "new-key" },
              api: { type: "openai-chat-completions", baseUrl: "https://example.com/v1" },
              personalModelIds: ["model-a"],
            },
          },
        ],
      },
      modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
      providerOrder: ["custom"],
      defaultModelSelection: { providerId: "custom", modelId: "model-a" },
    },
    accountSettings: {
      providerFamilyConnectionSelections: { zai: { kind: "individual-coding-plan" } },
    },
    credentials: [],
    ...overrides,
  };
}

async function createTarget(
  overrides: {
    refresh?: () => Promise<unknown>;
  } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "provider-provisioning-target-"));
  const personalConfigFilePath = join(directory, "provider_config.json");
  const personal = new NodePersonalProviderConfigRepository({
    filePath: personalConfigFilePath,
    pollingIntervalMs: false,
  });
  cleanups.push(async () => {
    personal.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  await personal.update(() => ({
    providers: ProviderConfigMap.empty(),
    models: ModelConfigRules.empty(),
    providerOrder: [],
    defaultModelSelection: { providerId: "old", modelId: "old-model" },
  }));
  const replacePersonalConfig = vi.spyOn(personal, "update");
  let currentSettings = {
    providerFamilyDomain: "bigmodel" as const,
    providerFamilyDomainUpdatedAt: 0,
    providerFamilyConnectionSelections: {},
  };
  const settingUpdate = vi.fn(async (patch: unknown) => {
    currentSettings = { ...currentSettings, ...(patch as Partial<typeof currentSettings>) };
  });
  const target = createProviderProvisioningTarget({
    providerRuntime: {
      start: vi.fn(async () => undefined),
      registryService: {
        refresh: vi.fn(async () => {
          await overrides.refresh?.();
          return { sourceRevisions: { config: "target-revision" } };
        }),
        validateSelection: vi.fn(() => ({ ok: true })),
      },
    } as never,
    personalRepository: personal,
    settingService: { get: vi.fn(async () => currentSettings), update: settingUpdate } as never,
    personalConfigFilePath,
    stateFilePath: join(directory, "provisioning.json"),
  });
  return {
    target,
    personal,
    replacePersonalConfig,
    settingUpdate,
    personalConfigFilePath,
    directory,
    getSettings: () => currentSettings,
  };
}

describe("Provider Provisioning Target", () => {
  it.each(["write", "commit"])("%s 阶段失败保留安全错误码且回滚原数据", async (phase) => {
    const f = await createTarget();
    const before = await f.personal.read();
    if (phase === "write") f.settingUpdate.mockRejectedValueOnce(new Error("fixture write failed"));
    else await mkdir(join(f.directory, "provisioning.json"));
    expect(await f.target.apply(createEnvelope() as never)).toMatchObject({
      status: "failed",
      errorCode: phase === "write" ? "target-write-failed" : "target-commit-failed",
      rolledBack: true,
    });
    expect((await f.personal.read()).revision).toBe(before.revision);
  });

  it.each([0, 4, 99])("未知 schemaVersion=%s 在任何写入前失败", async (schemaVersion) => {
    const f = await createTarget();
    await expect(f.target.apply(createEnvelope({ schemaVersion }))).rejects.toThrow();
    expect(f.settingUpdate).not.toHaveBeenCalled();
  });

  it("v2 禁止传入历史账号 Key，v1 兼容不能扩散为新发送契约", async () => {
    const f = await createTarget();
    await expect(
      f.target.apply(
        createEnvelope({
          schemaVersion: 2,
          credentials: [
            { scope: "account-provider", key: "account-provider:zai:api-key", value: "legacy" },
          ],
        }),
      ),
    ).rejects.toThrow("Provisioning v2/v3 only accepts OAuth credentials");
    expect(f.settingUpdate).not.toHaveBeenCalled();
  });

  it("writes all target stores, refreshes the registry and is idempotent", async () => {
    const { target, personal, replacePersonalConfig, settingUpdate } = await createTarget();

    await expect(target.apply(createEnvelope())).resolves.toMatchObject({
      status: "applied",
      syncId: "sync-1",
      personalProviderCount: 1,
      credentialCount: 0,
      configRevision: "target-revision",
      rolledBack: false,
    });
    expect(settingUpdate).toHaveBeenCalledOnce();
    expect(replacePersonalConfig).toHaveBeenCalledOnce();
    expect((await personal.read()).defaultModelSelection).toEqual({
      providerId: "custom",
      modelId: "model-a",
    });

    await expect(target.apply(createEnvelope())).resolves.toMatchObject({
      status: "already-applied",
      syncId: "sync-1",
    });
    expect(replacePersonalConfig).toHaveBeenCalledOnce();
  });

  it("keeps an idempotency history so an older retry cannot reapply stale data", async () => {
    const { target, replacePersonalConfig } = await createTarget();

    await expect(target.apply(createEnvelope({ syncId: "sync-a" }))).resolves.toMatchObject({
      status: "applied",
    });
    await expect(target.apply(createEnvelope({ syncId: "sync-b" }))).resolves.toMatchObject({
      status: "applied",
    });
    await expect(target.apply(createEnvelope({ syncId: "sync-a" }))).resolves.toMatchObject({
      status: "already-applied",
      syncId: "sync-a",
    });
    expect(replacePersonalConfig).toHaveBeenCalledTimes(2);
  });

  it("applies an empty Personal snapshot so local deletion clears the remote mirror", async () => {
    const { target, replacePersonalConfig } = await createTarget();
    await expect(
      target.apply(
        createEnvelope({
          syncId: "sync-empty-overlay",
          personalConfig: {
            providerConfigRules: { providerRules: [] },
            modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
            providerOrder: [],
          },
        }),
      ),
    ).resolves.toMatchObject({ status: "applied", personalProviderCount: 0 });
    expect(replacePersonalConfig).toHaveBeenCalledOnce();
    expect(
      (await replacePersonalConfig.mock.results[0]!.value).defaultModelSelection,
    ).toBeUndefined();
  });

  it("rolls back settings and config when a later write fails", async () => {
    const { target, replacePersonalConfig, settingUpdate } = await createTarget({
      refresh: vi
        .fn()
        .mockRejectedValueOnce(new Error("registry refresh failed"))
        .mockResolvedValue(undefined),
    });

    await expect(target.apply(createEnvelope({ syncId: "sync-rollback" }))).resolves.toMatchObject({
      status: "failed",
      rolledBack: true,
    });
    expect(settingUpdate).toHaveBeenCalledTimes(2);
    expect(replacePersonalConfig).toHaveBeenCalledTimes(2);
  });
});
