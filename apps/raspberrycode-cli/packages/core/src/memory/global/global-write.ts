import { join } from "node:path";

import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";

import { buildGlobalMemoryIndex } from "./global-index.js";
import {
  parseGlobalFact,
  serializeGlobalFact,
  type GlobalMemoryFact,
} from "./global-fact.js";
import { redactSecrets } from "./secret-sanitizer.js";

export async function readGlobalMemoryFacts(input: {
  fileSystem: FileSystemPort;
  rootDir: string;
  signal?: AbortSignal;
}): Promise<GlobalMemoryFact[]> {
  let entries;
  try {
    entries = await input.fileSystem.listDirectory(
      { path: input.rootDir },
      { signal: input.signal },
    );
  } catch {
    return [];
  }

  const settled = await Promise.allSettled(
    entries.entries
      .filter(
        (entry) =>
          entry.kind === "file" &&
          entry.name.endsWith(".md") &&
          entry.name !== "MEMORY.md",
      )
      .map(async (entry) => {
        const read = await input.fileSystem.readTextFile(
          { path: entry.path },
          { signal: input.signal },
        );
        return parseGlobalFact(read.content);
      }),
  );

  return settled.flatMap((result) =>
    result.status === "fulfilled" && result.value ? [result.value] : [],
  );
}

export async function rebuildGlobalMemoryIndex(input: {
  fileSystem: FileSystemPort;
  rootDir: string;
  trace?: TraceContext;
}): Promise<string> {
  const facts = await readGlobalMemoryFacts({
    fileSystem: input.fileSystem,
    rootDir: input.rootDir,
  });
  const index = buildGlobalMemoryIndex(facts);
  await input.fileSystem.writeTextFile({
    path: join(input.rootDir, "MEMORY.md"),
    content: index ? `${index}\n` : "",
    createParents: true,
    atomic: true,
    trace: input.trace,
  });
  return index;
}

export async function writeExplicitGlobalFact(input: {
  fileSystem: FileSystemPort;
  rootDir: string;
  fact: GlobalMemoryFact;
  trace?: TraceContext;
}): Promise<string> {
  const sanitizedBody = redactSecrets(input.fact.body).text;
  const sanitizedDescription = redactSecrets(input.fact.description).text;
  const fact: GlobalMemoryFact = {
    ...input.fact,
    body: sanitizedBody,
    description: sanitizedDescription,
  };
  const filePath = join(input.rootDir, `${fact.name}.md`);
  await input.fileSystem.writeTextFile({
    path: filePath,
    content: serializeGlobalFact(fact),
    createParents: true,
    atomic: true,
    trace: input.trace,
  });
  await rebuildGlobalMemoryIndex({
    fileSystem: input.fileSystem,
    rootDir: input.rootDir,
    trace: input.trace,
  });
  return filePath;
}
