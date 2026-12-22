'use client';

import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useEffect } from 'react';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastData {
  id: number;
  tone: ToastTone;
  message: string;
}

export function Toast({ toast, onDismiss }: { toast: ToastData | null; onDismiss: (id: number) => void }) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), toast.tone === 'error' ? 6000 : 3500);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;
  const Icon = toast.tone === 'success' ? CircleCheck : toast.tone === 'error' ? CircleAlert : Info;

  return (
    <div className="toast-region">
      <div className={`toast toast--${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
        <Icon size={19} aria-hidden="true" />
        <span>{toast.message}</span>
        <button type="button" aria-label="关闭提示" onClick={() => onDismiss(toast.id)}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
