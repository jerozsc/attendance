'use client';

import { Check, Trophy } from 'lucide-react';
import { Celebration } from '@/components/celebration';
import { formatMoney } from '@/lib/rules';
import type { RoundSummary } from '@/lib/types';

export function RoundSummaryContent({ summary }: { summary: RoundSummary }) {
  const celebrate = summary.question_count > 0 && summary.qualified_count > 0;

  return (
    <div className="round-summary">
      <Celebration active={celebrate} />

      {summary.question_count === 0 ? (
        <div className="summary-state">
          <Trophy size={30} aria-hidden="true" />
          <p>本轮还没有发布题目</p>
        </div>
      ) : (
        <>
          <div className="summary-hero">
            <div className="summary-trophy" aria-hidden="true">
              <Trophy size={30} />
            </div>
            <p className="summary-title">全部通关</p>
            <p className="summary-count" aria-label={`全部通关 ${summary.qualified_count} 人`}>
              <strong>{summary.qualified_count}</strong>
              <span>人</span>
            </p>
          </div>

          <div className="summary-prize">
            <div>
              <small>本轮金额</small>
              <strong>¥{formatMoney(summary.prize_pool)}</strong>
            </div>
            {summary.qualified_count > 0 ? (
              <div>
                <small>每人获得</small>
                <strong>¥{formatMoney(summary.per_person_amount)}</strong>
              </div>
            ) : null}
          </div>

          {summary.qualified_count > 0 ? (
            <ul className="summary-list" aria-label="本轮全部通关的答题者">
              {summary.participants.map((participant) => (
                <li key={participant.id} className="summary-row">
                  <span className="summary-avatar" aria-hidden="true">
                    {participant.name.trim().slice(0, 1)}
                  </span>
                  <span className="summary-person">
                    <strong>{participant.name}</strong>
                    <small>{participant.department} · 工号 {participant.employee_no}</small>
                  </span>
                  <span className="summary-check" aria-hidden="true">
                    <Check size={18} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="summary-empty">本轮暂无全部通关的答题者</p>
          )}
        </>
      )}
    </div>
  );
}
