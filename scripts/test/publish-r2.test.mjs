import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  assertLatestManifestVersion,
  buildAtomFeed,
  buildLatestReleaseJson,
  collectDesktopAssets,
  contentTypeFor,
  escapeRegExp,
  escapeXml,
  parseArgs,
} from "../publish-r2.mjs";

describe("buildAtomFeed", () => {
  it("生成 GitHubProvider 可解析的 entry link，并转义 release body", () => {
    const feed = buildAtomFeed({
      owner: "ShiZiMiao",
      repo: "RaspberryCode",
      tag: "v0.3.0",
      name: "v0.3.0",
      body: "修复 <更新> & 下载",
      publishedAt: "2026-12-02T00:00:00Z",
    });

    expect(feed).toContain("<feed");
    expect(feed).toContain(
      'href="https://github.com/ShiZiMiao/RaspberryCode/releases/tag/v0.3.0"',
    );
    // GitHubProvider 用 /\/tag\/(v?[^/]+)$/ 从 href 提取 tag。
    const href = feed.match(/href="([^"]+)"/u)?.[1] ?? "";
    expect(/\/tag\/(v?[^/]+)$/u.exec(href)?.[1]).toBe("v0.3.0");
    expect(feed).toContain("修复 &lt;更新&gt; &amp; 下载");
    expect(feed).not.toContain("<更新>");
  });
});

describe("buildLatestReleaseJson", () => {
  it("包含 tag_name，且与 atom 的 tag 一致", () => {
    const json = JSON.parse(
      buildLatestReleaseJson({
        tag: "v0.3.0",
        name: "v0.3.0",
        body: "notes",
        publishedAt: "2026-12-02T00:00:00Z",
      }),
    );
    expect(json.tag_name).toBe("v0.3.0");
    expect(json.draft).toBe(false);
    expect(json.prerelease).toBe(false);
  });
});

describe("contentTypeFor", () => {
  it("按扩展名返回 R2 Content-Type", () => {
    expect(contentTypeFor("releases.atom")).toContain("application/atom+xml");
    expect(contentTypeFor("releases.latest.json")).toContain("application/json");
    expect(contentTypeFor("latest.yml")).toContain("text/yaml");
    expect(contentTypeFor("RaspberryCode-0.3.0-win-x64.exe")).toBe("application/octet-stream");
    expect(contentTypeFor("raspberrycode-server-linux-x64.tar.gz")).toBe("application/gzip");
  });
});

describe("collectDesktopAssets", () => {
  it("只收集本版本安装包、blockmap 与 latest*.yml", () => {
    const dir = mkdtempSync(join(tmpdir(), "publish-r2-assets-"));
    try {
      for (const name of [
        "RaspberryCode-0.3.0-win-x64.exe",
        "RaspberryCode-0.3.0-win-x64.exe.blockmap",
        "RaspberryCode-0.2.10-win-x64.exe",
        "latest.yml",
        "latest-mac.yml",
        "builder-debug.yml",
      ]) {
        writeFileSync(join(dir, name), "x");
      }
      const assets = collectDesktopAssets(dir, "0.3.0").map((path) => path.split(/[\\/]/u).at(-1));
      expect(assets.sort()).toEqual(
        [
          "RaspberryCode-0.3.0-win-x64.exe",
          "RaspberryCode-0.3.0-win-x64.exe.blockmap",
          "latest-mac.yml",
          "latest.yml",
        ].sort(),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("parseArgs", () => {
  it("默认值来自环境变量与仓库约定", () => {
    const options = parseArgs([]);
    expect(options.owner).toBe("ShiZiMiao");
    expect(options.repo).toBe("RaspberryCode");
    expect(options.publicBaseUrl).toBe(
      process.env.R2_PUBLIC_BASE_URL ?? "https://dl.shizimiao.cc.cd/",
    );
    expect(options.dryRun).toBe(false);
  });

  it("未知参数直接报错，避免拼写错误静默走默认值", () => {
    expect(() => parseArgs(["--dry-runn"])).toThrow(/未知参数/u);
  });
});

describe("assertLatestManifestVersion", () => {
  it("版本一致时通过，不一致时拒绝上传", () => {
    const dir = mkdtempSync(join(tmpdir(), "publish-r2-manifest-"));
    try {
      const manifest = join(dir, "latest.yml");
      writeFileSync(manifest, "version: 0.3.0\nfiles:\n  - url: x\n");
      expect(() => assertLatestManifestVersion([manifest], "0.3.0")).not.toThrow();
      expect(() => assertLatestManifestVersion([manifest], "0.3.1")).toThrow(/不一致/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("没有 latest*.yml 时拒绝上传", () => {
    expect(() => assertLatestManifestVersion(["/tmp/installer.exe"], "0.3.0")).toThrow(
      /latest\*\.yml/u,
    );
  });
});

describe("escapeRegExp", () => {
  it("转义版本号里的正则元字符", () => {
    expect(escapeRegExp("0.3.0+build.1")).toBe("0\\.3\\.0\\+build\\.1");
  });
});

describe("escapeXml", () => {
  it("转义 XML 特殊字符", () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;",
    );
  });
});
