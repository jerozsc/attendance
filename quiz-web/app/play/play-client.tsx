'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel, Session } from '@supabase/supabase-js';
import { CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react';
import { Brand } from '@/components/brand';
import { friendlyMessage } from '@/lib/errors';
import { clearParticipantToken, getOrCreateParticipantToken, getParticipantToken } from '@/lib/participant-token';
import type { OptionKey } from '@/lib/rules';
import { getSupabaseBrowserClient } from '@/lib/supabase-browser';
import type { PlayState } from '@/lib/types';
import { AnswerRoom, type SyncState } from './answer-room';
import { RegistrationForm } from './registration-form';
import { SpectatorRoom } from './spectator-room';

type Phase = 'booting' | 'error' | 'register' | 'spectate' | 'ready';

type SelectionResult = { ok: boolean; error?: string };
type SelectionQueueItem = {
  questionId: string;
  option: OptionKey;
  resolve: (result: SelectionResult) => void;
};

// StrictMode mounts effects twice in development; share one sign-in attempt between mounts.
let sessionPromise: Promise<Session> | null = null;

function ensureAnonymousSession(): Promise<Session> {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    const supabase = getSupabaseBrowserClient();
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (data.session) return data.session;

    const signIn = await supabase.auth.signInAnonymously();
    if (signIn.error) throw signIn.error;
    if (!signIn.data.session) throw new Error('无法创建答题会话');
    return signIn.data.session;
  })().catch((error: unknown) => {
    sessionPromise = null;
    throw error;
  });
  return sessionPromise;
}

function isAutoFinalizeDue(state: PlayState): boolean {
  if (
    state.activity.status !== 'counting'
    || state.my_answer !== null
    || state.my_selection == null
    || !state.activity.countdown_end
  ) return false;
  const end = Date.parse(state.activity.countdown_end);
  const serverNow = Date.parse(state.server_now);
  return Number.isFinite(end) && Number.isFinite(serverNow) && end <= serverNow;
}

async function finalizeIfDue(
  supabase: ReturnType<typeof getSupabaseBrowserClient>,
  state: PlayState,
): Promise<PlayState> {
  if (!isAutoFinalizeDue(state)) return state;
  const { data, error } = await supabase.rpc('finalize_expired_answer');
  if (error || !data || typeof data !== 'object') return state;
  return data as PlayState;
}

async function fetchPlayState(supabase: ReturnType<typeof getSupabaseBrowserClient>): Promise<PlayState> {
  const { data, error } = await supabase.rpc('get_play_state');
  if (error) throw error;
  if (!data || typeof data !== 'object') throw new Error('服务端没有返回答题状态');
  return data as PlayState;
}

/** A returning browser first tries its durable device token before showing registration/spectator mode. */
async function readStateWithResume(supabase: ReturnType<typeof getSupabaseBrowserClient>): Promise<PlayState> {
  let next = await fetchPlayState(supabase);
  if (next.me) {
    if (!getParticipantToken()) {
      // Seed a durable token for browsers that registered before the token feature existed.
      const token = getOrCreateParticipantToken();
      const { data, error } = await supabase.rpc('remember_participant', { p_device_token: token });
      if (error || data !== true) clearParticipantToken();
    }
  } else {
    const token = getParticipantToken();
    if (token) {
      const { data, error } = await supabase.rpc('resume_participant', { p_device_token: token });
      if (error) throw error;
      if (data && typeof data === 'object') {
        next = await fetchPlayState(supabase);
      } else {
        clearParticipantToken();
      }
    }
  }
  return finalizeIfDue(supabase, next);
}

function BootScreen() {
  return (
    <div className="play-shell play-shell--centered">
      <header className="topbar play-topbar">
        <Brand href="/" />
      </header>
      <main className="connection-state" aria-live="polite">
        <div className="boot-orb" aria-hidden="true">
          <span className="orbit-ring orbit-ring--outer" />
          <span className="orbit-ring orbit-ring--middle" />
          <span className="boot-core"><LoaderCircle className="spin" size={28} /></span>
        </div>
        <h1>正在连接答题现场</h1>
      </main>
    </div>
  );
}

function BootError({ message }: { message: string }) {
  return (
    <div className="play-shell play-shell--centered">
      <header className="topbar play-topbar">
        <Brand href="/" />
      </header>
      <main className="connection-state">
        <div className="connection-icon connection-icon--error" aria-hidden="true">
          <CircleAlert size={30} />
        </div>
        <h1>暂时进不去答题现场</h1>
        <p className="connection-lead" role="alert">{message}</p>
        <button type="button" className="btn btn-accent btn-lg" onClick={() => window.location.reload()}>
          <RefreshCw size={18} aria-hidden="true" />
          重新连接
        </button>
        <p className="connection-foot">
          <Link href="/login">主持人入口</Link>
        </p>
      </main>
    </div>
  );
}

export default function PlayClient() {
  const [phase, setPhase] = useState<Phase>('booting');
  const [state, setState] = useState<PlayState | null>(null);
  const [bootError, setBootError] = useState('');
  const [sync, setSync] = useState<SyncState>('connecting');
  const [optimisticSelection, setOptimisticSelection] = useState<{ questionId: string; option: OptionKey } | null>(null);
  const [restoringIdentity, setRestoringIdentity] = useState(false);
  const restoringRef = useRef(false);
  const seqRef = useRef(0);
  const stateRef = useRef<PlayState | null>(null);
  const selectionQueueRef = useRef<SelectionQueueItem[]>([]);
  const selectionLoopRef = useRef<Promise<void> | null>(null);

  const applyState = useCallback((next: PlayState) => {
    stateRef.current = next;
    setState(next);
    if (next.me) {
      restoringRef.current = false;
      setRestoringIdentity(false);
    }
    setPhase(next.me ? 'ready' : (next.registration_open || restoringRef.current) ? 'register' : 'spectate');
  }, []);

  useEffect(() => {
    if (!optimisticSelection) return;
    if (
      !state
      || state.question?.id !== optimisticSelection.questionId
      || state.activity.status !== 'counting'
      || state.my_answer
    ) {
      setOptimisticSelection(null);
      return;
    }
    if (state.my_selection?.selected_option === optimisticSelection.option) {
      setOptimisticSelection(null);
    }
  }, [state, optimisticSelection]);

  const refreshState = useCallback(async (): Promise<PlayState | null> => {
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    try {
      const supabase = getSupabaseBrowserClient();
      const next = await readStateWithResume(supabase);
      if (seq !== seqRef.current) return null;
      applyState(next);
      return next;
    } catch {
      return null;
    }
  }, [applyState]);

  useEffect(() => {
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let supabase: ReturnType<typeof getSupabaseBrowserClient> | null = null;

    async function start() {
      try {
        supabase = getSupabaseBrowserClient();
        const session = await ensureAnonymousSession();
        if (cancelled) return;

        await supabase.realtime.setAuth(session.access_token);
        if (cancelled) return;

        const initialState = await readStateWithResume(supabase);
        if (cancelled) return;
        applyState(initialState);

        channel = supabase
          .channel(`quiz-activity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'activities' }, () => {
            void refreshState();
          })
          .subscribe((subscribeStatus: string) => {
            if (cancelled) return;
            if (subscribeStatus === 'SUBSCRIBED') setSync('live');
            else if (subscribeStatus === 'CHANNEL_ERROR' || subscribeStatus === 'TIMED_OUT' || subscribeStatus === 'CLOSED') setSync('polling');
          });
      } catch (caught) {
        if (!cancelled) {
          setBootError(friendlyMessage(caught));
          setPhase('error');
        }
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (channel && supabase) void supabase.removeChannel(channel);
    };
  }, [applyState, refreshState]);

  // Realtime is primary. While it is connecting/down, poll as a fallback; also catch up on tab focus.
  useEffect(() => {
    if (phase !== 'ready' && phase !== 'register' && phase !== 'spectate') return;
    const delay = sync === 'live' ? 20000 : 2500;
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') void refreshState();
    };
    const timer = window.setInterval(refreshIfVisible, delay);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [phase, sync, refreshState]);

  const handleRegistered = useCallback(async () => {
    const next = await refreshState();
    return next !== null;
  }, [refreshState]);

  const beginRestore = useCallback(() => {
    restoringRef.current = true;
    setRestoringIdentity(true);
    setPhase('register');
  }, []);

  const cancelRestore = useCallback(() => {
    restoringRef.current = false;
    setRestoringIdentity(false);
    setPhase('spectate');
  }, []);

  const handleSubmitAnswer = useCallback(
    async (option: OptionKey): Promise<{ ok: boolean; error?: string }> => {
      if (!state?.question || !state.me) return { ok: false, error: '题目尚未准备好，请稍后重试' };
      try {
        const supabase = getSupabaseBrowserClient();
        const { data, error } = await supabase.rpc('submit_answer', {
          p_question_id: state.question.id,
          p_option: option,
        });
        if (error) return { ok: false, error: friendlyMessage(error) };
        if (!data || typeof data !== 'object') return { ok: false, error: '提交失败，请重试' };
        // Invalidate any in-flight poll that might still carry the pre-submission state.
        seqRef.current += 1;
        applyState(data as PlayState);
        return { ok: true };
      } catch (caught) {
        return { ok: false, error: friendlyMessage(caught) };
      }
    },
    [state, applyState],
  );

  const pumpSelectionQueue = useCallback(async () => {
    while (selectionQueueRef.current.length > 0) {
      const item = selectionQueueRef.current[0];
      const hasNewer = selectionQueueRef.current.slice(1).some((entry) => entry.questionId === item.questionId);

      // Fast consecutive clicks only need the latest option for this question.
      if (hasNewer) {
        selectionQueueRef.current.shift();
        item.resolve({ ok: true });
        continue;
      }

      const current = stateRef.current;
      if (
        !current
        || current.question?.id !== item.questionId
        || current.my_answer
        || current.activity.status !== 'counting'
      ) {
        selectionQueueRef.current.shift();
        setOptimisticSelection((selection) =>
          selection?.questionId === item.questionId && selection.option === item.option ? null : selection,
        );
        item.resolve({ ok: false, error: '当前题目不可作答，请刷新页面' });
        continue;
      }

      try {
        const supabase = getSupabaseBrowserClient();
        const { data, error } = await supabase.rpc('save_selection', {
          p_question_id: item.questionId,
          p_option: item.option,
        });
        if (error) throw error;
        if (!data || typeof data !== 'object') throw new Error('选择失败，请重试');
        selectionQueueRef.current.shift();

        // A newer click or a submitted answer makes this response stale; never overwrite it.
        const latest = stateRef.current;
        if (
          selectionQueueRef.current.length === 0
          && latest?.question?.id === item.questionId
          && !latest.my_answer
          && latest.activity.status === 'counting'
        ) {
          seqRef.current += 1;
          applyState(data as PlayState);
        }
        item.resolve({ ok: true });
      } catch (caught) {
        selectionQueueRef.current.shift();
        const hasNewerForQuestion = selectionQueueRef.current.some((entry) => entry.questionId === item.questionId);
        if (!hasNewerForQuestion) {
          setOptimisticSelection((selection) =>
            selection?.questionId === item.questionId && selection.option === item.option ? null : selection,
          );
        }
        item.resolve({ ok: false, error: friendlyMessage(caught) });
      }
    }
    selectionLoopRef.current = null;
  }, [applyState]);

  const handleSelectOption = useCallback(
    (option: OptionKey): Promise<SelectionResult> => {
      const questionId = stateRef.current?.question?.id;
      if (!questionId || !stateRef.current?.me) {
        return Promise.resolve({ ok: false, error: '题目尚未准备好，请稍后重试' });
      }

      setOptimisticSelection({ questionId, option });
      return new Promise((resolve) => {
        selectionQueueRef.current.push({ questionId, option, resolve });
        if (!selectionLoopRef.current) {
          selectionLoopRef.current = Promise.resolve().then(pumpSelectionQueue);
        }
      });
    },
    [pumpSelectionQueue],
  );

  const handleFinalizeExpired = useCallback(async (): Promise<boolean> => {
    try {
      // Let the latest rapid selection reach PostgreSQL before auto-finalizing it.
      if (selectionLoopRef.current) await selectionLoopRef.current;
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase.rpc('finalize_expired_answer');
      if (error || !data || typeof data !== 'object') return false;
      seqRef.current += 1;
      applyState(data as PlayState);
      return true;
    } catch {
      return false;
    }
  }, [applyState]);

  if (phase === 'booting') return <BootScreen />;
  if (phase === 'error') return <BootError message={bootError} />;
  if (phase === 'register') {
    return (
      <RegistrationForm
        onRegistered={handleRegistered}
        onBack={restoringIdentity && state && !state.registration_open ? cancelRestore : undefined}
      />
    );
  }
  if (phase === 'spectate' && state) return <SpectatorRoom state={state} sync={sync} onRestore={beginRestore} />;
  if (!state?.me) return <BootScreen />;

  return (
    <AnswerRoom
      state={
        optimisticSelection
        && state.question?.id === optimisticSelection.questionId
        && state.activity.status === 'counting'
        && !state.my_answer
          ? {
              ...state,
              my_selection: { selected_option: optimisticSelection.option, selected_at: state.server_now },
            }
          : state
      }
      sync={sync}
      onSubmit={handleSubmitAnswer}
      onSelectOption={handleSelectOption}
      onFinalizeExpired={handleFinalizeExpired}
    />
  );
}
