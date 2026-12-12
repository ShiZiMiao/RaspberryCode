import { access } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDITOR,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_SAVE_TRIGGER,
} from "@raspberrycode/shared/test-ids";
import {
  DEFAULT_WORKSPACE,
  clearAppData,
  clickTestIdByDom,
  waitForTestIdByDom,
  waitForWorkspaceApp,
} from "#e2e/helpers/desktop-app";
import {
  SSH_WORKSPACE_READY_TIMEOUT_MS,
  clickLastEnabledSSHDialogButton,
  ensureSSHProjectDirectoryStep,
  fillSSHPasswordSettings,
  openSSHRemoteDialog,
  prepareSSHConnectionPage,
  readSSHRuntimeConfig,
  runSSHCommand,
  selectSSHRemoteDirectory,
  type SSHRuntimeConfig,
} from "#e2e/helpers/ssh-remote-p0";
import {
  clickWorkspaceFileTreeRow,
  openWorkspaceFileTree,
  waitForWorkspaceFileTreeRow,
} from "#e2e/helpers/workspace-file-tree";

const CASE_MARKER = "E2E_WORKSPACE_FILE_EDITOR_REMOTE";

describe(`${CASE_MARKER}: 远程 Host 文件编辑`, () => {
  let config: SSHRuntimeConfig | null = null;
  let caseRoot: string | null = null;

  after(async () => {
    if (config && caseRoot) {
      await runSSHCommand(config, `rm -rf '${caseRoot}'`).catch(() => undefined);
    }
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("远程文件编辑保存后落在远端，本地不写", async function () {
    this.timeout(30 * 60_000);
    await prepareSSHConnectionPage(CASE_MARKER);
    config = readSSHRuntimeConfig(CASE_MARKER);
    // 远端 Source 会保留历史项目；同名目录会让应用给项目名追加重名后缀，
    // 导致按目录名定位项目行失败。每次用唯一目录，保证项目名与目录名一致。
    caseRoot = `${config.workspacePaths[0]}/e2e-file-editor-remote-${Date.now().toString(36)}`;
    const filePath = `${caseRoot}/remote-note.txt`;
    const setup = await runSSHCommand(
      config,
      `rm -rf '${caseRoot}' && mkdir -p '${caseRoot}' && printf 'remote line one\\n' > '${filePath}'`,
    );
    expect(setup.code).toBe(0);

    await openSSHRemoteDialog(CASE_MARKER);
    await fillSSHPasswordSettings(config);
    await clickLastEnabledSSHDialogButton(CASE_MARKER);
    await ensureSSHProjectDirectoryStep(config, CASE_MARKER);
    await selectSSHRemoteDirectory(caseRoot, CASE_MARKER);
    await waitForWorkspaceApp(caseRoot, SSH_WORKSPACE_READY_TIMEOUT_MS);

    await openWorkspaceFileTree(caseRoot);
    // 远端工作区根就是 caseRoot，文件树直接列出其子项，不需要再展开根目录。
    await waitForWorkspaceFileTreeRow(filePath);
    await clickWorkspaceFileTreeRow(filePath);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "远程文件预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "远程文件编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "远程编辑器没有打开" });

    const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
    await editor.waitForDisplayed();
    await editor.click();
    await browser.keys(["End", "Enter", "remote edit"]);

    const saveButton = await $(`[data-testid="${TID_WORKSPACE_FILE_SAVE_TRIGGER}"]`);
    await browser.waitUntil(async () => await saveButton.isEnabled(), {
      timeout: 10_000,
      timeoutMsg: "远程编辑后保存按钮没有启用",
    });
    await saveButton.click();

    await browser.waitUntil(
      async () => {
        const result = await runSSHCommand(config!, `cat '${filePath}'`);
        return result.code === 0 && result.stdout.includes("remote edit");
      },
      { timeout: 30_000, timeoutMsg: "保存后远端文件内容没有更新" },
    );

    // 本地不写：远端目录不应在本机工作区留下同名副本。
    let localMirror = true;
    try {
      await access(join(DEFAULT_WORKSPACE, caseRoot.split("/").at(-1)!));
    } catch {
      localMirror = false;
    }
    expect(localMirror).toBe(false);
  });
});
