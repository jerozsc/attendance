export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return '操作失败，请稍后重试';
}

/** Turns technical errors into Chinese copy; no raw English platform errors reach the page. */
export function friendlyMessage(error: unknown): string {
  const raw = errorMessage(error);

  if (/anonymous_provider_disabled|anonymous sign-ins are disabled/i.test(raw)) {
    return '答题会话尚未启用：请在数据库服务的身份验证设置中开启「匿名登录」。';
  }
  if (/Could not find the function|schema cache|does not exist|PGRST202|PGRST205/i.test(raw)) {
    return '数据库尚未初始化：请先由管理员运行数据库初始化脚本。';
  }
  if (/DELETE requires a WHERE clause|safeupdate/i.test(raw)) {
    return '数据库初始化函数需要更新：请管理员在数据库中运行最新的增量补丁后再试。';
  }
  if (/Invalid API key|No API key|JWT|apikey/i.test(raw)) {
    return '数据库访问配置不正确，请联系管理员检查服务配置。';
  }
  if (/Failed to fetch|NetworkError|fetch failed|Load failed|network|timeout/i.test(raw)) {
    return '无法连接服务器，请检查网络后重试。';
  }
  // Database functions raise deliberate Chinese messages; pass only those through.
  if (/[\u3400-\u9fff]/.test(raw)) return raw;

  console.warn('问答服务操作失败：', raw);
  return '操作未完成，请稍后重试。';
}
