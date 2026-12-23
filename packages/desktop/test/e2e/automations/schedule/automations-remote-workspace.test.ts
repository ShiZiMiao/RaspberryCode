import { DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  TID_AUTOMATION_CARD,
  TID_AUTOMATION_CREATE_MANUALLY,
  TID_AUTOMATION_CREATE_MENU,
  TID_AUTOMATION_FORM_PROMPT,
  TID_AUTOMATION_FORM_SUBMIT,
  TID_AUTOMATION_FORM_TITLE,
  TID_AUTOMATION_FREQUENCY_OPTION,
  TID_AUTOMATION_RUN_NOW,
  TID_AUTOMATION_SCHEDULE_ADD,
  TID_AUTOMATIONS_OPEN,
  TID_CHAT_MODEL_SELECT_GROUP,
  TID_CHAT_MODEL_SELECT_ITEM,
  TID_CHAT_MODEL_SELECT_TRIGGER,
  TID_CONFIRM_DIALOG_CONFIRM,
  TID_REMOTE_KIND_WSL,
  TID_WSL_DISTRO_SELECT,
  TID_WSL_USER_INPUT,
  testId,
} from "@raspberrycode/shared/test-ids";
import {
  clearAppData,
  clickTestIdByDom,
  clickTestIdByWebDriver,
  setInputValueByTestIdDom,
  waitForWorkspaceApp,
} from "#e2e/helpers/desktop-app";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";
import {
  createSSHLifecycleProvider,
  prepareSSHLifecycle,
  SSH_LIFECYCLE_MODEL_ID,
  type SSHLifecycleProvider,
} from "#e2e/helpers/ssh-remote-lifecycle";
import {
  clickLastEnabledSSHDialogButton,
  ensureSSHProjectDirectoryStep,
  fillSSHPasswordSettings,
  openSSHRemoteDialog,
  readSSHRuntimeConfig,
  runSSHCommand,
  selectSSHRemoteDirectory,
  SSH_WORKSPACE_READY_TIMEOUT_MS,
  waitForRemoteTab,
  waitForSSHDirectoryStep,
  type SSHConnectionConfig,
  type SSHRuntimeConfig,
} from "#e2e/helpers/ssh-remote-p0";

const CASE_MARKER = "E2E_AUTOMATION_REMOTE_WORKSPACE";

interface RemoteAutomationRow {
  automation_id: string;
  title: string;
  workspace_identity: string | null;
}

interface RemoteTaskRow {
  task_id: string;
  cron_automation_id: string | null;
}

async function queryRemoteJson<T>(
  config: SSHConnectionConfig,
  dbPath: string,
  sql: string,
  params: unknown[],
): Promise<T[]> {
  const script = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(${JSON.stringify(dbPath)}, { readOnly: true }); const rows = db.prepare(${JSON.stringify(sql)}).all(...${JSON.stringify(params)}); console.log(JSON.stringify(rows)); db.close();`;
  const encoded = Buffer.from(script, "utf8").toString("base64");
  const result = await runSSHCommand(
    config,
    `node -e "eval(Buffer.from('${encoded}','base64').toString())"`,
  );
  if (result.code !== 0) {
    throw new Error(`远端 tasks-index 查询失败: ${result.stderr || result.stdout}`);
  }
  return JSON.parse(result.stdout.trim()) as T[];
}

function queryLocalAutomations(title: string): RemoteAutomationRow[] {
  const database = new DatabaseSync(join(homedir(), ".raspberrycode", "v2", "tasks-index.sqlite"), {
    readOnly: true,
  });
  try {
    return database
      .prepare("SELECT automation_id, title, workspace_identity FROM automations WHERE title = ?")
      .all(title) as unknown as RemoteAutomationRow[];
  } finally {
    database.close();
  }
}

async function readWorkspaceMenuItems(): Promise<string[]> {
  return browser.execute(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
      .map((item) => item.innerText.trim())
      .filter(Boolean),
  );
}

async function selectWorkspaceMenuItem(label: string): Promise<void> {
  const selected = await browser.execute((text) => {
    const item = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (candidate) => candidate.innerText.trim() === text,
    );
    item?.click();
    return Boolean(item);
  }, label);
  if (!selected) throw new Error(`项目菜单没有可选择的远程工作区：${label}`);
}

async function createRemoteAutomationViaForm(params: {
  title: string;
  prompt: string;
  provider: SSHLifecycleProvider;
  expectedProjectLabel: string;
}): Promise<void> {
  await clickTestIdByDom(TID_AUTOMATIONS_OPEN, { timeoutMsg: "侧栏没有出现自动化入口" });
  await clickTestIdByWebDriver(TID_AUTOMATION_CREATE_MENU, {
    timeoutMsg: "自动化创建下拉没有出现",
  });
  await clickTestIdByDom(TID_AUTOMATION_CREATE_MANUALLY, {
    timeoutMsg: "创建下拉没有出现手动创建入口",
  });
  await clickTestIdByWebDriver("automation-project-select", {
    timeoutMsg: "远程自动化创建页没有项目选择器",
  });
  const workspaceMenuItems = await readWorkspaceMenuItems();
  expect(workspaceMenuItems).toContain(params.expectedProjectLabel);
  expect(workspaceMenuItems).not.toContain("RaspberryCodeProject");
  await selectWorkspaceMenuItem(params.expectedProjectLabel);
  await clickTestIdByWebDriver(TID_CHAT_MODEL_SELECT_TRIGGER);
  await clickTestIdByWebDriver(
    testId(TID_CHAT_MODEL_SELECT_GROUP, `registry-provider:${params.provider.id}`),
  );
  await clickTestIdByWebDriver(
    testId(TID_CHAT_MODEL_SELECT_ITEM, `custom:${params.provider.id}:${SSH_LIFECYCLE_MODEL_ID}`),
  );
  // 该回放模型只有单一 reasoningLevel（disabled），表单会自动选中首选档位，无需再点思考档位菜单。
  await clickTestIdByWebDriver(TID_AUTOMATION_SCHEDULE_ADD, {
    timeoutMsg: "远程自动化创建页没有添加日程入口",
  });
  await clickTestIdByDom(testId(TID_AUTOMATION_FREQUENCY_OPTION, "daily"), {
    timeoutMsg: "添加日程菜单没有每天选项",
  });
  await setInputValueByTestIdDom(TID_AUTOMATION_FORM_TITLE, params.title, {
    timeoutMsg: "远程自动化标题输入没有出现",
  });
  await setInputValueByTestIdDom(TID_AUTOMATION_FORM_PROMPT, params.prompt, {
    timeoutMsg: "远程自动化 prompt 输入没有出现",
  });
  await clickTestIdByDom(TID_AUTOMATION_FORM_SUBMIT, {
    timeoutMsg: "远程自动化提交按钮不可点击",
  });
  await waitForAutomationCard(params.title);
}

async function waitForAutomationCard(title: string): Promise<void> {
  let latest: string[] = [];
  await browser.waitUntil(
    async () => {
      latest = await browser.execute((cardTestId) => {
        return Array.from(document.querySelectorAll<HTMLElement>(`[data-testid="${cardTestId}"]`))
          .map((card) => card.innerText)
          .filter(Boolean);
      }, TID_AUTOMATION_CARD);
      return latest.some((text) => text.includes(title));
    },
    {
      timeout: 20_000,
      timeoutMsg: `远程自动化列表没有回显卡片：${title}; latest=${latest.join(" | ")}`,
    },
  );
}

async function clickAutomationCardByTitle(title: string): Promise<void> {
  let latest: string[] = [];
  await browser.waitUntil(
    async () => {
      const result = await browser.execute(
        (cardTestId, expectedTitle) => {
          const cards = Array.from(
            document.querySelectorAll<HTMLElement>(`[data-testid="${cardTestId}"]`),
          );
          const target = cards.find((card) => card.innerText.includes(expectedTitle));
          target?.click();
          return { clicked: Boolean(target), titles: cards.map((card) => card.innerText) };
        },
        TID_AUTOMATION_CARD,
        title,
      );
      latest = result.titles;
      return result.clicked;
    },
    {
      timeout: 15_000,
      timeoutMsg: `没有找到远程自动化卡片：${title}; latest=${latest.join(" | ")}`,
    },
  );
}

async function confirmSourceServerUpgradeIfPresent(): Promise<void> {
  await browser
    .waitUntil(
      async () => {
        const confirm = await $(`[data-testid="${TID_CONFIRM_DIALOG_CONFIRM}"]`).isExisting();
        if (!confirm) return false;
        await clickTestIdByDom(TID_CONFIRM_DIALOG_CONFIRM);
        return true;
      },
      { timeout: 5_000 },
    )
    .catch(() => undefined);
}

async function connectSSHWorkspace(params: {
  caseMarker: string;
  config: SSHConnectionConfig;
  workspacePath: string;
}): Promise<void> {
  await openSSHRemoteDialog(params.caseMarker);
  await fillSSHPasswordSettings(params.config);
  await clickLastEnabledSSHDialogButton(params.caseMarker);
  await confirmSourceServerUpgradeIfPresent();
  await ensureSSHProjectDirectoryStep(params.config, params.caseMarker);
  await selectSSHRemoteDirectory(params.workspacePath, params.caseMarker);
  await waitForWorkspaceApp(params.workspacePath, SSH_WORKSPACE_READY_TIMEOUT_MS);
  const tab = await waitForRemoteTab({
    caseMarker: params.caseMarker,
    expectedPath: params.workspacePath,
  });
  expect(tab.remoteKind).toBe("ssh");
}

async function connectWSLWorkspace(params: {
  caseMarker: string;
  workspacePath: string;
}): Promise<void> {
  await openSSHRemoteDialog(params.caseMarker);
  await clickTestIdByDom(TID_REMOTE_KIND_WSL, {
    timeoutMsg: `${params.caseMarker}: 统一选择屏没有 WSL 入口`,
  });
  await setInputValueByTestIdDom(TID_WSL_DISTRO_SELECT, "Ubuntu");
  await setInputValueByTestIdDom(TID_WSL_USER_INPUT, "lecoo");
  await clickLastEnabledSSHDialogButton(params.caseMarker);
  // WSL 首次连接需要安装/更新远端 daemon，等待目录步骤会处理安装确认并等待部署完成。
  await waitForSSHDirectoryStep(params.caseMarker);
  await selectSSHRemoteDirectory(params.workspacePath, params.caseMarker);
  await waitForWorkspaceApp(params.workspacePath, SSH_WORKSPACE_READY_TIMEOUT_MS);
  const tab = await waitForRemoteTab({
    caseMarker: params.caseMarker,
    expectedPath: params.workspacePath,
  });
  expect(tab.remoteKind).toBe("wsl");
}

describe(`${CASE_MARKER}: 远程 workspace 定时任务`, () => {
  let provider: SSHLifecycleProvider | null = null;
  let config: SSHRuntimeConfig | null = null;
  let sshWorkspace: string | null = null;
  let wslWorkspace: string | null = null;

  after(async () => {
    await provider?.tunnel.close().catch(() => undefined);
    provider = null;
    if (config) {
      if (sshWorkspace) {
        await runSSHCommand(config, `rm -rf '${sshWorkspace}'`).catch(() => undefined);
      }
      if (wslWorkspace) {
        await runSSHCommand(config, `rm -rf '${wslWorkspace}'`).catch(() => undefined);
      }
    }
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("SSH 远程工作区：表单创建、远端持有、立即运行由远端 daemon 派发", async function () {
    this.timeout(30 * 60_000);
    const prepared = await prepareSSHLifecycle(CASE_MARKER);
    provider = prepared.provider;
    config = prepared.config;
    sshWorkspace = `${config.workspacePaths[0]}/e2e-automation-ssh-${Date.now().toString(36)}`;
    const setup = await runSSHCommand(config, `mkdir -p '${sshWorkspace}'`);
    expect(setup.code).toBe(0);

    await connectSSHWorkspace({
      caseMarker: CASE_MARKER,
      config,
      workspacePath: sshWorkspace,
    });
    const title = `E2E_REMOTE_SSH_AUTOMATION_${Date.now()}`;
    const prompt = `${CASE_MARKER} SSH 远程定时任务`;
    await createRemoteAutomationViaForm({
      title,
      prompt,
      provider,
      expectedProjectLabel: sshWorkspace.split("/").at(-1)!,
    });

    const remoteDb = `${config.workspacePaths[0]}/.raspberrycode/v2/tasks-index.sqlite`;
    const remoteRows = await queryRemoteJson<RemoteAutomationRow>(
      config,
      remoteDb,
      "SELECT automation_id, title, workspace_identity FROM automations WHERE title = ?",
      [title],
    );
    expect(remoteRows).toHaveLength(1);
    // R3 远端 workspace 身份统一收敛为 Source Server canonical identity。
    expect(remoteRows[0]!.workspace_identity).toContain("remote:server:");
    expect(remoteRows[0]!.workspace_identity).toContain(sshWorkspace!);
    expect(queryLocalAutomations(title)).toHaveLength(0);

    // 立即运行：由远端 daemon 的 dispatcher 创建远端任务并派发，不依赖桌面 scheduler。
    await clickAutomationCardByTitle(title);
    await clickTestIdByDom(TID_AUTOMATION_RUN_NOW, {
      timeout: 15_000,
      timeoutMsg: "远程自动化编辑页没有立即运行按钮",
    });
    const automationId = remoteRows[0]!.automation_id;
    await browser.waitUntil(
      async () => {
        const tasks = await queryRemoteJson<RemoteTaskRow>(
          config!,
          remoteDb,
          "SELECT task_id, cron_automation_id FROM tasks WHERE cron_automation_id = ?",
          [automationId],
        );
        return tasks.length > 0;
      },
      { timeout: 60_000, timeoutMsg: "立即运行后远端 tasks-index 没有创建执行会话" },
    );
  });

  it("WSL 远程工作区：表单创建、远端持有、立即运行由远端 daemon 派发", async function () {
    this.timeout(30 * 60_000);
    config = readSSHRuntimeConfig(CASE_MARKER);
    await prepareV4ConversationE2E({ skipProvider: true });
    provider = await createSSHLifecycleProvider(config, CASE_MARKER);
    wslWorkspace = `/home/lecoo/e2e-automation-wsl-${Date.now().toString(36)}`;
    const setup = await runSSHCommand(
      config,
      `mkdir -p '${wslWorkspace}' && chown lecoo:lecoo '${wslWorkspace}'`,
    );
    expect(setup.code).toBe(0);

    await connectWSLWorkspace({ caseMarker: CASE_MARKER, workspacePath: wslWorkspace });
    const title = `E2E_REMOTE_WSL_AUTOMATION_${Date.now()}`;
    const prompt = `${CASE_MARKER} WSL 远程定时任务`;
    await createRemoteAutomationViaForm({
      title,
      prompt,
      provider,
      expectedProjectLabel: wslWorkspace.split("/").at(-1)!,
    });

    const remoteDb = "/home/lecoo/.raspberrycode/v2/tasks-index.sqlite";
    const remoteRows = await queryRemoteJson<RemoteAutomationRow>(
      config,
      remoteDb,
      "SELECT automation_id, title, workspace_identity FROM automations WHERE title = ?",
      [title],
    );
    expect(remoteRows).toHaveLength(1);
    expect(remoteRows[0]!.workspace_identity).toContain("remote:server:");
    expect(remoteRows[0]!.workspace_identity).toContain(wslWorkspace!);
    expect(queryLocalAutomations(title)).toHaveLength(0);

    await clickAutomationCardByTitle(title);
    await clickTestIdByDom(TID_AUTOMATION_RUN_NOW, {
      timeout: 15_000,
      timeoutMsg: "WSL 远程自动化编辑页没有立即运行按钮",
    });
    const automationId = remoteRows[0]!.automation_id;
    await browser.waitUntil(
      async () => {
        const tasks = await queryRemoteJson<RemoteTaskRow>(
          config!,
          remoteDb,
          "SELECT task_id, cron_automation_id FROM tasks WHERE cron_automation_id = ?",
          [automationId],
        );
        return tasks.length > 0;
      },
      { timeout: 60_000, timeoutMsg: "WSL 立即运行后远端 tasks-index 没有创建执行会话" },
    );
  });
});
