// 输入预测 sidecar（手机远控 ghost hint）：按会话近期上下文 + 可选草稿生成候选，
// 供 v4 只读查询 v4/conversation/inputPrediction 使用。规格见
// docs/web-remote-control/mobile-input-prediction.md。
//
// 本文件只放提示词、纯函数和一个编排壳；模型执行面由调用方注入
// （bootstrap 经 app.generateWorkspaceText，querySource=input_prediction），单测不依赖 runtime。
import {
  INPUT_PREDICTION_MAX_CANDIDATES,
  INPUT_PREDICTION_MAX_TEXT_CHARS,
} from "@raspberrycode/shared/raspberrycode-protocol-v4";

export const INPUT_PREDICTION_QUERY_SOURCE = "input_prediction";

/** CLI 侧单次模型调用上限。ghost hint 迟到就没有价值，所以比通用辅助生成的 60s 短。 */
export const INPUT_PREDICTION_MODEL_TIMEOUT_MS = 20_000;
/** 上下文组装：最近 8 轮；用户/助手保留头尾，最近 2 轮附带工具摘要。 */
export const INPUT_PREDICTION_CONTEXT_TURNS = 8;
export const INPUT_PREDICTION_USER_MAX_CHARS = 1_200;
export const INPUT_PREDICTION_ASSISTANT_MAX_CHARS = 1_200;
export const INPUT_PREDICTION_ASSISTANT_HEAD_CHARS = 300;
export const INPUT_PREDICTION_TOOL_NOTES_MAX = 6;
export const INPUT_PREDICTION_TOOL_NOTE_MAX_CHARS = 120;
export const INPUT_PREDICTION_TOOL_NOTES_TURNS = 2;
/** 上下文总预算（字符），从最新轮向最旧轮累加，最新轮必须保留。 */
export const INPUT_PREDICTION_CONTEXT_MAX_CHARS = 8_000;
/** 预测是短 JSON 输出，收紧预算降低延迟与成本。 */
export const INPUT_PREDICTION_MAX_OUTPUT_TOKENS = 512;
/**
 * 决策门槛：top 候选 confidence ≥ 0.60 才展示（宁缺毋滥）。
 * 2026-11-26 手工验收：真实模型（DeepSeek-V4.1-Flash-1017）对清晰模式的 top 置信度约 0.62，
 * 原 0.80 门槛会让桌面下一步输入建议几乎不出现；0.60 仍能过滤 0.35 这类模糊预测。
 */
export const INPUT_PREDICTION_CONFIDENCE_THRESHOLD = 0.6;
/** 草稿为空时预测「下一条输入」，至少要有 2 轮真实用户输入。 */
export const INPUT_PREDICTION_NEXT_INPUT_MIN_TURNS = 2;
/** 草稿非空时预测续写，至少要有 1 轮真实用户输入。 */
export const INPUT_PREDICTION_DRAFT_MIN_TURNS = 1;
/** 去重时只看最近 2 条真实用户输入：用户刚发过的不再预测。 */
const RECENT_USER_INPUT_DEDUPE_COUNT = 2;

export interface InputPredictionTurnContext {
  /** 真实用户输入全文。 */
  userText: string;
  /** 本轮助手最终回复；没有回复为 null。 */
  assistantText: string | null;
  /** 本轮工具调用/文件变更摘要；只含名称、状态、标题/错误首行，不含完整输出。 */
  toolNotes?: readonly string[];
}

export interface InputPredictionCandidate {
  text: string;
  confidence: number;
}

export interface InputPredictionOutcome {
  decision: "show" | "suppress_below_threshold" | "suppress_no_context";
  candidates: InputPredictionCandidate[];
  topConfidence: number;
}

export type InputPredictionModelMessage = { role: "system" | "user"; content: string };

export type InputPredictionModelCall = (
  messages: InputPredictionModelMessage[],
  options: { abortSignal: AbortSignal; querySource: string },
) => Promise<{ text: string }>;

const OUTPUT_FORMAT_RULE = `- 只输出一个 JSON 对象，不要 markdown 代码块，不要任何多余文字：
{"candidates":[{"text":"...","confidence":0.0}]}`;

const CONFIDENCE_RULE = `- confidence 校准：0.8–1.0 表示你认为用户大概率会原样发送这条；0.6–0.79 表示很可能但措辞或选择可能不同；0.4–0.59 表示有可能但把握不大；低于 0.4 不要输出。不要为了凑满 3 条而抬高分数。`;

// 草稿为空：预测下一条完整输入。
const NEXT_INPUT_SYSTEM_PROMPT = `你是 coding agent 的下一步输入预测器。根据下面的对话上下文，预测用户在看到最后一条助手回复后最可能发送的下一条输入。

这是预测任务，不是对话。绝不要回答、执行或延续对话内容；只输出预测结果。

判断顺序：
1. 先看最后一条助手回复的结尾：是否提出问题、给出选项、说明未完成步骤、报告失败/测试结果，或宣布任务完成。
2. 再看最近一轮的工具活动：哪些命令、测试、编辑已经做过；不要建议用户重复已经完成的事。
3. 最后看用户最近几轮的目标、语言和表达习惯。

候选规则：
- 输出 1 到 3 个候选，按用户真的会发送的概率从高到低排列；宁缺毋滥。
- 如果只有一个候选有把握，就只输出一个；如果没有值得预测的，输出 {"candidates":[]}。
- 每个候选必须是用户视角的一句自然输入（追问、指令、确认、选择、纠正等），单行，不超过 ${INPUT_PREDICTION_MAX_TEXT_CHARS} 个字，语言与用户一致。
- 必须锚定上下文中的具体内容（文件、命令、测试结果、错误、待确认问题、下一步计划）；不要编造上下文中不存在的文件、命令或结果。
- 不要输出助手口吻（如“我来…”“已为你…”“建议你…”），不要解释，不要 markdown。
- 不要重复用户最近已经发过的内容；不要输出“继续”“好的”“谢谢”这类空泛候选，除非助手明确停在等待确认或继续的位置。
- 多个候选必须代表不同的下一步意图（例如：验证结果、修复失败、继续未完成步骤、补充约束、停止/回退），不要只是换一种说法。
- 如果助手在结尾提问或给出选项，优先预测用户对问题的直接回答或选择。
- 如果助手完成了任务，优先预测验证、提交或下一步；如果助手失败或部分完成，优先预测重试、修复或缩小范围。
${CONFIDENCE_RULE}
${OUTPUT_FORMAT_RULE}`;

// 草稿非空：预测草稿后面要接上的部分。
const DRAFT_SYSTEM_PROMPT = `你是 coding agent 的输入补全器。根据下面的对话上下文和用户正在输入的草稿，预测用户接下来要在草稿后面接着写的内容。

这是补全任务，不是对话。绝不要回答、执行或延续对话内容；只输出补全结果。

规则：
- 输出 1 到 3 个候选，按用户真的会这样续写的概率从高到低排列；宁缺毋滥。
- 如果只有一个候选有把握，就只输出一个；如果没有值得预测的，输出 {"candidates":[]}。
- text 只写接在草稿末尾之后的新内容，不要重复草稿本身；单行，不超过 ${INPUT_PREDICTION_MAX_TEXT_CHARS} 个字，语言与草稿一致。
- 如果草稿末尾是半个词，text 从这个词剩下的部分开始写。
- 必须结合最近一轮的工具活动和助手回复结尾；不要建议用户重复已经完成的事。
- 不要输出助手口吻，不要解释，不要 markdown。
${CONFIDENCE_RULE}
${OUTPUT_FORMAT_RULE}`;

/** 草稿归一：纯空白视为无草稿。 */
export function normalizeInputPredictionDraft(draft: string | undefined): string {
  return draft && draft.trim().length > 0 ? draft : "";
}

/** 当前模式需要的最少真实用户输入轮数。 */
export function inputPredictionMinTurns(draft: string): number {
  return draft.length > 0 ? INPUT_PREDICTION_DRAFT_MIN_TURNS : INPUT_PREDICTION_NEXT_INPUT_MIN_TURNS;
}

/** 组装上下文：最近 N 轮，保留头尾与最近工具摘要；预算从最新轮向最旧轮累加。 */
export function buildInputPredictionContext(
  turns: readonly InputPredictionTurnContext[],
  options?: { maxTurns?: number; assistantMaxChars?: number; totalMaxChars?: number },
): string {
  const maxTurns = options?.maxTurns ?? INPUT_PREDICTION_CONTEXT_TURNS;
  const assistantMaxChars = options?.assistantMaxChars ?? INPUT_PREDICTION_ASSISTANT_MAX_CHARS;
  const totalMaxChars = options?.totalMaxChars ?? INPUT_PREDICTION_CONTEXT_MAX_CHARS;
  const selected = turns.slice(-maxTurns);
  if (selected.length === 0) return "";

  const blocks: string[] = [];
  let used = 0;
  for (let index = selected.length - 1; index >= 0; index -= 1) {
    const includeToolNotes = selected.length - 1 - index < INPUT_PREDICTION_TOOL_NOTES_TURNS;
    const block = buildTurnBlock(
      selected[index]!,
      index,
      selected.length,
      includeToolNotes,
      assistantMaxChars,
    );
    const separator = blocks.length > 0 ? 2 : 0;
    if (blocks.length > 0 && used + separator + block.length > totalMaxChars) break;
    if (blocks.length === 0 && block.length > totalMaxChars) {
      // 最新轮自身超预算：优先保留用户文本与助手尾部，再压缩工具摘要/助手头部。
      const compressed = buildCompressedLatestBlock(selected[index]!, totalMaxChars);
      blocks.push(compressed);
      used = compressed.length;
      break;
    }
    blocks.push(block);
    used += separator + block.length;
  }
  return blocks.reverse().join("\n\n");
}

function buildTurnBlock(
  turn: InputPredictionTurnContext,
  index: number,
  total: number,
  includeToolNotes: boolean,
  assistantMaxChars: number,
): string {
  const label = index === total - 1 ? "【最近一轮】" : `【第 ${index + 1} 轮】`;
  const user = truncateHeadTail(turn.userText, INPUT_PREDICTION_USER_MAX_CHARS, 400);
  const assistantRaw = turn.assistantText ?? "";
  const assistant =
    assistantRaw.trim().length > 0
      ? truncateHeadTail(
          assistantRaw,
          assistantMaxChars,
          Math.min(INPUT_PREDICTION_ASSISTANT_HEAD_CHARS, Math.floor(assistantMaxChars / 3)),
        )
      : "（无回复）";
  const lines = [label, `用户：${user}`, `助手：${assistant}`];
  if (includeToolNotes) {
    const notes = formatToolNotes(turn.toolNotes);
    if (notes) lines.push(`工具：${notes}`);
  }
  return lines.join("\n");
}

function buildCompressedLatestBlock(turn: InputPredictionTurnContext, maxChars: number): string {
  const userBudget = Math.min(
    INPUT_PREDICTION_USER_MAX_CHARS,
    Math.max(80, Math.floor(maxChars * 0.35)),
  );
  const user = truncateHeadTail(turn.userText, userBudget, Math.floor(userBudget / 3));
  const notes = formatToolNotes(turn.toolNotes?.slice(0, 3));
  const lines = ["【最近一轮】", `用户：${user}`];
  if (notes) lines.push(`工具：${notes}`);
  const prefix = `${lines.join("\n")}\n助手：`;
  const remaining = Math.max(0, maxChars - prefix.length);
  const assistantRaw = turn.assistantText?.trim() ? turn.assistantText : "（无回复）";
  const assistant =
    remaining > 0
      ? truncateHeadTail(
          assistantRaw,
          remaining,
          Math.min(INPUT_PREDICTION_ASSISTANT_HEAD_CHARS, Math.floor(remaining / 3)),
        )
      : "";
  return `${prefix}${assistant}`.slice(0, maxChars);
}

function truncateHeadTail(text: string, maxChars: number, headChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return text.slice(0, Math.max(0, maxChars));
  const head = Math.min(headChars, maxChars - 1);
  const tail = maxChars - head - 1;
  return `${text.slice(0, head)}…${tail > 0 ? text.slice(-tail) : ""}`;
}

function formatToolNotes(notes: readonly string[] | undefined): string {
  if (!notes || notes.length === 0) return "";
  return notes
    .slice(0, INPUT_PREDICTION_TOOL_NOTES_MAX)
    .map((note) => truncateText(note, INPUT_PREDICTION_TOOL_NOTE_MAX_CHARS))
    .join("；");
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1))}…`;
}

/** 模型输入：system 提示词 + user 上下文（草稿模式附上草稿）。 */
export function buildInputPredictionMessages(
  turns: readonly InputPredictionTurnContext[],
  draft: string,
): InputPredictionModelMessage[] {
  const context = buildInputPredictionContext(turns);
  if (draft.length === 0) {
    return [
      { role: "system", content: NEXT_INPUT_SYSTEM_PROMPT },
      { role: "user", content: context },
    ];
  }
  return [
    { role: "system", content: DRAFT_SYSTEM_PROMPT },
    { role: "user", content: `${context}\n\n【用户正在输入的草稿】\n${draft}` },
  ];
}

/** JSON 清洗容错：剥 think 段、code fence、尾逗号、前后说明文字。 */
export function parseInputPredictionResponse(raw: string): InputPredictionCandidate[] | null {
  const withoutThinking = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const parsed = tryParseCandidates(withoutThinking) ?? tryParseCandidates(stripJsonArtifacts(withoutThinking));
  if (!parsed) return null;
  const cleaned = parsed.filter(
    (candidate) => candidate.text.length > 0 && Number.isFinite(candidate.confidence),
  );
  return cleaned.length > 0 ? cleaned : null;
}

function tryParseCandidates(text: string): InputPredictionCandidate[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const candidates = (parsed as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return null;
  const result: InputPredictionCandidate[] = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const { text, confidence } = candidate as { text?: unknown; confidence?: unknown };
    if (typeof text === "string" && typeof confidence === "number") {
      result.push({ text, confidence });
    }
  }
  return result;
}

function stripJsonArtifacts(text: string): string {
  const fenced = text.match(/^```[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i);
  let candidate = (fenced?.[1] ?? text).trim().replace(/,\s*([}\]])/g, "$1");
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first >= 0 && last > first) candidate = candidate.slice(first, last + 1);
  return candidate;
}

/**
 * 把模型给的候选收敛成「接在草稿后面的文本」：
 * - 单行化；
 * - 无草稿时去掉列表标记/包裹引号；
 * - 模型重复了草稿时剥掉草稿前缀；
 * - 无草稿时两端 trim，有草稿时只 trim 末尾（续写开头的空格有意义），
 *   但草稿以空白结尾时续写不再以空白开头；
 * - 截断到上限：线格式按 UTF-16 长度计（zod .max），截断时不劈开代理对。
 */
export function toInputPredictionSuffix(rawText: string, draft: string): string {
  let text = rawText.replace(/[\r\n]+/g, " ");
  if (draft.length === 0) {
    text = stripCandidateDecorations(text).trim();
  } else {
    const trimmedDraft = draft.trimEnd();
    if (text.startsWith(draft)) text = text.slice(draft.length);
    else if (trimmedDraft.length > 0 && text.startsWith(trimmedDraft)) {
      text = text.slice(trimmedDraft.length);
    }
    text = text.trimEnd();
    if (/\s$/.test(draft)) text = text.trimStart();
  }
  if (text.length <= INPUT_PREDICTION_MAX_TEXT_CHARS) return text;
  let bounded = "";
  for (const codePoint of text) {
    if (bounded.length + codePoint.length > INPUT_PREDICTION_MAX_TEXT_CHARS) break;
    bounded += codePoint;
  }
  return bounded.trimEnd();
}

function stripCandidateDecorations(text: string): string {
  let result = text.trim();
  result = result.replace(/^\s*(?:[-*•]|\d+[.)、])\s+/, "");
  const quotePairs: ReadonlyArray<readonly [string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ["“", "”"],
    ["‘", "’"],
    ["「", "」"],
    ["『", "』"],
  ];
  for (const [open, close] of quotePairs) {
    if (result.length >= open.length + close.length && result.startsWith(open) && result.endsWith(close)) {
      result = result.slice(open.length, result.length - close.length).trim();
      break;
    }
  }
  return result;
}

/**
 * 后过滤 + 决策：
 * - 轮数不够 → suppress_no_context；
 * - 收敛为续写文本，空白/无意义文本丢弃；
 * - 与最近 2 条真实用户输入相同（按完整文本，大小写/空白/标点不敏感）丢弃；
 * - 候选间同文本只留置信度高者；
 * - 按置信度降序，逐条过滤掉低于门槛的候选，再取前 3；
 * - 过滤后仍有候选 → show，否则 suppress_below_threshold。
 */
export function decideInputPrediction(input: {
  rawCandidates: readonly InputPredictionCandidate[];
  draft: string;
  recentUserInputs: readonly string[];
  turnCount: number;
  threshold?: number;
}): InputPredictionOutcome {
  const { draft } = input;
  if (input.turnCount < inputPredictionMinTurns(draft)) {
    return { decision: "suppress_no_context", candidates: [], topConfidence: 0 };
  }
  const threshold = input.threshold ?? INPUT_PREDICTION_CONFIDENCE_THRESHOLD;
  const recent = new Set(
    input.recentUserInputs.slice(-RECENT_USER_INPUT_DEDUPE_COUNT).map(normalizeForDedupe),
  );
  const byKey = new Map<string, InputPredictionCandidate>();
  for (const candidate of input.rawCandidates) {
    const confidence = Math.min(1, Math.max(0, candidate.confidence));
    const text = toInputPredictionSuffix(candidate.text, draft);
    if (text.trim().length === 0 || isNoSuggestionText(text)) continue;
    const key = normalizeForDedupe(draft + text);
    if (recent.has(key)) continue;
    const existing = byKey.get(key);
    if (!existing || existing.confidence < confidence) byKey.set(key, { text, confidence });
  }
  const ranked = Array.from(byKey.values()).sort((a, b) => b.confidence - a.confidence);
  const topConfidence = ranked[0]?.confidence ?? 0;
  // 逐条过滤：低于门槛的候选即使 top 达标也不展示（宁缺毋滥）。
  const candidates = ranked
    .filter((candidate) => candidate.confidence >= threshold)
    .slice(0, INPUT_PREDICTION_MAX_CANDIDATES);
  return {
    decision: candidates.length > 0 ? "show" : "suppress_below_threshold",
    candidates,
    topConfidence,
  };
}

const NO_SUGGESTION_TEXTS = new Set([
  "none",
  "null",
  "nil",
  "n/a",
  "无",
  "没有",
  "暂无",
  "（无）",
  "(无)",
]);

function isNoSuggestionText(text: string): boolean {
  return NO_SUGGESTION_TEXTS.has(text.trim().toLowerCase());
}

/** 去重归一：小写 + 去掉全部空白与标点。 */
function normalizeForDedupe(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}]/gu, "");
}

/**
 * 编排壳：一次辅助模型调用。超时与外部取消合并成一个 signal；
 * 即使模型执行面没有及时响应 signal，也在 signal 触发时立即放弃等待。
 * 失败向上抛，由调用方决定降级（这里不吞错）。
 */
export async function generateInputPredictionCandidates(input: {
  turns: readonly InputPredictionTurnContext[];
  draft: string;
  callModel: InputPredictionModelCall;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
}): Promise<InputPredictionCandidate[] | null> {
  const timeoutSignal = AbortSignal.timeout(input.timeoutMs ?? INPUT_PREDICTION_MODEL_TIMEOUT_MS);
  const abortSignal = input.abortSignal
    ? AbortSignal.any([input.abortSignal, timeoutSignal])
    : timeoutSignal;
  const result = await raceAbort(
    input.callModel(buildInputPredictionMessages(input.turns, input.draft), {
      abortSignal,
      querySource: INPUT_PREDICTION_QUERY_SOURCE,
    }),
    abortSignal,
  );
  return parseInputPredictionResponse(result.text);
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
