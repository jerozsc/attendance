// Client-safe validation and timing rules. Shared by forms, server actions and tests.

export const OPTION_KEYS = ['A', 'B', 'C', 'D'] as const;
export type OptionKey = (typeof OPTION_KEYS)[number];

export const DURATION_PRESETS = [5, 10, 15, 20, 30, 60] as const;
export const REVIVE_PRESETS = [1, 2, 3, 4, 5] as const;
export const MIN_DURATION = 5;
export const MAX_DURATION = 120;
export const MIN_REVIVE_CARDS = 1;
export const MAX_REVIVE_CARDS = 100;
export const MAX_QUESTION_LENGTH = 2000;
export const MAX_OPTION_LENGTH = 500;
export const MAX_PRIZE_POOL = 1000000;

export interface DraftOption {
  key: OptionKey;
  text: string;
}

export interface QuestionDraft {
  content: string;
  options: DraftOption[];
  correctAnswer: OptionKey;
}

export interface QuestionInput {
  content: string;
  options: { key: OptionKey; text: string }[];
  correctAnswer: OptionKey;
}

export type DraftValidation = { ok: true; value: QuestionInput } | { ok: false; error: string };

export function emptyDraft(): QuestionDraft {
  return {
    content: '',
    options: [
      { key: 'A', text: '' },
      { key: 'B', text: '' },
      { key: 'C', text: '' },
      { key: 'D', text: '' },
    ],
    correctAnswer: 'A',
  };
}

export function isOptionKey(value: unknown): value is OptionKey {
  return typeof value === 'string' && (OPTION_KEYS as readonly string[]).includes(value);
}

/** Accepts untrusted input: the host form draft or an RPC-shaped payload. */
export function validateQuestionDraft(input: unknown): DraftValidation {
  if (!input || typeof input !== 'object') return { ok: false, error: '题目数据格式不正确' };
  const raw = input as Record<string, unknown>;
  const content = typeof raw.content === 'string' ? raw.content.trim() : '';
  if (!content) return { ok: false, error: '请输入题目内容' };
  if (content.length > MAX_QUESTION_LENGTH) return { ok: false, error: `题目内容不能超过 ${MAX_QUESTION_LENGTH} 字` };

  if (!Array.isArray(raw.options)) return { ok: false, error: '请填写选项' };

  const seen = new Set<string>();
  const options: QuestionInput['options'] = [];
  for (const item of raw.options) {
    if (!item || typeof item !== 'object') return { ok: false, error: '选项数据格式不正确' };
    const option = item as Record<string, unknown>;
    if (!isOptionKey(option.key)) return { ok: false, error: '选项编号只能为 A–D' };
    if (seen.has(option.key)) return { ok: false, error: '选项编号不能重复' };
    seen.add(option.key);
    if (typeof option.text !== 'string') return { ok: false, error: '选项内容格式不正确' };
    const text = option.text.trim();
    if (!text) continue;
    if (text.length > MAX_OPTION_LENGTH) return { ok: false, error: `每个选项最多 ${MAX_OPTION_LENGTH} 字` };
    options.push({ key: option.key, text });
  }

  if (options.length === 0) return { ok: false, error: '请至少填写一个选项' };
  if (!options.some((option) => option.key === raw.correctAnswer)) {
    return { ok: false, error: '正确答案必须是已填写的选项之一' };
  }

  return {
    ok: true,
    value: { content, options, correctAnswer: raw.correctAnswer as OptionKey },
  };
}

/** Trims and checks an integer from a number input. Returns null for invalid values. */
export function parseIntegerInRange(value: unknown, min: number, max: number): number | null {
  if (typeof value === 'string' && value.trim() === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

export interface ParticipantInfo {
  department: string;
  name: string;
  employee_no: string;
}

export function validateParticipantInfo(input: unknown): { ok: true; value: ParticipantInfo } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: '请填写完整信息' };
  const raw = input as Record<string, unknown>;
  const department = typeof raw.department === 'string' ? raw.department.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const employeeNo = typeof raw.employee_no === 'string' ? raw.employee_no.trim() : '';
  if (!department || !name || !employeeNo) return { ok: false, error: '请填写完整信息' };
  if (department.length > 80) return { ok: false, error: '部门最多 80 个字符' };
  if (name.length > 80) return { ok: false, error: '姓名最多 80 个字符' };
  if (employeeNo.length > 50) return { ok: false, error: '工号最多 50 个字符' };
  return { ok: true, value: { department, name, employee_no: employeeNo } };
}

/** Rounds up, matching the countdown shown in the original mini program. */
export function remainingSeconds(endTime: string | null | undefined, nowMs: number): number {
  if (!endTime) return 0;
  const end = Date.parse(endTime);
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, Math.ceil((end - nowMs) / 1000));
}

export function percentage(count: number, total: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((count / total) * 100)));
}

export function formatQuestionNumber(position: number): string {
  return String(Math.max(1, Math.trunc(position))).padStart(2, '0');
}

/** Returns a two-decimal string for a valid yuan amount (0–1,000,000, at most two decimals). */
export function parsePrizeAmount(value: unknown): string | null {
  let raw: string;
  if (typeof value === 'number' && Number.isFinite(value)) raw = String(value);
  else if (typeof value === 'string') raw = value.trim();
  else return null;

  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_PRIZE_POOL) return null;
  return amount.toFixed(2);
}

export function formatMoney(value: number | string): string {
  const amount = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(amount)) return '0';
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(amount);
}
