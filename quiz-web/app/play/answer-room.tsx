'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Check,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock3,
  History,
  Hourglass,
  LoaderCircle,
  LogOut,
  Send,
  Ticket,
} from 'lucide-react';
import { Brand } from '@/components/brand';
import { Modal } from '@/components/modal';
import { RoundSummaryContent } from '@/components/round-summary-content';
import { friendlyMessage } from '@/lib/errors';
import { clearParticipantToken } from '@/lib/participant-token';
import { formatQuestionNumber, percentage, remainingSeconds, type OptionKey } from '@/lib/rules';
import { getSupabaseBrowserClient } from '@/lib/supabase-browser';
import type { HistoryRecord, PlayState } from '@/lib/types';
import { useServerClockOffset, useTicker } from '@/lib/use-clock';

export type SyncState = 'connecting' | 'live' | 'polling';

interface AnswerRoomProps {
  state: PlayState;
  sync: SyncState;
  onSubmit: (option: OptionKey) => Promise<{ ok: boolean; error?: string }>;
  onSelectOption: (option: OptionKey) => Promise<{ ok: boolean; error?: string }>;
  onFinalizeExpired: () => Promise<boolean>;
}

const SYNC_COPY: Record<SyncState, { label: string; title: string }> = {
  live: { label: '实时同步', title: '已连接实时更新' },
  connecting: { label: '正在连接', title: '正在连接实时更新…' },
  polling: { label: '自动刷新中', title: '实时连接暂不可用，页面会自动轮询最新状态' },
};

function WaitingStage() {
  return (
    <section className="waiting-card" aria-live="polite">
      <div className="waiting-orbit" aria-hidden="true">
        <span className="orbit-ring orbit-ring--outer" />
        <span className="orbit-ring orbit-ring--middle" />
        <span className="waiting-core"><Hourglass size={30} /></span>
      </div>
      <h1>等待题目发布</h1>
    </section>
  );
}

export function AnswerRoom({ state, sync, onSubmit, onSelectOption, onFinalizeExpired }: AnswerRoomProps) {
  const { activity, me, question, my_answer: myAnswer, my_selection: mySelection, review, settlement } = state;
  const status = activity.status;

  const [submitting, setSubmitting] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const choiceSeq = useRef(0);
  const panelRef = useRef<HTMLElement>(null);
  const timeUpKeyRef = useRef<string | null>(null);
  const [dismissedSettlementAt, setDismissedSettlementAt] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryRecord[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const [logoutOpen, setLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  const offset = useServerClockOffset(state.server_now);
  const tick = useTicker(status === 'counting', state.server_now);
  const now = tick + offset;
  const remaining = status === 'counting' ? remainingSeconds(activity.countdown_end, now) : 0;
  const progress = status === 'counting'
    ? Math.max(0, Math.min(100, (remaining / Math.max(1, activity.duration_seconds)) * 100))
    : 0;
  const questionId = question?.id ?? null;

  useEffect(() => {
    if (status === 'counting' && remaining > 0) {
      timeUpKeyRef.current = null;
      return;
    }
    if (status !== 'counting' || remaining > 0 || !questionId) return;
    if (timeUpKeyRef.current === questionId) return;
    const questionKey = questionId;
    timeUpKeyRef.current = questionKey;
    let cancelled = false;
    const animations: { cancel: () => unknown }[] = [];
    void (async () => {
      const { animate, stagger } = await import('animejs');
      if (cancelled || !panelRef.current) return;
      const dial = panelRef.current.querySelector<HTMLElement>('.answer-dial');
      if (dial) {
        animations.push(animate(dial, {
          scale: [1, 1.08, 1],
          rotate: [0, -4, 4, 0],
          duration: 640,
          ease: 'outQuad',
        }));
      }
      animations.push(animate(panelRef.current.querySelectorAll('.answer-option'), {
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
  }, [status, remaining, questionId]);

  useEffect(() => {
    choiceSeq.current += 1;
    setSubmitError('');
    setFinalizing(false);
  }, [questionId]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase.rpc('get_my_history');
      if (error) throw error;
      setHistory(Array.isArray(data) ? (data as HistoryRecord[]) : []);
    } catch (caught) {
      setHistoryError(friendlyMessage(caught));
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (historyOpen) void loadHistory();
  }, [historyOpen, activity.revealed_at, loadHistory]);

  // When the countdown hits zero, turn the saved selection into the final answer without a click.
  useEffect(() => {
    if (status !== 'counting' || remaining > 0 || !questionId || myAnswer || !mySelection) return;
    let active = true;
    setFinalizing(true);
    void onFinalizeExpired().finally(() => {
      if (active) setFinalizing(false);
    });
    return () => {
      active = false;
    };
  }, [status, remaining, questionId, myAnswer, mySelection, onFinalizeExpired]);

  if (!me) return null;

  const settlementOpen = Boolean(settlement && settlement.settled_at !== dismissedSettlementAt);
  const chosenOption = status === 'reviewing'
    ? (myAnswer?.selected_option ?? null)
    : (myAnswer?.selected_option ?? mySelection?.selected_option ?? null);
  const canChoose = Boolean(
    question && status === 'counting' && !myAnswer && !me.eliminated && remaining > 0 && !submitting,
  );
  const correctOption = status === 'reviewing' ? (review?.correct_option ?? null) : null;
  const totalAnswers = review ? Number(review.total_count ?? 0) : 0;
  const correctAnswers = correctOption && review ? Number(review.option_counts?.[correctOption] ?? 0) : 0;
  const syncCopy = SYNC_COPY[sync];

  function choose(key: OptionKey) {
    if (!canChoose) return;
    const seq = choiceSeq.current + 1;
    choiceSeq.current = seq;
    if (submitError) setSubmitError('');
    void onSelectOption(key)
      .then((result) => {
        if (seq === choiceSeq.current && !result.ok) {
          setSubmitError(result.error || '选择失败，请重试');
        }
      })
      .catch(() => {
        if (seq === choiceSeq.current) setSubmitError('选择失败，请检查网络后重试');
      });
  }

  async function handleSubmit() {
    if (!canChoose || !chosenOption || submitting) return;
    choiceSeq.current += 1;
    setSubmitting(true);
    setSubmitError('');
    try {
      const result = await onSubmit(chosenOption);
      if (!result.ok) setSubmitError(result.error || '提交失败，请重试');
    } catch {
      setSubmitError('提交失败，请检查网络后重试');
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError('');
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signOut();
      if (error) {
        setLogoutError(friendlyMessage(error));
        setLoggingOut(false);
        return;
      }
      clearParticipantToken();
      window.location.reload();
    } catch (caught) {
      setLogoutError(friendlyMessage(caught));
      setLoggingOut(false);
    }
  }

  function openHistory() {
    setHistoryOpen(true);
  }

  return (
    <div className="play-shell play-shell--room">
      <header className="topbar play-topbar">
        <Brand href="/" />
        <div className="play-topbar-right">
          <span className={`sync-chip sync-chip--${sync}`} title={syncCopy.title}>
            <span className="status-dot" aria-hidden="true" />
            {syncCopy.label}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              setLogoutError('');
              setLogoutOpen(true);
            }}
            aria-label="切换答题者"
            title="切换答题者"
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="play-main">
        <section className="player-bar" aria-label="个人信息与答题工具">
          <div className="player-identity">
            <span className="player-avatar" aria-hidden="true">{me.name.trim().slice(0, 1)}</span>
            <div className="player-copy">
              <strong>{me.name}</strong>
              <span>{me.department} <i aria-hidden="true">·</i> 工号 {me.employee_no}</span>
            </div>
          </div>
          <div className="player-tools">
            <span className={`revive-chip${me.revive_cards > 0 ? '' : ' is-empty'}`} title="答错或未作答会自动使用一张复活卡；没有卡则失去后续资格">
              <Ticket size={16} aria-hidden="true" />
              <span>复活卡</span>
              <strong>{me.revive_cards}</strong>
              <span>张</span>
            </span>
            <button type="button" className="btn btn-soft btn-small" onClick={openHistory}>
              <History size={16} aria-hidden="true" />
              答题记录
            </button>
          </div>
        </section>

        {me.eliminated && status !== 'reviewing' ? (
          <div className="eligibility-banner" role="status">
            <CircleX size={19} aria-hidden="true" />
            <div>
              <strong>本轮答题资格已用完，无法继续作答</strong>
            </div>
          </div>
        ) : null}

        {status === 'waiting' ? (
          <WaitingStage />
        ) : !question ? (
          <section className="waiting-card waiting-card--compact" aria-live="polite">
            <span className="waiting-core"><LoaderCircle className="spin" size={28} aria-hidden="true" /></span>
            <h1>正在同步题目</h1>
          </section>
        ) : (
          <article ref={panelRef} className={`question-panel${status === 'reviewing' ? ' is-reviewed' : ''}`}>
            <div className="question-meta">
              <div className="question-number">
                <span className="question-no">{formatQuestionNumber(question.position)}</span>
                <span>第 {question.position} 题 <i aria-hidden="true">/</i> 共 {question.total_questions} 题</span>
              </div>
              {status === 'counting' ? (
                <span className="phase-tag phase-tag--live">
                  <span className="status-dot" aria-hidden="true" />
                  答题中
                </span>
              ) : (
                <span className="phase-tag phase-tag--review">
                  <CircleCheck size={14} aria-hidden="true" />
                  答案已公布
                </span>
              )}
            </div>

            <div className="question-hero">
              <h1 className="question-title">{question.content}</h1>
              {status === 'counting' ? (
                <div
                  className={`answer-dial${remaining <= 3 ? ' is-urgent' : ''}${remaining === 0 ? ' is-up' : ''}`}
                  style={{ '--progress': progress } as CSSProperties}
                  role="timer"
                  aria-label={`答题剩余 ${remaining} 秒`}
                >
                  <div className="answer-dial-core">
                    <span className="answer-dial-number">{remaining}</span>
                    <span className="answer-dial-unit">秒</span>
                  </div>
                </div>
              ) : (
                <div className="answer-stamp" aria-label={`正确答案 ${correctOption ?? ''}`}>
                  <span>正确答案</span>
                  <strong>{correctOption ?? '–'}</strong>
                </div>
              )}
            </div>

            <div className="answer-options" role="group" aria-label="本题选项">
              {question.options.map((option) => {
                const isSelected = chosenOption === option.key;
                const isCorrect = status === 'reviewing' && correctOption === option.key;
                const isWrong = status === 'reviewing' && isSelected && correctOption !== option.key;
                const count = review ? Number(review.option_counts?.[option.key] ?? 0) : 0;
                const share = percentage(count, totalAnswers);

                let className = 'answer-option';
                if (isCorrect) className += ' is-correct';
                else if (isWrong) className += ' is-wrong';
                else if (isSelected) className += ' is-selected';
                else if (status === 'reviewing') className += ' is-dim';

                return (
                  <button
                    type="button"
                    key={option.key}
                    className={className}
                    onClick={() => void choose(option.key)}
                    disabled={!canChoose}
                    aria-pressed={isSelected}
                  >
                    <span className="answer-option-main">
                      <span className="answer-option-key">{option.key}</span>
                      <span className="answer-option-text">{option.text}</span>
                      <span className="answer-option-mark">
                        {isCorrect ? <CircleCheck size={22} aria-label="正确答案" /> : null}
                        {isWrong ? <CircleX size={22} aria-label="你选择的答案错误" /> : null}
                        {!isCorrect && !isWrong && isSelected ? <Check size={20} aria-label="已选择" /> : null}
                      </span>
                    </span>
                    {review ? (
                      <span className="answer-option-stats">
                        <span className="answer-option-figures"><strong>{count}</strong> 人 · {share}%</span>
                        <span
                          className="answer-bar"
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={share}
                          aria-label={`选项 ${option.key} 的选择占比`}
                        >
                          <span style={{ width: `${share}%` }} />
                        </span>
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {status === 'counting' ? (
              myAnswer ? (
                <div className="submission-card submission-card--wait" role="status">
                  <span className="result-icon"><Check size={20} aria-hidden="true" /></span>
                  <div>
                    <strong>答案已提交</strong>
                  </div>
                </div>
              ) : me.eliminated ? null : remaining <= 0 ? (
                <div className="notice-card notice-card--neutral" role="status">
                  {finalizing ? (
                    <LoaderCircle className="spin" size={20} aria-hidden="true" />
                  ) : (
                    <Clock3 size={20} aria-hidden="true" />
                  )}
                  <div>
                    <strong>{finalizing ? '正在自动提交所选答案…' : '答题时间已结束，无法提交'}</strong>
                  </div>
                </div>
              ) : (
                <div className="submit-area">
                  {submitError ? (
                    <p className="form-error" role="alert">
                      <CircleAlert size={17} aria-hidden="true" />
                      <span>{submitError}</span>
                    </p>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-accent btn-block btn-cta"
                    onClick={() => void handleSubmit()}
                    disabled={!chosenOption || submitting || !canChoose}
                  >
                    {submitting ? (
                      <LoaderCircle className="spin" size={19} aria-hidden="true" />
                    ) : (
                      <Send size={19} aria-hidden="true" />
                    )}
                    {submitting ? '正在提交…' : chosenOption ? '确认提交' : '请选择一个选项'}
                  </button>
                </div>
              )
            ) : null}

            {status === 'reviewing' && review ? (
              <>
                {myAnswer ? (
                  myAnswer.is_correct === true ? (
                    <div className="result-card result-card--correct" role="status">
                      <span className="result-icon"><CircleCheck size={24} aria-hidden="true" /></span>
                      <div>
                        <strong>回答正确</strong>
                      </div>
                    </div>
                  ) : me.eliminated ? (
                    <div className="result-card result-card--wrong" role="status">
                      <span className="result-icon"><CircleX size={24} aria-hidden="true" /></span>
                      <div>
                        <strong>答错了，没有复活卡，已失去后续答题资格</strong>
                      </div>
                    </div>
                  ) : (
                    <div className="result-card result-card--warning" role="status">
                      <span className="result-icon"><Ticket size={23} aria-hidden="true" /></span>
                      <div>
                        <strong>答错了，已使用 1 张复活卡</strong>
                        <p>还剩 {me.revive_cards} 张复活卡</p>
                      </div>
                    </div>
                  )
                ) : me.eliminated ? (
                  <div className="result-card result-card--wrong" role="status">
                    <span className="result-icon"><CircleX size={24} aria-hidden="true" /></span>
                    <div>
                      <strong>本题未作答，且没有复活卡</strong>
                      <p>未作答按答错处理，已失去后续答题资格</p>
                    </div>
                  </div>
                ) : (
                  <div className="result-card result-card--warning" role="status">
                    <span className="result-icon"><Ticket size={23} aria-hidden="true" /></span>
                    <div>
                      <strong>本题未作答，已使用 1 张复活卡</strong>
                      <p>未作答按答错处理，还剩 {me.revive_cards} 张复活卡</p>
                    </div>
                  </div>
                )}
                <p className="result-tally">
                  本题共 <strong>{totalAnswers}</strong> 人作答 · 答对 <strong>{correctAnswers}</strong> 人
                </p>
              </>
            ) : null}
          </article>
        )}
      </main>

      <Modal
        open={settlementOpen}
        onClose={() => {
          if (settlement) setDismissedSettlementAt(settlement.settled_at);
        }}
        title="本轮结算"
        size="lg"
        footer={
          <button
            type="button"
            className="btn btn-dark"
            onClick={() => {
              if (settlement) setDismissedSettlementAt(settlement.settled_at);
            }}
          >
            关闭
          </button>
        }
      >
        {settlement ? <RoundSummaryContent summary={settlement} /> : null}
      </Modal>

      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="答题记录"
        size="md"
      >
        <div className="history-body">
          {historyLoading && !history ? (
            <div className="history-state">
              <LoaderCircle className="spin" size={26} aria-hidden="true" />
              <p>正在读取你的答题记录…</p>
            </div>
          ) : historyError && !history ? (
            <div className="history-state">
              <CircleAlert size={26} aria-hidden="true" />
              <p role="alert">{historyError}</p>
              <button type="button" className="btn btn-soft btn-small" onClick={() => void loadHistory()} disabled={historyLoading}>
                重试
              </button>
            </div>
          ) : history && history.length === 0 ? (
            <div className="history-state">
              <History size={30} aria-hidden="true" />
              <h3>还没有答题记录</h3>
            </div>
          ) : history ? (
            <ol className="history-list">
              {history.map((record) => {
                const pending = record.is_correct === null;
                const correct = record.is_correct === true;
                return (
                  <li key={record.answer_id} className={`history-row${pending ? ' is-pending' : correct ? ' is-correct' : ' is-wrong'}`}>
                    <span className="history-no">第 {record.question_no} 题</span>
                    <div className="history-copy">
                      <p><strong>{record.selected_option}.</strong> {record.selected_content}</p>
                      <span className="history-status">
                        {pending ? <Hourglass size={14} aria-hidden="true" /> : correct ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
                        {pending ? '等待主持人公布' : correct ? '回答正确' : '回答错误'}
                      </span>
                    </div>
                    <span className="history-mark" aria-hidden="true">
                      {pending ? <Hourglass size={19} /> : correct ? <CircleCheck size={20} /> : <CircleX size={20} />}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : null}

          {history && historyLoading ? <p className="history-refreshing"><LoaderCircle className="spin" size={14} aria-hidden="true" />正在同步最新状态…</p> : null}
          {history && historyError ? (
            <div className="history-inline-error">
              <p className="form-error" role="alert"><CircleAlert size={17} aria-hidden="true" /><span>{historyError}</span></p>
              <button type="button" className="btn btn-soft btn-small" onClick={() => void loadHistory()} disabled={historyLoading}>重试</button>
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={logoutOpen}
        onClose={() => setLogoutOpen(false)}
        busy={loggingOut}
        title="切换答题者？"
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setLogoutOpen(false)} disabled={loggingOut}>取消</button>
            <button type="button" className="btn btn-dark" onClick={() => void confirmLogout()} disabled={loggingOut}>
              {loggingOut ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <LogOut size={18} aria-hidden="true" />}
              {loggingOut ? '正在退出…' : '退出并切换'}
            </button>
          </>
        }
      >
        <div className="confirm-body">
          <p className="field-help">
            退出后会清除本机登记，下一位答题者需要重新填写信息。普通关闭页面不会退出，下次打开会自动进入当前身份。
          </p>
          {logoutError ? (
            <p className="form-error" role="alert"><CircleAlert size={17} aria-hidden="true" /><span>{logoutError}</span></p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
