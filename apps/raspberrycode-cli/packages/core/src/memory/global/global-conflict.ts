import type { GlobalMemoryFact } from "./global-fact.js";

export interface GlobalMemoryConflict {
  name: string;
  local: GlobalMemoryFact;
  remote: GlobalMemoryFact;
  reason: "both-explicit" | "both-non-explicit";
}

export interface GlobalMemoryMergeResult {
  fact: GlobalMemoryFact;
  conflict?: GlobalMemoryConflict;
}

export function mergeGlobalMemoryFacts(
  local: GlobalMemoryFact | undefined,
  remote: GlobalMemoryFact | undefined,
): GlobalMemoryMergeResult | undefined {
  if (!local && !remote) return undefined;
  if (!local) return { fact: remote! };
  if (!remote) return { fact: local };

  if (sameFactContent(local, remote)) {
    return { fact: newerFact(local, remote) };
  }
  if (local.explicit !== remote.explicit) {
    return { fact: local.explicit ? local : remote };
  }
  if (local.explicit && remote.explicit) {
    return {
      fact: newerFact(local, remote),
      conflict: { name: local.name, local, remote, reason: "both-explicit" },
    };
  }
  return {
    fact: newerFact(local, remote),
    conflict: { name: local.name, local, remote, reason: "both-non-explicit" },
  };
}

function sameFactContent(left: GlobalMemoryFact, right: GlobalMemoryFact): boolean {
  return (
    left.type === right.type &&
    left.description === right.description &&
    left.body === right.body &&
    left.referenceKind === right.referenceKind
  );
}

function newerFact(left: GlobalMemoryFact, right: GlobalMemoryFact): GlobalMemoryFact {
  const leftTime = Date.parse(left.modifiedAt);
  const rightTime = Date.parse(right.modifiedAt);
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
    return leftTime > rightTime ? left : right;
  }
  return left.lastVerifiedAt >= right.lastVerifiedAt ? left : right;
}
