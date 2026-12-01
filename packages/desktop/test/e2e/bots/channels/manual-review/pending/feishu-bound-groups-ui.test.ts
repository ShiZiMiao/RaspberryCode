// 退役说明：本用例通过标题栏「移动端远程控制」按钮打开 BotsDialog 验证绑定群组。
// 上游 v4.0.0 合并后该按钮已移除，远程控制入口收进工作区「更多」菜单（仅非草稿可见），
// 且 BotsDialog 在本仓库已无产品入口（仅测试引用），`web-remote-control-open-bots` 也不存在。
// 绑定群组的服务层语义仍由 bots/ 下的 service harness 用例覆盖，故移入 manual-review/pending。
import { skipOccupationOnboardingIfPresent } from "#e2e/helpers/occupation-onboarding";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BotsStateFile } from "@raspberrycode/shared";
import {
  clickTestIdByDom,
  getE2EAppDataPaths,
  seedSettings,
  waitForDefaultWorkspaceReady,
} from "#e2e/helpers/desktop-app";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";
import { createFeishuConfig } from "#e2e/bots/helpers/bots-service-harness";

/** BOT-E2E-GR-UI-01：真实 Desktop → RPC → Bot repo；无平台凭据，不向真实群发消息。 */
describe("bound groups Desktop controls", () => {
  it("counts topics, persists a group switch and isolates other groups and bots", async () => {
    await skipOccupationOnboardingIfPresent();
    await prepareV4ConversationE2E({ skipProvider: true });
    const { appDataDir } = getE2EAppDataPaths();
    const config = createFeishuConfig("feishu", "groups-ui");
    // 保留绑定形状但不写任何密钥，避免页面自动启动飞书扫码注册。
    config.bots[0]!.credentialRef = "bot:groups-ui:isolated-missing";
    config.bots[0]!.name = "E2E Bound Groups";
    const state: BotsStateFile = { version: 3, bots: {} };
    const add = (botId: string, chatId: string, threadId?: string) => {
      state.bots[JSON.stringify([botId, chatId, ...(threadId ? [threadId] : [])])] = {
        botId,
        workspacePath: appDataDir,
        mode: "draft",
        activeTaskId: null,
        updatedAt: Date.now(),
        group: {
          chatId,
          threadId,
          name: `E2E ${chatId}`,
          ownerId: "ou_e2e_user",
          enabled: true,
          authorizationId: `auth-${chatId}`,
          taskIds: [],
          currentOptions: {},
        },
      };
    };
    add("groups-ui", "group-a");
    add("groups-ui", "group-a", "topic-1");
    add("groups-ui", "group-a", "topic-2");
    add("groups-ui", "group-b");
    add("other-bot", "group-c");
    await mkdir(appDataDir, { recursive: true });
    const stateFile = join(appDataDir, "bot-state.v3.json");
    await writeFile(join(appDataDir, "bot-config.v3.json"), JSON.stringify(config));
    await writeFile(stateFile, JSON.stringify(state));
    await seedSettings({ locale: "zh-CN", localePreference: "zh-CN" });
    await browser.refresh();
    await waitForDefaultWorkspaceReady(60000);
    // 上游合并后远程控制入口收进工作区「更多」菜单，不再是标题栏独立按钮。
    // Radix DropdownMenuTrigger 在 pointerdown 打开菜单，DOM click 不会触发；
    // 刷新后头部会重建，WebDriver clickable 又会命中 stale 节点，这里直接派发 pointerdown。
    let menuDiag = "not-started";
    try {
      await browser.waitUntil(
        async () => {
          const result = (await browser.execute(() => {
            const element = document.querySelector<HTMLElement>(
              '[data-testid="workspace-more-button"]',
            );
            if (!element) {
              return { found: false, body: document.body.innerText.slice(0, 400) };
            }
            if (element.getAttribute("aria-expanded") === "true") {
              return { found: true, open: true };
            }
            element.dispatchEvent(
              new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }),
            );
            return {
              found: true,
              open: false,
              expanded: element.getAttribute("aria-expanded"),
              disabled: (element as HTMLButtonElement).disabled,
            };
          })) as { found: boolean; open?: boolean };
          menuDiag = JSON.stringify(result);
          return result.open === true;
        },
        { timeout: 20000 },
      );
    } catch (error) {
      throw new Error(`工作区更多菜单没有打开: ${menuDiag}`, { cause: error });
    }
    await clickTestIdByDom("remote-control-menu-item", {
      timeout: 20000,
      timeoutMsg: "远程控制菜单项没有出现",
    });
    await $('[data-testid="web-remote-control-open-bots"]').click();
    const row = await $('[data-testid="bot-bound-groups"] [data-group-id="group-a"]');
    await row.waitForDisplayed({ timeout: 20000 });
    expect(await row.getText()).toMatch(/2/);
    expect(await $$('[data-testid="bot-bound-groups"] [data-group-id]')).toHaveLength(2);
    const toggle = await row.$('[role="switch"]');
    expect(await toggle.getAttribute("aria-checked")).toBe("true");
    await toggle.click();
    await browser.waitUntil(async () => (await toggle.getAttribute("aria-checked")) === "false", {
      timeout: 15000,
    });
    const persisted = JSON.parse(await readFile(stateFile, "utf8")) as BotsStateFile;
    expect(persisted.bots[JSON.stringify(["groups-ui", "group-a"])]!.group!.enabled).toBe(false);
    expect(persisted.bots[JSON.stringify(["groups-ui", "group-b"])]).toEqual(
      state.bots[JSON.stringify(["groups-ui", "group-b"])],
    );
    expect(persisted.bots[JSON.stringify(["other-bot", "group-c"])]).toEqual(
      state.bots[JSON.stringify(["other-bot", "group-c"])],
    );
    // 保留话题记录；关闭授权不能把历史数量清空。
    expect(await row.getText()).toMatch(/2/);
    await row.scrollIntoView({ block: "center" });
    const artifactDir = process.env.RASPBERRYCODE_E2E_ARTIFACT_DIR;
    if (artifactDir) await browser.saveScreenshot(join(artifactDir, "BOT-E2E-GR-UI-01.png"));
  });
});
