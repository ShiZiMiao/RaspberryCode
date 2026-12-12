/**
 * Markdown 可视化编辑使用的 Lexical transformer 集合。
 * 默认 transformer 覆盖标题、列表、引用、代码块、链接和行内格式；
 * GFM 表格由本文件的自定义 multiline transformer 负责导入/导出。
 */
import {
  CHECK_LIST,
  CODE,
  HEADING,
  LINK,
  ORDERED_LIST,
  QUOTE,
  TEXT_FORMAT_TRANSFORMERS,
  UNORDERED_LIST,
  type MultilineElementTransformer,
  type Transformer,
} from "@lexical/markdown";
import {
  $createTableCellNode,
  $createTableNode,
  $createTableRowNode,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  TableCellHeaderStates,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  type ElementNode,
  type LexicalNode,
} from "lexical";

const TABLE_ROW_REGEX = /^\s*\|(.+)\|\s*$/;
const TABLE_SEPARATOR_REGEX = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function createTableCell(text: string, header: boolean) {
  const cell = $createTableCellNode(
    header ? TableCellHeaderStates.ROW : TableCellHeaderStates.NO_STATUS,
  );
  cell.append($createParagraphNode().append($createTextNode(text)));
  return cell;
}

/**
 * GFM 表格：导入时从表头行开始扫描到第一行非表格内容；
 * 导出时按首行单元格数补齐分隔行，保证 Markdown 结构稳定。
 */
const TABLE: MultilineElementTransformer = {
  type: "multiline-element",
  dependencies: [],
  regExpStart: TABLE_ROW_REGEX,
  handleImportAfterStartMatch: ({ lines, rootNode, startLineIndex }) => {
    const headerLine = lines[startLineIndex];
    const separatorLine = lines[startLineIndex + 1];
    if (!headerLine || !separatorLine || !TABLE_SEPARATOR_REGEX.test(separatorLine)) {
      // 返回 null 表示不是表格，交给后续 transformer；返回 undefined 会走默认的“吞到文末”逻辑。
      return null;
    }
    const headerCells = splitTableRow(headerLine);
    const bodyRows: string[][] = [];
    let lineIndex = startLineIndex + 2;
    while (lineIndex < lines.length && TABLE_ROW_REGEX.test(lines[lineIndex] ?? "")) {
      bodyRows.push(splitTableRow(lines[lineIndex] ?? ""));
      lineIndex += 1;
    }
    const table = $createTableNode();
    const headerRow = $createTableRowNode();
    for (const cell of headerCells) {
      headerRow.append(createTableCell(cell, true));
    }
    table.append(headerRow);
    for (const row of bodyRows) {
      const rowNode = $createTableRowNode();
      for (const cell of row) {
        rowNode.append(createTableCell(cell, false));
      }
      table.append(rowNode);
    }
    rootNode.append(table);
    return [true, lineIndex - 1];
  },
  replace: () => {
    // 表格只在导入时转换；输入 `|` 不触发快捷转换，避免误伤普通文本。
  },
  export: (node: LexicalNode, traverseChildren: (node: ElementNode) => string) => {
    if (!$isTableNode(node)) {
      return null;
    }
    const rows = node.getChildren().filter($isTableRowNode);
    if (rows.length === 0) {
      return null;
    }
    const lines = rows.map((row) => {
      const cells = row
        .getChildren()
        .filter($isTableCellNode)
        .map((cell) => traverseChildren(cell).replace(/\s*\n+\s*/g, " ").trim());
      return `| ${cells.join(" | ")} |`;
    });
    const columnCount = rows[0]!.getChildren().filter($isTableCellNode).length;
    const separator = `| ${Array.from({ length: columnCount }, () => "---").join(" | ")} |`;
    return [lines[0], separator, ...lines.slice(1)].join("\n");
  },
};

export const MARKDOWN_TRANSFORMERS: Transformer[] = [
  HEADING,
  QUOTE,
  CODE,
  UNORDERED_LIST,
  ORDERED_LIST,
  CHECK_LIST,
  LINK,
  TABLE,
  ...TEXT_FORMAT_TRANSFORMERS,
];
