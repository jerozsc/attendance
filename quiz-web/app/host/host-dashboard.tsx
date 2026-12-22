'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowUpRight,
  Banknote,
  Check,
  Clock3,
  Eye,
  Hourglass,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Plus,
  LibraryBig,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Ticket,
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
import { DurationModal, PrizeModal, QuestionModal, ResetModal, ReviveModal } from './modals';
import { BankModal } from './bank-modal';
import { RoundSummaryModal } from './round-summary-modal';

type ModalState =
  | { type: 'question'; groupId?: string; questionId?: string }
  | { type: 'bank' }
  | { type: 'duration' }
  | { type: 'revive' }
  | { type: 'prize'; required?: boolean }
  | { type: 'reset' }
  | { type: 'summary' }
  | null;

const STATUS_COPY = {
  waiting: { label: '等待出题' },
  counting: { label: '答题中' },
  reviewing: { label: '答案已公布' },
} as const;

function byCreation(a: HostQuestion, b: HostQuestion): number {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

export function HostDashboard({ initialData, hostName }: { initialData: HostDashboardData; hostName: string }) {
  const [data, setData] = useState(initialData);
  const [modal, setModal] = useState<ModalState>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const toastSeq = useRef(0);
  const stageRef = useRef<HTMLElement>(null);
  const timeUpKeyRef = useRef<string | null>(null);

  useEffect(() => setData(initialData), [initialData]);

  const notify = useCallback((tone: ToastData['tone'], message: string) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, tone, message });
  }, []);
  const dismissToast = useCallback((id: number) => setToast((current) => (current?.id === id ? null : current)), []);

  const { activity, questions } = data;
  const groups = data.groups ?? [];
  const status = activity.status;
  const duration = activity.duration_seconds;
  const offset = useServerClockOffset(data.server_now);
  const tick = useTicker(status === 'counting', data.server_now);
  const now = tick + offset;
  const remaining = status === 'counting' ? remainingSeconds(activity.countdown_end, now) : 0;
  const progress = status === 'counting' ? Math.max(0, Math.min(100, (remaining / Math.max(1, duration)) * 100)) : 0;
  const currentIndex = activity.current_question_id ? questions.findIndex((q) => q.id === activity.current_question_id) : -1;
  const current = currentIndex >= 0 ? questions[currentIndex] : null;
  const activeGroup = groups.find((group) => group.id === selectedGroupId) ?? groups[0] ?? null;
  const groupQuestions = activeGroup
    ? questions.filter((question) => question.group_id === activeGroup.id).sort(byCreation)
    : [];
  const visibleQuestions = activeGroup ? groupQuestions : questions;
  const canRegroup = status === 'waiting' && questions.every((question) => !question.published_at);
  const prizeConfigured = activity.prize_configured === true;
  const questionGroupId = modal?.type === 'question' ? (modal.groupId ?? activeGroup?.id ?? null) : null;
  const questionGroupName = groups.find((group) => group.id === questionGroupId)?.name;
  const editingQuestion = modal?.type === 'question' && modal.questionId
    ? questions.find((question) => question.id === modal.questionId) ?? null
    : null;

  useEffect(() => {
    if (status === 'counting' && remaining > 0) {
      timeUpKeyRef.current = null;
      return;
    }
    if (status !== 'counting' || remaining > 0 || !activity.current_question_id) return;
    if (timeUpKeyRef.current === activity.current_question_id) return;
    const questionKey = activity.current_question_id;
    timeUpKeyRef.current = questionKey;
    let cancelled = false;
    const animations: { cancel: () => unknown }[] = [];
    void (async () => {
      const { animate, stagger } = await import('animejs');
      if (cancelled || !stageRef.current) return;
      const dial = stageRef.current.querySelector<HTMLElement>('.host-dial');
      if (dial) {
        animations.push(animate(dial, {
          scale: [1, 1.08, 1],
          rotate: [0, -4, 4, 0],
          duration: 640,
          ease: 'outQuad',
        }));
      }
      animations.push(animate(stageRef.current.querySelectorAll('.stage-options li'), {
        opacity: [1, 0.55, 1],
        y: [0, -3, 0],
        duration: 520,
        delay: stagger(45),
        ease: 'outQuad',
      }));
    })();
    return () => {
      cancelled = true;
      animations.forEach((animation) => animation.cancel());
      if (timeUpKeyRef.current === questionKey) timeUpKeyRef.current = null;
    };
  }, [status, remaining, activity.current_question_id]);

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
    if (!prizeConfigured) {
      notify('info', '请先设置本轮金额，再发布题目');
      setModal({ type: 'prize', required: true });
      return;
    }
    const siblings = questions.filter((item) => item.group_id === question.group_id).sort(byCreation);
    const index = siblings.findIndex((item) => item.id === question.id);
    if (siblings.slice(0, index).some((item) => !item.published_at)) {
      notify('info', '请先发布并公布上一道题，再发布下一道题');
      return;
    }
    void runAction(`publish:${question.id}`, () => publishQuestionAction(question.id), `题组「${groups.find((group) => group.id === question.group_id)?.name ?? '当前'}」第 ${index + 1} 题已发布，答题倒计时开始`);
  }

  function handleReveal() {
    if (status !== 'counting') return;
    void runAction('reveal', revealAnswerAction, '答案已公布，答题结果和复活卡已同步');
  }

  function handleRefresh() {
    void runAction('refresh', refreshHostAction);
  }

  const handleBankChanged = useCallback(
    (result: ActionResult, message: string) => {
      if (result.ok) {
        setData(result.data);
        if (message) notify('success', message);
      } else {
        notify('error', result.error);
      }
    },
    [notify],
  );

  const handleResetDone = useCallback(
    (result: ActionResult) => {
      if (!result.ok) {
        notify('error', result.error);
        return;
      }
      setData(result.data);
      notify('success', '本场已初始化，请先设置本轮金额');
      setModal({ type: 'prize', required: true });
    },
    [notify],
  );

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
            <button type="button" className="btn btn-ghost" onClick={() => setModal({ type: 'duration' })} disabled={busy !== null}>
              <Clock3 size={18} aria-hidden="true" />
              时间设置
              <span className="btn-meta">{duration} 秒</span>
            </button>
            <button
              type="button"
              className={`btn btn-ghost${prizeConfigured ? '' : ' btn-ghost--warn'}`}
              onClick={() => setModal({ type: 'prize', required: !prizeConfigured })}
              disabled={busy !== null}
              title={prizeConfigured ? '修改本轮金额' : '请先设置本轮金额，再发布题目'}
            >
              <Banknote size={18} aria-hidden="true" />
              本轮金额
              <span className="btn-meta">{prizeConfigured ? `¥${formatMoney(activity.prize_pool ?? 0)}` : '未设置'}</span>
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

        <div className="stage-row">
        <section ref={stageRef} className={`stage stage--${status}`} aria-label="当前题目与倒计时">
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

        <aside className="stage-aside" aria-label="题库入口">
          <button
            type="button"
            className="bank-launcher"
            onClick={() => setModal({ type: 'bank' })}
            disabled={busy !== null}
            title="管理题组与添加题目"
          >
            <span className="bank-launcher-icon" aria-hidden="true">
              <LibraryBig size={28} />
            </span>
            <span className="bank-launcher-title">题库</span>
            <span className="bank-launcher-meta">{groups.length} 个题组 · {questions.length} 道题</span>
            <span className="bank-launcher-action">
              分组与添加题目
              <ArrowUpRight size={17} aria-hidden="true" />
            </span>
          </button>
        </aside>
        </div>

        <section className="bank" aria-label="题库">
          <div className="bank-head">
            <div>
              <h2>题库 <span className="count-badge">{visibleQuestions.length}</span></h2>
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

          {groups.length > 0 ? (
            <div className="group-tabs bank-filter-tabs" role="tablist" aria-label="按题组查看题目">
              {groups.map((group) => {
                const active = group.id === activeGroup?.id;
                const count = questions.filter((question) => question.group_id === group.id).length;
                return (
                  <button
                    key={group.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`group-tab${active ? ' is-active' : ''}`}
                    onClick={() => setSelectedGroupId(group.id)}
                    disabled={busy !== null}
                  >
                    <span>{group.name}</span>
                    <span className="group-tab-count">{count}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {visibleQuestions.length === 0 ? (
            <div className="bank-empty">
              <div className="bank-empty-mark" aria-hidden="true"><Plus size={30} /></div>
              <h3>{questions.length === 0 ? '题库还是空的' : `「${activeGroup?.name ?? '该题组'}」还没有题目`}</h3>
              <button
                type="button"
                className="btn btn-dark"
                onClick={() => setModal({ type: 'bank' })}
                disabled={busy !== null}
              >
                <Plus size={18} aria-hidden="true" />
                打开题库添加题目
              </button>
            </div>
          ) : (
            <div className="bank-grid">
              {visibleQuestions.map((question, index) => {
                const isCurrent = question.id === activity.current_question_id;
                const siblings = questions.filter((item) => item.group_id === question.group_id).sort(byCreation);
                const indexInGroup = siblings.findIndex((item) => item.id === question.id);
                const isNextInGroup = !question.published_at
                  && !siblings.slice(0, indexInGroup).some((item) => !item.published_at);
                const publishDisabled = busy !== null || status === 'counting' || !isNextInGroup || !prizeConfigured;
                const publishTitle = !prizeConfigured
                  ? '请先设置本轮金额，再发布题目'
                  : !isNextInGroup
                    ? '请先发布并公布上一道题，再发布下一道题'
                    : status === 'counting'
                      ? '请先公布当前题目的答案，再发布下一题'
                      : undefined;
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
                            title={publishTitle}
                          >
                            {busy === `publish:${question.id}` ? (
                              <LoaderCircle className="spin" size={15} aria-hidden="true" />
                            ) : isNextInGroup ? (
                              <Send size={15} aria-hidden="true" />
                            ) : (
                              <LockKeyhole size={15} aria-hidden="true" />
                            )}
                            {isNextInGroup ? '发布本题' : '等待上一题'}
                          </button>
                        ) : null}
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
        <QuestionModal
          open
          groupId={questionGroupId}
          groupName={questionGroupName}
          question={editingQuestion}
          groups={groups}
          canRegroup={canRegroup}
          onClose={closeModal}
          onDone={handleModalDone}
        />
      ) : null}
      {modal?.type === 'bank' ? (
        <BankModal
          open
          groups={groups}
          questions={questions}
          selectedGroupId={activeGroup?.id ?? null}
          currentQuestionId={activity.current_question_id}
          onSelectGroup={setSelectedGroupId}
          onAddQuestion={(groupId) => {
            setSelectedGroupId(groupId);
            setModal({ type: 'question', groupId });
          }}
          onEditQuestion={(question) => setModal({
            type: 'question',
            questionId: question.id,
            groupId: question.group_id,
          })}
          onChanged={handleBankChanged}
          onClose={closeModal}
        />
      ) : null}
      {modal?.type === 'duration' ? (
        <DurationModal open current={duration} onClose={closeModal} onDone={handleModalDone} />
      ) : null}
      {modal?.type === 'revive' ? (
        <ReviveModal open onClose={closeModal} onDone={handleModalDone} />
      ) : null}
      {modal?.type === 'prize' ? (
        <PrizeModal
          open
          initialRequired={modal.required === true}
          current={activity.prize_pool ?? 0}
          onClose={closeModal}
          onDone={handleModalDone}
        />
      ) : null}
      {modal?.type === 'reset' ? (
        <ResetModal open onClose={closeModal} onDone={handleResetDone} />
      ) : null}
      {modal?.type === 'summary' ? (
        <RoundSummaryModal open onClose={closeModal} />
      ) : null}

      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
