/**
 * 文件内查找的纯匹配逻辑：按行、大小写不敏感、不跨行。
 * 行号从 1 开始；column 是行内 0 起的字符偏移；length 是命中长度。
 */
export interface CodeFindMatch {
  line: number;
  column: number;
  length: number;
}

export function findCodeMatches(code: string, query: string): CodeFindMatch[] {
  if (!query) {
    return [];
  }

  const pattern = new RegExp(escapeRegExp(query), "gi");
  const matches: CodeFindMatch[] = [];
  const lines = code.split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) {
      continue;
    }
    for (const match of line.matchAll(pattern)) {
      if (match.index === undefined) {
        continue;
      }
      matches.push({ line: index + 1, column: match.index, length: match[0].length });
    }
  }
  return matches;
}

/** 把当前命中索引收敛到有效范围；无命中时返回 -1。 */
export function clampCodeFindActiveIndex(index: number, matchCount: number): number {
  if (matchCount <= 0) {
    return -1;
  }
  if (index < 0) {
    return 0;
  }
  return Math.min(index, matchCount - 1);
}

/** 上一个/下一个命中，首尾环绕；无命中时返回 -1。 */
export function moveCodeFindActiveIndex(
  index: number,
  matchCount: number,
  direction: "previous" | "next",
): number {
  if (matchCount <= 0) {
    return -1;
  }
  const base = index < 0 ? 0 : index;
  return direction === "next" ? (base + 1) % matchCount : (base - 1 + matchCount) % matchCount;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
