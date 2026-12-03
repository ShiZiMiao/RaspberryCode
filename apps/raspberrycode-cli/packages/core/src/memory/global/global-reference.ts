import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";

import { writeGlobalCandidatesFromProjectMemory } from "./global-candidates.js";
import type { GlobalMemoryFact } from "./global-fact.js";

export function isGlobalReferencePromotable(input: {
  fact: Pick<GlobalMemoryFact, "type" | "referenceKind" | "explicit">;
  distinctProjects: number;
  confirmed: boolean;
}): boolean {
  if (input.fact.type !== "reference") return false;
  if (input.fact.referenceKind !== "tool") return false;
  if (input.fact.explicit) return true;
  return input.distinctProjects >= 2 && input.confirmed;
}

export async function writeGlobalReferenceCandidatesFromProjectMemory(input: {
  fileSystem: FileSystemPort;
  projectMemoryRoot: string;
  candidatesRoot: string;
  projectKey: string;
  sessionId: string;
  observedAt: string;
  sinceMs?: number;
  trace?: TraceContext;
}): Promise<string[]> {
  return writeGlobalCandidatesFromProjectMemory({
    ...input,
    types: ["reference"],
    referenceKind: "tool",
  });
}
