import { createHash } from "node:crypto";
import { join } from "node:path";

import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";

import { mergeGlobalMemoryFacts } from "./global-conflict.js";
import { parseGlobalFact, serializeGlobalFact } from "./global-fact.js";
import type { GlobalTombstone } from "./global-tombstone.js";
import { readGlobalTombstones, writeGlobalTombstone } from "./global-tombstone.js";
import { readGlobalMemoryFacts, rebuildGlobalMemoryIndex } from "./global-write.js";
import { redactSecrets } from "./secret-sanitizer.js";

export interface GlobalMemorySyncFact {
  name: string;
  content: string;
  hash: string;
}

export interface GlobalMemorySyncSnapshot {
  version: 1;
  machineId: string;
  facts: GlobalMemorySyncFact[];
  tombstones: GlobalTombstone[];
}

export async function buildGlobalMemorySyncSnapshot(input: {
  fileSystem: FileSystemPort;
  memoryRoot: string;
  rejectedRoot: string;
  machineId: string;
  trace?: TraceContext;
}): Promise<GlobalMemorySyncSnapshot> {
  const facts = await readGlobalMemoryFacts({
    fileSystem: input.fileSystem,
    rootDir: input.memoryRoot,
  });
  const syncFacts: GlobalMemorySyncFact[] = [];
  for (const fact of facts) {
    // 只同步 user + feedback；reference 留在本机。
    if (fact.type === "reference") continue;
    try {
      const read = await input.fileSystem.readTextFile({
        path: join(input.memoryRoot, `${fact.name}.md`),
        trace: input.trace,
      });
      // 同步前扫描：命中已知密钥 pattern 的事实不离开本机。
      if (redactSecrets(read.content).redacted) continue;
      syncFacts.push({
        name: fact.name,
        content: read.content,
        hash: createHash("sha256").update(read.content).digest("hex"),
      });
    } catch {
      // 单个事实读取失败不阻断其余快照。
    }
  }
  const tombstones = await readGlobalTombstones({
    fileSystem: input.fileSystem,
    rootDir: input.rejectedRoot,
  });
  return {
    version: 1,
    machineId: input.machineId,
    facts: syncFacts,
    tombstones,
  };
}

export async function applyGlobalMemorySyncSnapshot(input: {
  fileSystem: FileSystemPort;
  memoryRoot: string;
  rejectedRoot: string;
  snapshot: GlobalMemorySyncSnapshot;
  trace?: TraceContext;
}): Promise<void> {
  const localFacts = await readGlobalMemoryFacts({
    fileSystem: input.fileSystem,
    rootDir: input.memoryRoot,
  });
  const localByName = new Map(localFacts.map((fact) => [fact.name, fact]));
  const tombstones = await readGlobalTombstones({
    fileSystem: input.fileSystem,
    rootDir: input.rejectedRoot,
  });
  const tombstoneByName = new Map(tombstones.map((tombstone) => [tombstone.name, tombstone]));

  // 删除 vs 更新：较新的 tombstone 胜出；本地更新比 tombstone 新时保留本地。
  for (const tombstone of input.snapshot.tombstones) {
    const local = localByName.get(tombstone.name);
    if (local && Date.parse(local.modifiedAt) > Date.parse(tombstone.deletedAt)) {
      continue;
    }
    await writeGlobalTombstone({
      fileSystem: input.fileSystem,
      rootDir: input.rejectedRoot,
      tombstone,
      trace: input.trace,
    });
    await input.fileSystem.removeFile({
      path: join(input.memoryRoot, `${tombstone.name}.md`),
      missingOk: true,
      trace: input.trace,
    });
    localByName.delete(tombstone.name);
    tombstoneByName.set(tombstone.name, tombstone);
  }

  for (const incoming of input.snapshot.facts) {
    const parsed = parseGlobalFact(incoming.content);
    // 只接受 user + feedback；reference 不参与远程同步。
    if (!parsed || parsed.type === "reference") continue;
    // 已删除的事实不能被旧快照重新写回。
    if (tombstoneByName.has(parsed.name)) continue;
    const merged = mergeGlobalMemoryFacts(localByName.get(parsed.name), parsed);
    if (!merged) continue;
    await input.fileSystem.writeTextFile({
      path: join(input.memoryRoot, `${merged.fact.name}.md`),
      content: serializeGlobalFact(merged.fact),
      createParents: true,
      atomic: true,
      trace: input.trace,
    });
    localByName.set(merged.fact.name, merged.fact);
  }

  await rebuildGlobalMemoryIndex({
    fileSystem: input.fileSystem,
    rootDir: input.memoryRoot,
    trace: input.trace,
  });
}
