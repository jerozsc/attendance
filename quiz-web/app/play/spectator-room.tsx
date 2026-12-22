'use client';

import { useState, type CSSProperties } from 'react';
import { CircleCheck, Eye, Hourglass, IdCard, LoaderCircle } from 'lucide-react';
import { Brand } from '@/components/brand';
import { Modal } from '@/components/modal';
import { RoundSummaryContent } from '@/components/round-summary-content';
import { formatQuestionNumber, percentage, remainingSeconds } from '@/lib/rules';
import type { PlayState } from '@/lib/types';
import { useServerClockOffset, useTicker } from '@/lib/use-clock';
import type { SyncState } from './answer-room';

const SYNC_COPY: Record<SyncState, string> = {
  live: '实时同步',
  connecting: '正在连接',
  polling: '自动刷新中',
};

/**
 * A visitor who did not register before this round's first question is published
 * stays in read-only spectator mode. Registration opens again after host reset.
 */
export function SpectatorRoom({
  state,
  sync,
  onRestore,
}: {
  state: PlayState;
  sync: SyncState;
  onRestore: () => void;
}) {
  const { activity, question, review, settlement } = state;
  const status = activity.status;
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);
  const offset = useServerClockOffset(state.server_now);
  const tick = useTicker(status === 'counting', state.server_now);
  const now = tick + offset;
  const remaining = status === 'counting' ? remainingSeconds(activity.countdown_end, now) : 0;
  const progress = status === 'counting'
    ? Math.max(0, Math.min(100, (remaining / Math.max(1, activity.duration_seconds)) * 100))
    : 0;
  const settlementOpen = Boolean(settlement && settlement.settled_at !== dismissedAt);
  const correctOption = status === 'reviewing' ? (review?.correct_option ?? null) : null;
  const totalAnswers = review ? Number(review.total_count ?? 0) : 0;

  function dismissSettlement() {
    if (settlement) setDismissedAt(settlement.settled_at);
  }

  return (
    <div className="play-shell play-shell--room">
      <header className="topbar play-topbar">
        <Brand href="/" />
        <div className="play-topbar-right">
          <span className={`sync-chip sync-chip--${sync}`} title="观赛模式也会自动同步题目与答案">
            <span className="status-dot" aria-hidden="true" />
            {SYNC_COPY[sync]}
          </span>
        </div>
      </header>

      <main className="play-main">
        <section className="spectator-banner" role="status">
          <Eye size={20} aria-hidden="true" />
          <div>
            <strong>观赛模式</strong>
            <span>本轮答题已经开始，未登记人员只能观看，不能作答。主持人初始化后可登记下一轮。</span>
          </div>
          <button type="button" className="btn btn-dark btn-small spectator-restore" onClick={onRestore}>
            <IdCard size={16} aria-hidden="true" />
            已登记过？恢复身份
          </button>
        </section>

        {status === 'waiting' ? (
          <section className="waiting-card" aria-live="polite">
            <div className="waiting-orbit" aria-hidden="true">
              <span className="orbit-ring orbit-ring--outer" />
              <span className="orbit-ring orbit-ring--middle" />
              <span className="waiting-core"><Hourglass size={30} /></span>
            </div>
            <h1>等待主持人开始本轮</h1>
          </section>
        ) : !question ? (
          <section className="waiting-card waiting-card--compact" aria-live="polite">
            <span className="waiting-core"><LoaderCircle className="spin" size={28} aria-hidden="true" /></span>
            <h1>正在同步题目</h1>
          </section>
        ) : (
          <article className={`question-panel is-spectator${status === 'reviewing' ? ' is-reviewed' : ''}`}>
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

            <div className="answer-options" role="group" aria-label="观赛题目选项">
              {question.options.map((option) => {
                const isCorrect = status === 'reviewing' && correctOption === option.key;
                const count = review ? Number(review.option_counts?.[option.key] ?? 0) : 0;
                const share = percentage(count, totalAnswers);
                let className = 'answer-option';
                if (isCorrect) className += ' is-correct';
                else if (status === 'reviewing') className += ' is-dim';

                return (
                  <div key={option.key} className={className} aria-label={`选项 ${option.key}`}>
                    <span className="answer-option-main">
                      <span className="answer-option-key">{option.key}</span>
                      <span className="answer-option-text">{option.text}</span>
                      <span className="answer-option-mark">
                        {isCorrect ? <CircleCheck size={22} aria-label="正确答案" /> : null}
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
                  </div>
                );
              })}
            </div>

            {status === 'reviewing' && review ? (
              <p className="result-tally spectator-tally">
                本题共 <strong>{totalAnswers}</strong> 人作答 · 答对 <strong>{Number(review.option_counts?.[correctOption ?? ''] ?? 0)}</strong> 人
              </p>
            ) : null}
          </article>
        )}
      </main>

      <Modal
        open={settlementOpen}
        onClose={dismissSettlement}
        title="本轮结算"
        size="lg"
        footer={
          <button type="button" className="btn btn-dark" onClick={dismissSettlement}>
            关闭
          </button>
        }
      >
        {settlement ? <RoundSummaryContent summary={settlement} /> : null}
      </Modal>
    </div>
  );
}
