import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createFileService } from "../../packages/services/src/file/fileService.ts";

// 安全边界定向取样（WFE-S1/S2）：工作区写接口必须拒绝路径穿越、工作区外绝对路径
// 和符号链接逃逸，且失败时不能改写真实目标。按 docs/testing/unit-test-quality.md，
// 这类隐私/安全边界取样作为按路径触发的定向 job 执行，不进 pre-push 和工程 Vitest 清单。

let root: string;
let workspace: string;
let outside: string;
const service = createFileService();

before(async () => {
  root = await mkdtemp(join(tmpdir(), "raspberrycode-file-write-security-"));
  workspace = join(root, "workspace");
  outside = join(root, "outside");
  await mkdir(workspace, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, "secret.txt"), "secret", "utf-8");
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("工作区文件写接口安全边界", () => {
  it("拒绝 ../ 路径穿越且不写盘", async () => {
    const target = join(workspace, "..", "escape.txt");
    await assert.rejects(
      service.writeTextFile({ workspacePath: workspace, path: target, content: "escaped" }),
      /outside the workspace/u,
    );
    await assert.rejects(readFile(target, "utf-8"), { code: "ENOENT" });
  });

  it("拒绝工作区外绝对路径", async () => {
    const target = join(outside, "absolute.txt");
    await assert.rejects(
      service.writeTextFile({ workspacePath: workspace, path: target, content: "escaped" }),
      /outside the workspace/u,
    );
    await assert.rejects(readFile(target, "utf-8"), { code: "ENOENT" });
  });

  it("拒绝通过目录符号链接逃逸，且不改写真实目标", async (t) => {
    const link = join(workspace, "linked-outside");
    try {
      await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        t.skip("当前环境不允许创建目录符号链接");
        return;
      }
      throw error;
    }
    await assert.rejects(
      service.writeTextFile({
        workspacePath: workspace,
        path: join(link, "secret.txt"),
        content: "hacked",
      }),
      /outside the workspace/u,
    );
    assert.equal(await readFile(join(outside, "secret.txt"), "utf-8"), "secret");
  });

  it("拒绝直接写入符号链接目标", async (t) => {
    const link = join(workspace, "secret-link.txt");
    try {
      await symlink(join(outside, "secret.txt"), link, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        t.skip("当前环境不允许创建文件符号链接");
        return;
      }
      throw error;
    }
    await assert.rejects(
      service.writeTextFile({ workspacePath: workspace, path: link, content: "hacked" }),
      /symlink/u,
    );
    assert.equal(await readFile(join(outside, "secret.txt"), "utf-8"), "secret");
  });

  it("createFile / renamePath / deletePath 同样拒绝越界", async () => {
    await assert.rejects(
      service.createFile({ workspacePath: workspace, path: join(workspace, "..", "created.txt") }),
      /outside the workspace/u,
    );
    await writeFile(join(workspace, "inside.txt"), "inside", "utf-8");
    await assert.rejects(
      service.renamePath({
        workspacePath: workspace,
        from: join(workspace, "inside.txt"),
        to: join(outside, "moved.txt"),
      }),
      /outside the workspace/u,
    );
    await assert.rejects(
      service.deletePath({ workspacePath: workspace, path: join(outside, "secret.txt") }),
      /outside the workspace/u,
    );
    assert.equal(await readFile(join(workspace, "inside.txt"), "utf-8"), "inside");
    assert.equal(await readFile(join(outside, "secret.txt"), "utf-8"), "secret");
  });
});
