'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Banknote,
  Check,
  Clock3,
  Eye,
  Hourglass,
  LoaderCircle,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Ticket,
  Trash2,
  Trophy,
} from 'lucide-react';
import { Brand } from '@/components/brand';
import { Toast, type ToastData } from '@/components/toast';
import { formatMoney, formatQuestionNumber, percentage, remainingSeconds } from '@/lib/rules';
import type { ActionResult, HostDashboard as HostDashboardData, HostQuestion } from '@/lib/types';
import { useServerClockOffset, useTicker } from '@/lib/use-clock';
import {
  logoutHostAction,
  publishQuestionAction,
  refreshHostAction,
  revealAnswerAction,
} from './actions';
import { DeleteModal, DurationModal, PrizeModal, QuestionModal, ResetModal, ReviveModal } from './modals';
import { RoundSummaryModal } from './round-summary-modal';

type ModalState =
  | { type: 'question' }
  | { type: 'duration' }
  | { type: 'revive' }
  | { type: 'prize' }
  | { type: 'reset' }
  | { type: 'summary' }
  | { type: 'delete'; questionId: string }
  | null;

const STATUS_COPY = {
  waiting: { label: '等待出题' },
  counting: { label: '答题中' },
  reviewing: { label: '答案已公布' },
} as const;

export function HostDashboard({ initialData, hostName }: { initialData: HostDashboardData; hostName: string }) {
  const [data, setData] = useState(initialData);
  const [modal, setModal] = useState<ModalState>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const toastSeq = useRef(0);

  useEffect(() => setData(initialData), [initialData]);

  const notify = useCallback((tone: ToastData['tone'], message: string) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, tone, message });
  }, []);
  const dismissToast = useCallback((id: number) => setToast((current) => (current?.id === id ? null : current)), []);

  const { activity, questions } = data;
  const status = activity.status;
  const duration = activity.duration_seconds;
  const offset = useServerClockOffset(data.server_now);
  const tick = useTicker(status === 'counting', data.server_now);
  const now = tick + offset;
  const remaining = status === 'counting' ? remainingSeconds(activity.countdown_end, now) : 0;
  const progress = status === 'counting' ? Math.max(0, Math.min(100, (remaining / Math.max(1, duration)) * 100)) : 0;
  const currentIndex = activity.current_question_id ? questions.findIndex((q) => q.id === activity.current_question_id) : -1;
  const current = currentIndex >= 0 ? questions[currentIndex] : null;

  const runAction = useCallback(
    async (key: string, operation: () => Promise<ActionResult>, successMessage?: string) => {
      if (busy) return;
      setBusy(key);
      try {
        const result = await operation();
        if (result.ok) {
          setData(result.data);
          if (successMessage) notify('success', successMessage);
        } else {
          notify('error', result.error);
        }
      } catch {
        notify('error', '操作失败，请检查网络后重试');
      } finally {
        setBusy(null);
      }
    },
    [busy, notify],
  );

  const handleModalDone = useCallback(
    (result: ActionResult, message: string) => {
      if (result.ok) {
        setData(result.data);
        setModal(null);
        notify('success', message);
      } else {
        notify('error', result.error);
      }
    },
    [notify],
  );

  const closeModal = useCallback(() => setModal(null), []);

  function handlePublish(question: HostQuestion) {
    if (question.published_at) {
      notify('info', '这道题已经发布过，不能重复发布');
      return;
    }
    if (status === 'counting') {
      notify('info', '请先公布当前题目的答案，再发布下一题');
      return;
    }
    const index = questions.findIndex((q) => q.id === question.id);
    void runAction(`publish:${question.id}`, () => publishQuestionAction(question.id), `第 ${index + 1} 题已发布，答题倒计时开始`);
  }

  function handleReveal() {
    if (status !== 'counting') return;
    void runAction('reveal', revealAnswerAction, '答案已公布，答题结果和复活卡已同步');
  }

  function handleRefresh() {
    void runAction('refresh', refreshHostAction);
  }

  const deleteTarget = modal?.type === 'delete' ? questions.find((q) => q.id === modal.questionId) ?? null : null;

  return (
    <div className="host-shell">
      <header className="topbar host-topbar">
        <Brand href="/" />
        <div className="topbar-actions">
          <span className={`status-pill status-pill--${status}`}>
            <span className="status-dot" aria-hidden="true" />
            {STATUS_COPY[status].label}
          </span>
          <span className="host-user">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{hostName}</span>
          </span>
          <form action={logoutHostAction}>
            <button className="icon-btn" type="submit" aria-label="退出主持人账号" title="退出主持人账号">
              <LogOut size={18} aria-hidden="true" />
            </button>
          </form>
        </div>
      </header>

      <main className="host-main">
        <section className="host-intro">
          <div className="host-intro-copy">
            <h1>主持人控制台</h1>
          </div>

          <div className="host-toolbar" aria-label="本场操作">
            <button type="button" className="btn btn-dark" onClick={() => setModal({ type: 'question' })} disabled={busy !== null}>
              <Plus size={18} aria-hidden="true" />
              添加题目
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setModal({ type: 'duration' })} disabled={busy !== null}>
              <Clock3 size={18} aria-hidden="true" />
              时间设置
              <span className="btn-meta">{duration} 秒</span>
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setModal({ type: 'prize' })} disabled={busy !== null}>
              <Banknote size={18} aria-hidden="true" />
              本轮金额
              <span className="btn-meta">¥{formatMoney(activity.prize_pool ?? 0)}</span>
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setModal({ type: 'revive' })} disabled={busy !== null}>
              <Ticket size={18} aria-hidden="true" />
              复活卡
            </button>
            <button type="button" className="btn btn-ghost btn-ghost--danger" onClick={() => setModal({ type: 'reset' })} disabled={busy !== null}>
              <RotateCcw size={17} aria-hidden="true" />
              初始化
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setModal({ type: 'summary' })} disabled={busy !== null}>
              <Trophy size={17} aria-hidden="true" />
              结算本轮
            </button>
          </div>
        </section>

        <section className={`stage stage--${status}`} aria-label="当前题目与倒计时">
          <div className="stage-copy">
            <div className="stage-topline">
              <span className="stage-index">
                {current ? `第 ${current.round_position ?? 1} / ${questions.length} 题` : `题库 ${questions.length} 题`}
              </span>
            </div>

            {status === 'waiting' || !current ? (
              <div className="stage-empty">
                {status === 'waiting' ? (
                  <h2>等待发布题目</h2>
                ) : (
                  <h2>当前题目暂不可用</h2>
                )}
              </div>
            ) : (
              <>
                <h2 className="stage-question">{current.content}</h2>
                <ul className="stage-options">
                  {current.options.map((option) => {
                    const correct = option.key === current.correct_option;
                    return (
                      <li key={option.key} className={correct ? 'is-correct' : ''}>
                        <span className="stage-option-key">{option.key}</span>
                        <span className="stage-option-text">{option.text}</span>
                        {correct ? <Check size={16} aria-label="正确答案" /> : null}
                      </li>
                    );
                  })}
                </ul>
                <div className="stage-foot">
                  {status === 'counting' ? (
                    <button type="button" className="btn btn-lime btn-lg" onClick={handleReveal} disabled={busy !== null}>
                      {busy === 'reveal' ? <LoaderCircle className="spin" size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                      {busy === 'reveal' ? '正在公布…' : '公布答案'}
                    </button>
                  ) : (
                    <button type="button" className="btn btn-outline-light" onClick={() => setModal({ type: 'revive' })} disabled={busy !== null}>
                      <Ticket size={17} aria-hidden="true" />
                      调整复活卡
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="stage-visual">
            {status === 'waiting' || !current ? (
              <div className="stage-mystery">
                <Hourglass size={36} aria-hidden="true" />
              </div>
            ) : status === 'counting' ? (
              <div
                className={`host-dial${remaining <= 3 ? ' is-urgent' : ''}${remaining === 0 ? ' is-up' : ''}`}
                style={{ '--progress': progress } as CSSProperties}
                role="timer"
                aria-label={`答题剩余 ${remaining} 秒`}
              >
                <div className="host-dial-core">
                  <span className="host-dial-number">{remaining}</span>
                  <span className="host-dial-unit">秒</span>
                </div>
                {remaining === 0 ? <span className="host-dial-caption">答题时间结束</span> : null}
              </div>
            ) : (
              <div className="stage-result">
                <span className="stage-result-label">正确答案</span>
                <strong>{current.correct_option}</strong>
              </div>
            )}
          </div>
        </section>

        <section className="bank" aria-label="题库">
          <div className="bank-head">
            <div>
              <h2>题库 <span className="count-badge">{questions.length}</span></h2>
            </div>
            <button
              type="button"
              className="icon-btn icon-btn--soft"
              onClick={handleRefresh}
              disabled={busy !== null}
              aria-label="刷新题库与作答数据"
              title="刷新数据"
            >
              <RefreshCw className={busy === 'refresh' ? 'spin' : ''} size={19} aria-hidden="true" />
            </button>
          </div>

          {questions.length === 0 ? (
            <div className="bank-empty">
              <div className="bank-empty-mark" aria-hidden="true"><Plus size={30} /></div>
              <h3>题库还是空的</h3>
              <button type="button" className="btn btn-dark" onClick={() => setModal({ type: 'question' })} disabled={busy !== null}>
                <Plus size={18} aria-hidden="true" />
                添加第一道题
              </button>
            </div>
          ) : (
            <div className="bank-grid">
              {questions.map((question, index) => {
                const isCurrent = question.id === activity.current_question_id;
                const publishDisabled = busy !== null || status === 'counting';
                return (
                  <article key={question.id} className={`q-card${isCurrent ? ' is-current' : ''}`}>
                    <header className="q-card-head">
                      <span className="q-index">{formatQuestionNumber(index + 1)}</span>
                      {isCurrent ? (
                        <span className={`q-flag q-flag--${status}`}>
                          {status === 'counting' ? '当前题目 · 答题中' : '当前题目 · 已公布'}
                        </span>
                      ) : question.published_at ? (
                        <span className="q-flag q-flag--published">已发布</span>
                      ) : null}
                    </header>

                    <h3 className="q-content">{question.content}</h3>

                    <ul className="q-options" aria-label="选项">
                      {question.options.map((option) => {
                        const correct = option.key === question.correct_option;
                        return (
                          <li key={option.key} className={correct ? 'is-correct' : ''}>
                            <span className="q-option-key">{option.key}</span>
                            <span className="q-option-text">{option.text}</span>
                            {correct ? <Check size={15} aria-label="正确答案" /> : null}
                          </li>
                        );
                      })}
                    </ul>

                    {(isCurrent && status === 'reviewing') || question.answer_count > 0 ? (
                      <p className="q-tally">
                        已作答 <strong>{question.answer_count}</strong> 人 · 答对 <strong>{question.correct_count}</strong> 人
                        {question.answer_count > 0 ? ` · 正确率 ${percentage(question.correct_count, question.answer_count)}%` : ''}
                      </p>
                    ) : null}

                    <footer className="q-card-foot">
                      <span className="q-answer-mark">
                        <Check size={15} aria-hidden="true" />
                        正确答案 <strong>{question.correct_option}</strong>
                      </span>
                      <div className="q-actions">
                        {!isCurrent && !question.published_at ? (
                          <button
                            type="button"
                            className="btn btn-dark btn-small"
                            onClick={() => handlePublish(question)}
                            disabled={publishDisabled}
                            title={status === 'counting' ? '请先公布当前题目的答案，再发布下一题' : undefined}
                          >
                            {busy === `publish:${question.id}` ? (
                              <LoaderCircle className="spin" size={15} aria-hidden="true" />
                            ) : (
                              <Send size={15} aria-hidden="true" />
                            )}
                            发布本题
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="q-delete"
                          onClick={() => setModal({ type: 'delete', questionId: question.id })}
                          disabled={busy !== null || isCurrent}
                          title={isCurrent ? '当前题目使用中，公布答案或初始化后才能删除' : '删除题目'}
                        >
                          <Trash2 size={15} aria-hidden="true" />
                          删除
                        </button>
                      </div>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </section>

      </main>

      {modal?.type === 'question' ? (
        <QuestionModal open onClose={closeModal} onDone={handleModalDone} />
      ) : null}
      {modal?.type === 'duration' ? (
        <DurationModal open current={duration} onClose={closeModal} onDone={handleModalDone} />
      ) : null}
      {modal?.type === 'revive' ? (
        <ReviveModal open onClose={closeModal} onDone={handleModalDone} />
      ) : null}
      {modal?.type === 'prize' ? (
        <PrizeModal open current={activity.prize_pool ?? 0} onClose={closeModal} onDone={handleModalDone} />
      ) : null}
      {modal?.type === 'reset' ? (
        <ResetModal open onClose={closeModal} onDone={handleModalDone} />
      ) : null}
      {modal?.type === 'summary' ? (
        <RoundSummaryModal open onClose={closeModal} />
      ) : null}
      {modal?.type === 'delete' ? (
        <DeleteModal open question={deleteTarget} onClose={closeModal} onDone={handleModalDone} />
      ) : null}

      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
