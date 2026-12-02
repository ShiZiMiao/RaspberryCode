#!/usr/bin/env node
/**
 * 把 GitHub Release 资产同步到 Cloudflare R2（spec：specs/client-github-self-update.md 产品规则 10）。
 *
 * **当前未启用**：R2 后续接入时使用；当前默认分发源是自建 Worker 镜像
 * `https://ghm.shizimiao.cc.cd/`，发版不需要执行本脚本。
 *
 * 背景：R2 接入后，客户端默认更新源会从自建 Worker 镜像切到 R2
 * （`https://dl.shizimiao.cc.cd/`），GitHub Releases 继续发布，作为发布事实源、
 * 手动下载页与直连兜底。客户端仍用 electron-updater 的 github provider，只是把
 * `github.com/<owner>/<repo>/...` 重写到 R2 的同构路径，因此 R2 上必须同时存在：
 *
 *   <owner>/<repo>/releases.atom                                  # 生成的 Atom XML
 *   <owner>/<repo>/releases/latest                                # 生成的 JSON（tag_name）
 *   <owner>/<repo>/releases/download/<tag>/latest*.yml            # electron-builder 产物
 *   <owner>/<repo>/releases/download/<tag>/<安装包与 .blockmap>
 *   <owner>/<repo>/releases/download/<tag>/source-server-release.json
 *   <owner>/<repo>/releases/download/<tag>/raspberrycode-server-*.tar.gz
 *
 * 上传顺序刻意是「先版本化资产、后 atom/latest 指针」：客户端先读指针再下载资产，
 * 指针最后更新才能保证任何时刻看到的新版本资产都已就绪。
 *
 * 用法：
 *   pnpm release:r2                 # 正式同步（需要 gh 已登录、Cloudflare 凭据）
 *   pnpm release:r2 -- --dry-run    # 只打印计划，不调用 wrangler
 *   pnpm release:r2 -- --no-gh      # 不读 GitHub Release 元数据，用本地版本号生成
 *
 * 环境变量：
 *   CLOUDFLARE_API_TOKEN   必填（wrangler 上传）
 *   CLOUDFLARE_ACCOUNT_ID  必填（wrangler 上传）
 *   R2_BUCKET              必填（目标 bucket）
 *   R2_PUBLIC_BASE_URL     可选，默认 https://dl.shizimiao.cc.cd/
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OWNER = "ShiZiMiao";
const DEFAULT_REPO = "RaspberryCode";
const DEFAULT_PUBLIC_BASE_URL = "https://dl.shizimiao.cc.cd/";
/** 版本化资产内容不变，可长期缓存。 */
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
/** atom/latest 是可变指针，短缓存保证新版本尽快可见。 */
const POINTER_CACHE = "public, max-age=60";

// ---------------------------------------------------------------------------
// 纯函数（可单测）
// ---------------------------------------------------------------------------

/** XML 文本转义；release body 里常见 `<`、`&`，不转义会让 atom 解析失败。 */
export function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * 生成 GitHubProvider 能解析的 Atom feed。
 *
 * 解析约束（electron-updater 6.8.10 GitHubProvider）：
 * - 至少一个 `<entry>`；
 * - `<link href>` 必须以 `/tag/<tag>` 结尾（正则 `/\/tag\/(v?[^/]+)$/`）；
 * - 稳定通道会先用 `releases/latest` 的 `tag_name` 匹配 entry，所以两者必须一致。
 */
export function buildAtomFeed({ owner, repo, tag, name, body, publishedAt }) {
  const updated = publishedAt || new Date().toISOString();
  const title = escapeXml(name || tag);
  const content = escapeXml(body || "");
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(`${owner}/${repo} releases`)}</title>
  <id>tag:github.com,2008:/${owner}/${repo}/releases</id>
  <updated>${updated}</updated>
  <entry>
    <id>tag:github.com,2008:Repository/${owner}/${repo}/${tag}</id>
    <updated>${updated}</updated>
    <link rel="alternate" type="text/html" href="https://github.com/${owner}/${repo}/releases/tag/${tag}"/>
    <title>${title}</title>
    <content type="html">${content}</content>
  </entry>
</feed>
`;
}

/** 生成 `releases/latest` 的 JSON；GitHubProvider 只读 `tag_name`。 */
export function buildLatestReleaseJson({ tag, name, body, publishedAt }) {
  return `${JSON.stringify(
    {
      tag_name: tag,
      name: name || tag,
      body: body || "",
      published_at: publishedAt || new Date().toISOString(),
      draft: false,
      prerelease: false,
    },
    null,
    2,
  )}\n`;
}

/** 按扩展名给 R2 对象设置 Content-Type；未知类型按二进制处理。 */
export function contentTypeFor(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".atom")) return "application/atom+xml; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "text/yaml; charset=utf-8";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".deb")) return "application/vnd.debian.binary-package";
  if (lower.endsWith(".rpm")) return "application/x-rpm";
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return "application/gzip";
  return "application/octet-stream";
}

/** 转义正则元字符，供版本号参与匹配。 */
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * 上传前校验本地 latest*.yml 的 version 与目标版本一致。
 *
 * 为什么必须前置：`latest.yml` 是 electron-builder 的缓存产物，改了 package.json
 * 但没重建时会残留旧版本号。上传后再校验虽然能发现，但 R2 上已经留下坏清单。
 */
export function assertLatestManifestVersion(assetPaths, version) {
  const manifests = assetPaths.filter((path) => /latest.*\.yml$/u.test(path));
  if (manifests.length === 0) {
    throw new Error("没有找到 latest*.yml，无法发布自更新清单");
  }
  for (const manifestPath of manifests) {
    const text = readFileSync(manifestPath, "utf8");
    const manifestVersion = text.match(/^version:\s*(\S+)/mu)?.[1];
    if (manifestVersion !== version) {
      throw new Error(
        `${manifestPath} 的 version=${manifestVersion ?? "(missing)"} 与目标版本 ${version} 不一致；` +
          "先重新构建产物（pnpm --dir packages/desktop run build）",
      );
    }
  }
}

/** 收集本版本桌面产物：安装包、blockmap 与 latest*.yml。 */
export function collectDesktopAssets(distDir, version) {
  if (!existsSync(distDir)) return [];
  return readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter(
      (name) => name.startsWith(`RaspberryCode-${version}-`) || /^latest.*\.yml$/u.test(name),
    )
    .map((name) => join(distDir, name));
}

/** 收集远程资产目录下的所有文件（descriptor + 四个平台 tar.gz）。 */
export function collectRemoteAssets(remoteAssetsDir) {
  if (!existsSync(remoteAssetsDir)) return [];
  return readdirSync(remoteAssetsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(remoteAssetsDir, entry.name));
}

/** 解析命令行参数；未知参数直接报错，避免拼写错误静默走默认值。 */
export function parseArgs(argv) {
  const options = {
    version: null,
    owner: DEFAULT_OWNER,
    repo: DEFAULT_REPO,
    bucket: process.env.R2_BUCKET ?? "",
    publicBaseUrl: process.env.R2_PUBLIC_BASE_URL ?? DEFAULT_PUBLIC_BASE_URL,
    distDir: join(repoRoot, "packages/desktop/dist"),
    remoteAssetsDir: null,
    releaseNotesFile: null,
    skipRemoteAssets: false,
    skipVerify: false,
    dryRun: false,
    noGh: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const readValue = () => {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`参数 ${arg} 缺少值`);
      }
      index += 1;
      return value;
    };
    switch (arg) {
      case "--version":
        options.version = readValue();
        break;
      case "--owner":
        options.owner = readValue();
        break;
      case "--repo":
        options.repo = readValue();
        break;
      case "--bucket":
        options.bucket = readValue();
        break;
      case "--public-base-url":
        options.publicBaseUrl = readValue();
        break;
      case "--dist":
        options.distDir = resolve(readValue());
        break;
      case "--remote-assets-dir":
        options.remoteAssetsDir = resolve(readValue());
        break;
      case "--release-notes-file":
        options.releaseNotesFile = resolve(readValue());
        break;
      case "--skip-remote-assets":
        options.skipRemoteAssets = true;
        break;
      case "--skip-verify":
        options.skipVerify = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--no-gh":
        options.noGh = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new Error(`未知参数：${arg}`);
    }
  }
  return options;
}

// ---------------------------------------------------------------------------
// 运行时
// ---------------------------------------------------------------------------

function readDesktopVersion() {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "packages/desktop/package.json"), "utf8"));
  if (!pkg.version) throw new Error("packages/desktop/package.json 缺少 version");
  return pkg.version;
}

function readGithubRelease({ owner, repo, tag }) {
  const output = execFileSync(
    "gh",
    ["release", "view", tag, "--repo", `${owner}/${repo}`, "--json", "tagName,name,body,publishedAt"],
    { encoding: "utf8" },
  );
  return JSON.parse(output);
}

function readLocalRelease({ version, releaseNotesFile }) {
  const body = releaseNotesFile ? readFileSync(releaseNotesFile, "utf8") : "";
  return {
    tagName: `v${version}`,
    name: `v${version}`,
    body,
    publishedAt: new Date().toISOString(),
  };
}

/**
 * 定位可用的 pnpm 执行方式（与 scripts/release-gate.mjs 同一策略）。
 * Windows 上 execFileSync 直接 spawn `pnpm.cmd` 会 ENOENT，必须找 JS 入口或 .exe。
 */
function resolvePnpmCommand() {
  const exeName = process.platform === "win32" ? "pnpm.exe" : "pnpm";
  const nodeDir = dirname(process.execPath);
  const jsCandidates = [];
  for (const entry of ["pnpm.mjs", "pnpm.cjs"]) {
    jsCandidates.push(
      join(nodeDir, "node_modules", "pnpm", "bin", entry),
      join(nodeDir, "..", "lib", "node_modules", "pnpm", "bin", entry),
      join(repoRoot, "node_modules", "pnpm", "bin", entry),
      join(nodeDir, "..", "pnpm", "bin", entry),
      join(process.env.APPDATA ?? "", "npm", "node_modules", "pnpm", "bin", entry),
    );
  }
  for (const candidate of jsCandidates) {
    if (candidate && existsSync(candidate)) {
      return { cmd: process.execPath, args: [candidate] };
    }
  }
  const pathDirs = (process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":");
  for (const dir of [...pathDirs, nodeDir, join(nodeDir, "..")]) {
    if (!dir) continue;
    const candidate = join(dir, exeName);
    if (existsSync(candidate)) return { cmd: candidate, args: [] };
  }
  return null;
}

function uploadObject({ bucket, key, filePath, cacheControl, dryRun }) {
  const sizeMb = (statSync(filePath).size / 1048576).toFixed(2);
  const displayBucket = bucket || "<bucket>";
  const args = [
    "dlx",
    "wrangler",
    "r2",
    "object",
    "put",
    `${displayBucket}/${key}`,
    "--file",
    filePath,
    "--content-type",
    contentTypeFor(filePath),
    "--cache-control",
    cacheControl,
    "--remote",
    // 非交互执行：跳过 Basin Catalog 校验提示，避免 CI/终端卡在确认。
    "--force",
  ];
  console.log(`  upload ${key} (${sizeMb}MB)`);
  if (dryRun) {
    console.log(`    [dry-run] pnpm ${args.join(" ")}`);
    return;
  }
  const pnpm = resolvePnpmCommand();
  if (!pnpm) throw new Error("找不到 pnpm，无法调用 wrangler");
  execFileSync(pnpm.cmd, [...pnpm.args, ...args], {
    cwd: repoRoot,
    stdio: "inherit",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
}

async function verifyPublished({ publicBaseUrl, owner, repo, tag, version, manifestName }) {
  const base = publicBaseUrl.replace(/\/+$/u, "");
  const prefix = `${base}/${owner}/${repo}`;
  // 加 cache-busting 查询串：atom/latest 是短缓存指针，刚上传后直接读可能命中旧缓存。
  // R2 对象 key 不含查询串，Cloudflare 默认按完整 URL（含查询串）做缓存键。
  const cacheBust = `?verify=${Date.now()}`;
  const checks = [
    {
      label: "releases.atom",
      url: `${prefix}/releases.atom${cacheBust}`,
      validate: (text) => text.includes("<feed") && text.includes(`/tag/${tag}`),
    },
    {
      label: "releases/latest",
      url: `${prefix}/releases/latest${cacheBust}`,
      validate: (text) => JSON.parse(text).tag_name === tag,
    },
    {
      label: manifestName,
      url: `${prefix}/releases/download/${tag}/${manifestName}${cacheBust}`,
      validate: (text) =>
        new RegExp(`^version:\\s*${escapeRegExp(version)}\\s*$`, "mu").test(text),
    },
  ];
  for (const check of checks) {
    const response = await fetch(check.url, {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`校验失败：${check.label} 返回 ${response.status}（${check.url}）`);
    }
    const text = await response.text();
    if (!check.validate(text)) {
      throw new Error(`校验失败：${check.label} 内容不符合预期（${check.url}）`);
    }
    console.log(`  verify ${check.label} OK`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      "用法：pnpm release:r2 [--version <v>] [--owner <owner>] [--repo <repo>] " +
        "[--bucket <bucket>] [--public-base-url <url>] [--dist <dir>] " +
        "[--remote-assets-dir <dir>] [--release-notes-file <file>] " +
        "[--skip-remote-assets] [--skip-verify] [--dry-run] [--no-gh]",
    );
    return;
  }

  const version = (options.version ?? readDesktopVersion()).replace(/^v/u, "");
  const tag = `v${version}`;
  const owner = options.owner;
  const repo = options.repo;
  const remoteAssetsDir =
    options.remoteAssetsDir ?? join(repoRoot, "packages/desktop/mock-cdn/releases", version);

  if (!options.dryRun && !options.bucket) {
    throw new Error("缺少 R2_BUCKET（或 --bucket）");
  }
  if (!options.dryRun && (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID)) {
    throw new Error("缺少 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID");
  }

  let release;
  if (options.noGh) {
    release = readLocalRelease({ version, releaseNotesFile: options.releaseNotesFile });
  } else {
    try {
      release = readGithubRelease({ owner, repo, tag });
    } catch (error) {
      if (options.dryRun) {
        console.warn(`[publish-r2] 读取 GitHub Release 失败，dry-run 改用本地元数据：${error.message}`);
        release = readLocalRelease({ version, releaseNotesFile: options.releaseNotesFile });
      } else {
        throw new Error(
          `读取 GitHub Release ${tag} 失败：${error.message}\n` +
            "请先创建 Release 并上传资产，或传 --no-gh 使用本地元数据。",
        );
      }
    }
  }

  const desktopAssets = collectDesktopAssets(options.distDir, version);
  if (desktopAssets.length === 0) {
    throw new Error(`没有找到 ${version} 的桌面产物：${options.distDir}`);
  }
  if (release.tagName && release.tagName !== tag) {
    throw new Error(`GitHub Release tag=${release.tagName} 与目标 tag=${tag} 不一致`);
  }
  assertLatestManifestVersion(desktopAssets, version);
  const manifestName =
    desktopAssets
      .map((path) => path.split(/[\\/]/u).at(-1))
      .find((name) => /^latest.*\.yml$/u.test(name)) ?? "latest.yml";
  const remoteAssets = options.skipRemoteAssets ? [] : collectRemoteAssets(remoteAssetsDir);
  if (!options.skipRemoteAssets && remoteAssets.length === 0) {
    console.warn(`[publish-r2] 远程资产目录为空或不存在：${remoteAssetsDir}`);
  }

  console.log(`[publish-r2] version=${version} tag=${tag} owner=${owner} repo=${repo}`);
  console.log(`[publish-r2] bucket=${options.bucket || "(dry-run)"} base=${options.publicBaseUrl}`);
  console.log(`[publish-r2] desktop assets=${desktopAssets.length} remote assets=${remoteAssets.length}`);

  // 1. 先传版本化资产：客户端看到新指针时，资产必须已经就绪。
  for (const filePath of [...desktopAssets, ...remoteAssets]) {
    const fileName = filePath.split(/[\\/]/u).at(-1);
    uploadObject({
      bucket: options.bucket,
      key: `${owner}/${repo}/releases/download/${tag}/${fileName}`,
      filePath,
      cacheControl: IMMUTABLE_CACHE,
      dryRun: options.dryRun,
    });
  }

  // 2. 最后更新 atom/latest 指针。
  const tempDir = mkdtempSync(join(tmpdir(), "raspberrycode-r2-"));
  try {
    const atomPath = join(tempDir, "releases.atom");
    const latestPath = join(tempDir, "releases.latest.json");
    writeFileSync(
      atomPath,
      buildAtomFeed({
        owner,
        repo,
        tag,
        name: release.name,
        body: release.body,
        publishedAt: release.publishedAt,
      }),
    );
    writeFileSync(
      latestPath,
      buildLatestReleaseJson({
        tag,
        name: release.name,
        body: release.body,
        publishedAt: release.publishedAt,
      }),
    );
    uploadObject({
      bucket: options.bucket,
      key: `${owner}/${repo}/releases.atom`,
      filePath: atomPath,
      cacheControl: POINTER_CACHE,
      dryRun: options.dryRun,
    });
    uploadObject({
      bucket: options.bucket,
      key: `${owner}/${repo}/releases/latest`,
      filePath: latestPath,
      cacheControl: POINTER_CACHE,
      dryRun: options.dryRun,
    });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  if (!options.dryRun && !options.skipVerify) {
    await verifyPublished({
      publicBaseUrl: options.publicBaseUrl,
      owner,
      repo,
      tag,
      version,
      manifestName,
    });
  }
  console.log("[publish-r2] done");
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((error) => {
    console.error(`[publish-r2] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
