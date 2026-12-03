import { formatMemoryIndexContentWithLimits } from "../index-content.js";
import type { GlobalMemoryFact } from "./global-fact.js";
import { isGlobalMemoryStale } from "./global-stale.js";

const GLOBAL_USER_FEEDBACK_LINE_LIMIT = 100;
const GLOBAL_USER_FEEDBACK_CHARACTER_LIMIT = 10 * 1024;
const GLOBAL_REFERENCE_LINE_LIMIT = 50;
const GLOBAL_REFERENCE_CHARACTER_LIMIT = 5 * 1024;

export function buildGlobalMemoryIndex(
  facts: readonly GlobalMemoryFact[],
  nowMs: number = Date.now(),
): string {
  const visibleFacts = facts.filter(
    (fact) => fact.type !== "reference" || !isGlobalMemoryStale(fact, nowMs),
  );
  const userFeedback = visibleFacts
    .filter((fact) => fact.type !== "reference")
    .sort(compareFacts)
    .map((fact) => formatFactLine(fact, nowMs))
    .join("\n");
  const references = visibleFacts
    .filter((fact) => fact.type === "reference")
    .sort(compareFacts)
    .map((fact) => formatFactLine(fact, nowMs))
    .join("\n");

  const sections: string[] = [];
  if (userFeedback) {
    sections.push(
      "## User & Feedback",
      formatMemoryIndexContentWithLimits(userFeedback, {
        lineLimit: GLOBAL_USER_FEEDBACK_LINE_LIMIT,
        characterLimit: GLOBAL_USER_FEEDBACK_CHARACTER_LIMIT,
      }),
    );
  }
  if (references) {
    sections.push(
      "## References",
      formatMemoryIndexContentWithLimits(references, {
        lineLimit: GLOBAL_REFERENCE_LINE_LIMIT,
        characterLimit: GLOBAL_REFERENCE_CHARACTER_LIMIT,
      }),
    );
  }
  return sections.join("\n\n");
}

function formatFactLine(fact: GlobalMemoryFact, nowMs: number): string {
  const title = fact.name
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  const stale = isGlobalMemoryStale(fact, nowMs)
    ? ` [stale: last verified ${fact.lastVerifiedAt}]`
    : "";
  return `- [${title}](${fact.name}.md) — ${fact.description}${stale}`;
}

function compareFacts(left: GlobalMemoryFact, right: GlobalMemoryFact): number {
  return left.name.localeCompare(right.name, "en");
}
