import 'server-only';
import { createClient } from '@supabase/supabase-js';
import type { HostDashboard, OptionKey, RoundSummary } from '@/lib/types';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value || value.includes('replace')) {
    console.error(`服务端环境变量 ${name} 未配置`);
    throw new Error('服务端数据库访问配置缺失，请联系管理员。');
  }
  return value;
}

/**
 * Host calls use the publishable key as the anon role and prove host identity with
 * HOST_DB_SECRET. No service_role key is needed anywhere in this project.
 */
async function hostRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const client = createClient(
    requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requiredEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const { data, error } = await client.rpc(name, {
    p_secret: requiredEnv('HOST_DB_SECRET'),
    ...args,
  });
  if (error) throw new Error(error.message);
  return data as T;
}

export function getHostDashboard(): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_dashboard');
}

export function createQuestion(
  content: string,
  options: { key: OptionKey; text: string }[],
  correctOption: OptionKey,
  groupId: string | null = null,
): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_create_question', {
    p_content: content,
    p_options: options,
    p_correct: correctOption,
    p_group_id: groupId,
  });
}

export function updateQuestion(
  questionId: string,
  content: string,
  options: { key: OptionKey; text: string }[],
  correctOption: OptionKey,
  groupId: string,
): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_update_question', {
    p_question_id: questionId,
    p_content: content,
    p_options: options,
    p_correct: correctOption,
    p_group_id: groupId,
  });
}

export function createGroup(name: string): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_create_group', { p_name: name });
}

export function deleteGroup(groupId: string): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_delete_group', { p_group_id: groupId });
}

export function setQuestionGroup(questionId: string, groupId: string): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_set_question_group', {
    p_question_id: questionId,
    p_group_id: groupId,
  });
}

export function deleteQuestion(questionId: string): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_delete_question', { p_question_id: questionId });
}

export function publishQuestion(questionId: string): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_publish_question', { p_question_id: questionId });
}

export function revealAnswer(): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_reveal_answer');
}

export function resetActivity(): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_reset_activity');
}

export function setDuration(seconds: number): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_set_duration', { p_seconds: seconds });
}

export function setReviveCards(employeeNo: string, count: number): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_set_revive_cards', { p_employee_no: employeeNo, p_count: count });
}

export function setPrizePool(amount: string): Promise<HostDashboard> {
  return hostRpc<HostDashboard>('host_set_prize_pool', { p_amount: Number(amount) });
}

export function settleRound(): Promise<RoundSummary> {
  return hostRpc<RoundSummary>('host_settle_round');
}
