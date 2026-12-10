import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gte } from "semver";
import { parse, parseDocument, stringify } from "yaml";

// electron-updater 比较 os.release()；macOS 13 对应 Darwin 22，不能填营销版本 13。
const MINIMUM_DARWIN_VERSION = "22.0.0";

export async function stampMacosUpdateManifests({ outputDir, platform }) {
  if (platform !== "mac") return;
  const entries = await readdir(outputDir, { withFileTypes: true });
  for (const entry of entries) {
    // 仅匹配 -mac.yml 会漏掉架构后缀和 .yaml，导致 CI 收集后丢失系统下限；仍限定 macOS 清单，避免改写其他平台。
    if (!entry.isFile() || !/-mac(?:-(?:arm64|x64))?\.ya?ml$/.test(entry.name)) continue;
    const file = join(outputDir, entry.name);
    const document = parseDocument(await readFile(file, "utf8"));
    if (document.errors.length > 0) throw document.errors[0];
    if (typeof document.get("version") !== "string") continue;
    const current = document.get("minimumSystemVersion");
    if (typeof current === "string" && gte(current, MINIMUM_DARWIN_VERSION)) continue;
    document.set("minimumSystemVersion", MINIMUM_DARWIN_VERSION);
    await writeFile(file, document.toString(), "utf8");
  }
}

/**
 * 合并 x64 / arm64 两次 macOS 构建各自生成的 latest-mac.yml。
 *
 * electron-updater 的 MacUpdater 只读取一份 latest-mac.yml，再按文件名里的 arm64
 * 过滤 files；两个架构分开构建时若各自上传同名清单，后上传的会覆盖先上传的，
 * 导致另一架构永远收不到更新。这里把两份 files 合并成一份，保留两个 zip。
 */
export function mergeMacosUpdateManifests(manifests) {
  const [first, ...rest] = manifests;
  if (!first) throw new Error("至少需要一个 latest-mac.yml");
  const version = first.version;
  for (const manifest of rest) {
    if (manifest.version !== version) {
      throw new Error(`latest-mac.yml 版本不一致: ${version} vs ${manifest.version}`);
    }
  }

  const files = [];
  const seen = new Set();
  for (const manifest of manifests) {
    for (const file of manifest.files ?? []) {
      const key = file.url ?? file.path;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      files.push(file);
    }
  }
  if (files.length === 0) throw new Error("latest-mac.yml 缺少 files");

  return {
    ...first,
    files,
    releaseDate: new Date().toISOString(),
  };
}

async function runMergeCli(args) {
  const [x64Path, arm64Path, outputPath] = args;
  if (!x64Path || !arm64Path || !outputPath) {
    throw new Error(
      "用法: node macos-update-manifest.mjs --merge <x64 latest-mac.yml> <arm64 latest-mac.yml> <输出路径>",
    );
  }
  const merged = mergeMacosUpdateManifests([
    parse(await readFile(x64Path, "utf8")),
    parse(await readFile(arm64Path, "utf8")),
  ]);
  await writeFile(outputPath, stringify(merged), "utf8");
  console.log(
    `[macos-update-manifest] merged ${outputPath}: ${merged.files.map((file) => file.url).join(", ")}`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--merge") {
    await runMergeCli(args.slice(1));
  } else {
    console.error("用法: node macos-update-manifest.mjs --merge <x64> <arm64> <输出路径>");
    process.exit(1);
  }
}
