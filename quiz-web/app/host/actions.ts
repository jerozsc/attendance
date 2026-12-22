'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import * as admin from '@/lib/admin';
import { getHostSession, HOST_COOKIE } from '@/lib/admin-auth';
import { friendlyMessage } from '@/lib/errors';
import {
  MAX_DURATION,
  MAX_REVIVE_CARDS,
  MIN_DURATION,
  MIN_REVIVE_CARDS,
  parseIntegerInRange,
  parsePrizeAmount,
  validateQuestionDraft,
} from '@/lib/rules';
import type { ActionResult, RoundSummary } from '@/lib/types';

async function withHost<T>(operation: () => Promise<T>): Promise<ActionResult<T>> {
  const session = await getHostSession();
  if (!session) return { ok: false, error: '登录已过期，请重新登录' };
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    return { ok: false, error: friendlyMessage(error) };
  }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export async function refreshHostAction(): Promise<ActionResult> {
  return withHost(admin.getHostDashboard);
}

export async function settleRoundAction(): Promise<ActionResult<RoundSummary>> {
  return withHost(admin.settleRound);
}

export async function createQuestionAction(input: unknown, groupId: unknown = null): Promise<ActionResult> {
  const draft = validateQuestionDraft(input);
  if (!draft.ok) return draft;
  if (groupId !== null && !isUuid(groupId)) return { ok: false, error: '请选择题组后再添加题目' };
  const { content, options, correctAnswer } = draft.value;
  return withHost(() => admin.createQuestion(content, options, correctAnswer, groupId));
}

export async function updateQuestionAction(questionId: unknown, input: unknown, groupId: unknown): Promise<ActionResult> {
  if (!isUuid(questionId) || !isUuid(groupId)) return { ok: false, error: '题目或题组编号无效' };
  const draft = validateQuestionDraft(input);
  if (!draft.ok) return draft;
  const { content, options, correctAnswer } = draft.value;
  return withHost(() => admin.updateQuestion(questionId, content, options, correctAnswer, groupId));
}

export async function createGroupAction(name: unknown): Promise<ActionResult> {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > 80) return { ok: false, error: '题组名称应为 1–80 个字符' };
  return withHost(() => admin.createGroup(trimmed));
}

export async function deleteGroupAction(groupId: unknown): Promise<ActionResult> {
  if (!isUuid(groupId)) return { ok: false, error: '题组编号无效' };
  return withHost(() => admin.deleteGroup(groupId));
}

export async function setQuestionGroupAction(questionId: unknown, groupId: unknown): Promise<ActionResult> {
  if (!isUuid(questionId) || !isUuid(groupId)) return { ok: false, error: '题目或题组编号无效' };
  return withHost(() => admin.setQuestionGroup(questionId, groupId));
}

export async function deleteQuestionAction(questionId: unknown): Promise<ActionResult> {
  if (!isUuid(questionId)) return { ok: false, error: '题目编号无效' };
  return withHost(() => admin.deleteQuestion(questionId));
}

export async function publishQuestionAction(questionId: unknown): Promise<ActionResult> {
  if (!isUuid(questionId)) return { ok: false, error: '题目编号无效' };
  return withHost(() => admin.publishQuestion(questionId));
}

export async function revealAnswerAction(): Promise<ActionResult> {
  return withHost(admin.revealAnswer);
}

export async function resetActivityAction(): Promise<ActionResult> {
  return withHost(admin.resetActivity);
}

export async function setDurationAction(seconds: unknown): Promise<ActionResult> {
  const duration = parseIntegerInRange(seconds, MIN_DURATION, MAX_DURATION);
  if (duration === null) return { ok: false, error: '时间范围应为 5–120 秒' };
  return withHost(() => admin.setDuration(duration));
}

export async function setReviveCardsAction(employeeNo: unknown, count: unknown): Promise<ActionResult> {
  const no = typeof employeeNo === 'string' ? employeeNo.trim() : '';
  if (!no || no.length > 50) return { ok: false, error: '请输入有效的用户工号' };
  const cards = parseIntegerInRange(count, MIN_REVIVE_CARDS, MAX_REVIVE_CARDS);
  if (cards === null) return { ok: false, error: '复活卡数量应为 1–100 张' };
  return withHost(() => admin.setReviveCards(no, cards));
}

export async function setPrizePoolAction(amount: unknown): Promise<ActionResult> {
  const normalized = parsePrizeAmount(amount);
  if (normalized === null) return { ok: false, error: '本轮金额应为 0–1000000 元，最多两位小数' };
  return withHost(() => admin.setPrizePool(normalized));
}

export async function logoutHostAction(): Promise<void> {
  const store = await cookies();
  store.delete(HOST_COOKIE);
  redirect('/login');
}
