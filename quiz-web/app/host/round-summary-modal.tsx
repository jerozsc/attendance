'use client';

import { useEffect, useState } from 'react';
import { CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react';
import { Modal } from '@/components/modal';
import { RoundSummaryContent } from '@/components/round-summary-content';
import type { RoundSummary } from '@/lib/types';
import { settleRoundAction } from './actions';

export function RoundSummaryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [summary, setSummary] = useState<RoundSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [requestKey, setRequestKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSummary(null);
    setError('');
    setLoading(true);

    settleRoundAction()
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setSummary(result.data);
        else setError(result.error);
      })
      .catch(() => {
        if (!cancelled) setError('结算失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, requestKey]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="结算本轮"
      size="lg"
      footer={
        <button type="button" className="btn btn-dark" onClick={onClose}>
          关闭
        </button>
      }
    >
      {loading ? (
        <div className="summary-state" role="status">
          <LoaderCircle className="spin" size={28} aria-hidden="true" />
          <p>正在结算本轮…</p>
        </div>
      ) : error ? (
        <div className="summary-state">
          <CircleAlert size={28} aria-hidden="true" />
          <p role="alert">{error}</p>
          <button
            type="button"
            className="btn btn-soft btn-small"
            onClick={() => setRequestKey((value) => value + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" />
            重试
          </button>
        </div>
      ) : summary ? (
        <RoundSummaryContent summary={summary} />
      ) : null}
    </Modal>
  );
}
