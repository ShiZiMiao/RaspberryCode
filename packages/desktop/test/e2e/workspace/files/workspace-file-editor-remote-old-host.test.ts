import { dirname } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_READONLY_NOTICE,
} from "@raspberrycode/shared/test-ids";
import {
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
  prepareMissingWriteCapabilitiesArchive,
  uploadSSHFixtureFile,
} from "#e2e/helpers/ssh-version-policy-fixture";
import {
  clickWorkspaceFileTreeRow,
  openWorkspaceFileTree,
  waitForWorkspaceFileTreeRow,
} from "#e2e/helpers/workspace-file-tree";

const CASE_MARKER = "E2E_WORKSPACE_FILE_EDITOR_OLD_HOST";
// 只读原因 remote-unsupported 的中英文案；语言由 E2E 默认 locale 决定，两种都接受。
const READ_ONLY_NOTICE_TEXT = /远端服务版本过低|remote service is too old/iu;

describe(`${CASE_MARKER}: 旧远程 Host 文件编辑`, () => {
  let config: SSHRuntimeConfig | null = null;
  let caseRoot: string | null = null;
  let originalArchive: string | null = null;

  after(async () => {
    // 恢复远端到本轮真实构建：同版本旧 Host 会缺少写能力 RPC，不能留给后续远端用例。
    if (config && originalArchive) {
      const restoreArchive = `${config.workspacePaths[0]}/.raspberrycode-e2e/old-host/original.tar.gz`;
      await runSSHCommand(config, `mkdir -p '${dirname(restoreArchive)}'`).catch(() => undefined);
      await uploadSSHFixtureFile(config, originalArchive, restoreArchive).catch(() => undefined);
      // 合成版本高于当前版本，恢复属于降级，CLI 要求显式授权；随后清掉降级标记，
      // 避免后续连接把远端当成「被旧版 Desktop 显式切回」而要求二次确认。
      await runSSHCommand(
        config,
        `"$HOME/.raspberrycode/server/bin/raspberrycode" update --from-archive '${restoreArchive}' --force --allow-downgrade --json && rm -f "$HOME/.raspberrycode/server/downgrade.json"`,
        { timeoutMs: 180_000 },
      ).catch(() => undefined);
    }
    if (config && caseRoot) {
      await runSSHCommand(config, `rm -rf '${caseRoot}'`).catch(() => undefined);
    }
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("旧 Host 缺少写能力 RPC 时编辑器只读并提示更新远端服务", async function () {
    this.timeout(30 * 60_000);
    await prepareSSHConnectionPage(CASE_MARKER);
    config = readSSHRuntimeConfig(CASE_MARKER);
    const before = JSON.parse(
      (await runSSHCommand(config, 'cat "$HOME/.raspberrycode/server/current.json"')).stdout,
    );
    const { archive, originalArchive: stagedArchive, version } =
      await prepareMissingWriteCapabilitiesArchive({ installedSha: before.archiveSha256 });
    originalArchive = stagedArchive;
    const fixtureRoot = `${config.workspacePaths[0]}/.raspberrycode-e2e/old-host`;
    const remoteArchive = `${fixtureRoot}/old-host.tar.gz`;
    expect((await runSSHCommand(config, `mkdir -p '${fixtureRoot}'`)).code).toBe(0);
    await uploadSSHFixtureFile(config, archive, remoteArchive);
    const installed = await runSSHCommand(
      config,
      `"$HOME/.raspberrycode/server/bin/raspberrycode" update --from-archive '${remoteArchive}' --force --json`,
      { timeoutMs: 180_000 },
    );
    expect(installed.code).toBe(0);
    const synthetic = JSON.parse(
      (await runSSHCommand(config, 'cat "$HOME/.raspberrycode/server/current.json"')).stdout,
    );
    // 版本只追加 prerelease 段：连接层视为兼容的新版本，不会先自动更新远端。
    expect(synthetic.version).toBe(version);
    expect(synthetic.archiveSha256).not.toBe(before.archiveSha256);

    caseRoot = `${config.workspacePaths[0]}/e2e-file-editor-old-host-${Date.now().toString(36)}`;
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
    await waitForWorkspaceFileTreeRow(filePath);
    await clickWorkspaceFileTreeRow(filePath);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "旧 Host 文件预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "旧 Host 文件编辑按钮不可点击",
    });

    const notice = await $(`[data-testid="${TID_WORKSPACE_FILE_READONLY_NOTICE}"]`);
    await notice.waitForDisplayed({ timeout: 30_000 });
    expect(await notice.getText()).toMatch(READ_ONLY_NOTICE_TEXT);
    // 只读态不能挂载 CodeMirror，否则用户会以为可以输入。
    expect(await $(`[data-testid="${TID_PREVIEW_PANE}"] .cm-content`).isExisting()).toBe(false);
  });
});
