'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Banknote, CircleAlert, Clock3, LoaderCircle, Plus, RotateCcw, Ticket, Trash2 } from 'lucide-react';
import { Modal } from '@/components/modal';
import {
  DURATION_PRESETS,
  MAX_DURATION,
  MAX_OPTION_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_REVIVE_CARDS,
  MIN_DURATION,
  MIN_REVIVE_CARDS,
  REVIVE_PRESETS,
  emptyDraft,
  formatMoney,
  parseIntegerInRange,
  parsePrizeAmount,
  validateQuestionDraft,
  type OptionKey,
  type QuestionDraft,
} from '@/lib/rules';
import type { ActionResult, HostGroup, HostQuestion } from '@/lib/types';
import {
  createQuestionAction,
  deleteQuestionAction,
  resetActivityAction,
  setDurationAction,
  setPrizePoolAction,
  setReviveCardsAction,
  updateQuestionAction,
} from './actions';

interface BaseModalProps {
  open: boolean;
  onClose: () => void;
  onDone: (result: ActionResult, successMessage: string) => void;
}

function Spinner() {
  return <LoaderCircle className="spin" size={18} aria-hidden="true" />;
}

function InlineError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="form-error" role="alert">
      <CircleAlert size={17} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export function QuestionModal({
  open,
  onClose,
  onDone,
  groupId,
  groupName,
  question = null,
  groups = [],
  canRegroup = false,
}: BaseModalProps & {
  groupId: string | null;
  groupName?: string;
  question?: HostQuestion | null;
  groups?: HostGroup[];
  canRegroup?: boolean;
}) {
  const editing = Boolean(question);
  const [draft, setDraft] = useState<QuestionDraft>(() => {
    if (!question) return emptyDraft();
    const texts = Object.fromEntries(question.options.map((option) => [option.key, option.text]));
    return {
      content: question.content,
      options: (['A', 'B', 'C', 'D'] as OptionKey[]).map((key) => ({ key, text: texts[key] ?? '' })),
      correctAnswer: question.correct_option,
    };
  });
  const [selectedGroupId, setSelectedGroupId] = useState(question?.group_id ?? groupId ?? groups[0]?.id ?? '');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  function updateContent(content: string) {
    setDraft((previous) => ({ ...previous, content }));
    if (error) setError('');
  }

  function updateOption(key: OptionKey, text: string) {
    setDraft((previous) => {
      const options = previous.options.map((option) => (option.key === key ? { ...option, text } : option));
      let correctAnswer = previous.correctAnswer;
      if (correctAnswer === key && !text.trim()) {
        const fallback = options.find((option) => option.text.trim());
        if (fallback) correctAnswer = fallback.key;
      }
      return { ...previous, options, correctAnswer };
    });
    if (error) setError('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const validation = validateQuestionDraft(draft);
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setError('');
    setPending(true);
    try {
      const targetGroupId = editing ? selectedGroupId : groupId;
      const result = editing && question
        ? await updateQuestionAction(question.id, validation.value, targetGroupId)
        : await createQuestionAction(validation.value, targetGroupId);
      if (result.ok) {
        onDone(
          result,
          editing
            ? '题目已修改'
            : groupName
              ? `题目已保存到「${groupName}」`
              : '题目已保存到题库',
        );
      } else {
        setError(result.error);
      }
    } catch {
      setError('保存失败，请检查网络后重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={pending}
      title={editing ? '修改题目' : '添加题目'}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>取消</button>
          <button type="submit" form="question-form" className="btn btn-accent" disabled={pending}>
            {pending ? <Spinner /> : <Plus size={18} aria-hidden="true" />}
            {pending ? '保存中…' : editing ? '保存修改' : '保存题目'}
          </button>
        </>
      }
    >
      <form id="question-form" className="question-form" onSubmit={handleSubmit} noValidate>
        {editing ? (
          <label className="field question-group-field">
            <span className="field-label">所属题组</span>
            <select
              className="text-input"
              value={selectedGroupId}
              onChange={(event) => setSelectedGroupId(event.target.value)}
              disabled={pending || !canRegroup}
              title={!canRegroup ? '本轮已经开始或题目已发布，初始化下一轮后可调整题组' : undefined}
            >
              {groups.map((group) => (
                <option key={group.id} value={group.id}>{group.name}</option>
              ))}
            </select>
            {!canRegroup ? (
              <span className="field-hint">本轮进行中，暂不能调整所属题组；初始化进入下一轮后可改。</span>
            ) : null}
          </label>
        ) : (
          <p className="question-target">
            添加到题组：<strong>{groupName ?? '当前题组'}</strong>
          </p>
        )}
        <label className="field">
          <span className="field-label">
            题目内容
            <span className="field-hint">{draft.content.length} / {MAX_QUESTION_LENGTH}</span>
          </span>
          <textarea
            className="text-input textarea"
            value={draft.content}
            onChange={(event) => updateContent(event.target.value)}
            placeholder="请输入题目内容"
            rows={3}
            maxLength={MAX_QUESTION_LENGTH}
            disabled={pending}
            data-autofocus
          />
        </label>

        <fieldset className="field option-builder">
          <legend className="field-label">选项</legend>
          <div className="draft-options">
            {draft.options.map((option) => (
              <label className="draft-option" key={option.key}>
                <span className="draft-option-key" aria-hidden="true">{option.key}</span>
                <input
                  className="text-input draft-option-input"
                  type="text"
                  value={option.text}
                  onChange={(event) => updateOption(option.key, event.target.value)}
                  placeholder={`输入选项 ${option.key} 的内容`}
                  aria-label={`选项 ${option.key}`}
                  maxLength={MAX_OPTION_LENGTH}
                  disabled={pending}
                />
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="field correct-picker">
          <legend className="field-label">正确答案</legend>
          <div className="key-options">
            {draft.options.map((option) => {
              const active = draft.correctAnswer === option.key;
              const unavailable = !option.text.trim();
              return (
                <label
                  key={option.key}
                  className={`key-option${active ? ' is-active' : ''}${unavailable ? ' is-unavailable' : ''}`}
                >
                  <input
                    type="radio"
                    name="correctAnswer"
                    value={option.key}
                    checked={active}
                    onChange={() => {
                      setDraft((previous) => ({ ...previous, correctAnswer: option.key }));
                      if (error) setError('');
                    }}
                    disabled={pending || (unavailable && !active)}
                    className="sr-only"
                  />
                  <span className="key-option-letter">{option.key}</span>
                  {active ? <span className="key-option-note">正确答案</span> : null}
                </label>
              );
            })}
          </div>
        </fieldset>

        <InlineError message={error} />
      </form>
    </Modal>
  );
}

export function DurationModal({ open, onClose, onDone, current }: BaseModalProps & { current: number }) {
  const [value, setValue] = useState(String(current));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  function choose(seconds: number) {
    setValue(String(seconds));
    if (error) setError('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const seconds = parseIntegerInRange(value, MIN_DURATION, MAX_DURATION);
    if (seconds === null) {
      setError('时间范围应为 5–120 秒');
      return;
    }
    setError('');
    setPending(true);
    try {
      const result = await setDurationAction(seconds);
      if (result.ok) onDone(result, `答题时间已设为 ${seconds} 秒`);
      else setError(result.error);
    } catch {
      setError('保存失败，请检查网络后重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={pending}
      title="设置题目时间"
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>取消</button>
          <button type="submit" form="duration-form" className="btn btn-accent" disabled={pending}>
            {pending ? <Spinner /> : <Clock3 size={18} aria-hidden="true" />}
            {pending ? '保存中…' : '保存设置'}
          </button>
        </>
      }
    >
      <form id="duration-form" className="stack-form" onSubmit={handleSubmit} noValidate>
        <div className="form-section">
          <p className="field-label">常用时间（秒）</p>
          <div className="preset-grid preset-grid--six">
            {DURATION_PRESETS.map((seconds) => (
              <button
                type="button"
                key={seconds}
                className={`preset-btn${value === String(seconds) ? ' is-active' : ''}`}
                aria-pressed={value === String(seconds)}
                onClick={() => choose(seconds)}
                disabled={pending}
              >
                {seconds} 秒
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span className="field-label">自定义时间（5–120 秒）</span>
          <span className="input-with-suffix">
            <input
              className="text-input"
              type="number"
              inputMode="numeric"
              min={MIN_DURATION}
              max={MAX_DURATION}
              step={1}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError('');
              }}
              disabled={pending}
            />
            <span className="input-suffix">秒</span>
          </span>
        </label>

        <InlineError message={error} />
      </form>
    </Modal>
  );
}

export function PrizeModal({
  open,
  onClose,
  onDone,
  current,
  initialRequired = false,
}: BaseModalProps & { current: number; initialRequired?: boolean }) {
  const [value, setValue] = useState(String(current));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const normalized = parsePrizeAmount(value);
    if (normalized === null) {
      setError('本轮金额应为 0–1000000 元，最多两位小数');
      return;
    }
    setError('');
    setPending(true);
    try {
      const result = await setPrizePoolAction(normalized);
      if (result.ok) onDone(result, `本轮金额已设为 ¥${formatMoney(normalized)}`);
      else setError(result.error);
    } catch {
      setError('保存失败，请检查网络后重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={pending}
      title="设置本轮金额"
      subtitle={initialRequired ? '本轮已初始化，先设置金额再开始答题' : undefined}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>取消</button>
          <button type="submit" form="prize-form" className="btn btn-accent" disabled={pending}>
            {pending ? <Spinner /> : <Banknote size={18} aria-hidden="true" />}
            {pending ? '保存中…' : '保存金额'}
          </button>
        </>
      }
    >
      <form id="prize-form" className="stack-form" onSubmit={handleSubmit} noValidate>
        {initialRequired ? (
          <p className="prize-required-note" role="status">
            <Banknote size={18} aria-hidden="true" />
            <span>请先设置并保存本轮金额；保存后才能发布本轮题目。</span>
          </p>
        ) : null}
        <label className="field">
          <span className="field-label">本轮金额</span>
          <span className="input-with-suffix">
            <input
              className="text-input"
              type="number"
              inputMode="decimal"
              min={0}
              max={1000000}
              step="0.01"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError('');
              }}
              disabled={pending}
              data-autofocus
            />
            <span className="input-suffix">元</span>
          </span>
        </label>
        <p className="field-help">全部通关者平分本轮金额，含使用复活卡通关的答题者。</p>
        <InlineError message={error} />
      </form>
    </Modal>
  );
}

export function ReviveModal({ open, onClose, onDone }: BaseModalProps) {
  const [employeeNo, setEmployeeNo] = useState('');
  const [preset, setPreset] = useState(String(REVIVE_PRESETS[0]));
  const [customCount, setCustomCount] = useState(String(REVIVE_PRESETS[0]));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const no = employeeNo.trim();
    if (!no) {
      setError('请输入工号');
      return;
    }
    if (no.length > 50) {
      setError('工号最多 50 个字符');
      return;
    }
    const rawCount = preset === 'custom' ? customCount : preset;
    const count = parseIntegerInRange(rawCount, MIN_REVIVE_CARDS, MAX_REVIVE_CARDS);
    if (count === null) {
      setError('复活卡数量应为 1–100 张');
      return;
    }
    setError('');
    setPending(true);
    try {
      const result = await setReviveCardsAction(no, count);
      if (result.ok) onDone(result, `已为工号 ${no} 设置 ${count} 张复活卡`);
      else setError(result.error);
    } catch {
      setError('保存失败，请检查网络后重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={pending}
      title="设置复活卡"
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>取消</button>
          <button type="submit" form="revive-form" className="btn btn-accent" disabled={pending}>
            {pending ? <Spinner /> : <Ticket size={18} aria-hidden="true" />}
            {pending ? '保存中…' : '确认发放'}
          </button>
        </>
      }
    >
      <form id="revive-form" className="stack-form" onSubmit={handleSubmit} noValidate>
        <label className="field">
          <span className="field-label">用户工号</span>
          <input
            className="text-input"
            type="text"
            value={employeeNo}
            onChange={(event) => {
              setEmployeeNo(event.target.value);
              if (error) setError('');
            }}
            placeholder="请输入用户工号"
            maxLength={50}
            autoCapitalize="characters"
            spellCheck={false}
            disabled={pending}
            data-autofocus
          />
        </label>

        <fieldset className="field revive-picker">
          <legend className="field-label">复活卡数量</legend>
          <div className="preset-grid preset-grid--six">
            {REVIVE_PRESETS.map((count) => (
              <button
                type="button"
                key={count}
                className={`preset-btn${preset === String(count) ? ' is-active' : ''}`}
                aria-pressed={preset === String(count)}
                onClick={() => {
                  setPreset(String(count));
                  if (error) setError('');
                }}
                disabled={pending}
              >
                {count} 张
              </button>
            ))}
            <button
              type="button"
              className={`preset-btn${preset === 'custom' ? ' is-active' : ''}`}
              aria-pressed={preset === 'custom'}
              onClick={() => {
                setPreset('custom');
                if (error) setError('');
              }}
              disabled={pending}
            >
              自定义
            </button>
          </div>
          {preset === 'custom' ? (
            <label className="field custom-revive-field">
              <span className="sr-only">自定义复活卡数量</span>
              <span className="input-with-suffix">
                <input
                  className="text-input"
                  type="number"
                  inputMode="numeric"
                  min={MIN_REVIVE_CARDS}
                  max={MAX_REVIVE_CARDS}
                  step={1}
                  value={customCount}
                  onChange={(event) => {
                    setCustomCount(event.target.value);
                    if (error) setError('');
                  }}
                  placeholder="1–100"
                  disabled={pending}
                />
                <span className="input-suffix">张</span>
              </span>
            </label>
          ) : null}
        </fieldset>

        <InlineError message={error} />
      </form>
    </Modal>
  );
}

export function ResetModal({ open, onClose, onDone }: BaseModalProps) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const animations: { cancel: () => unknown }[] = [];
    void (async () => {
      const { animate, stagger } = await import('animejs');
      if (cancelled || !dialogRef.current) return;
      const root = dialogRef.current;
      const mark = root.querySelector<HTMLElement>('.reset-hero-mark');
      if (mark) {
        animations.push(animate(mark, {
          scale: [0.65, 1],
          rotate: [-24, -3],
          opacity: [0, 1],
          duration: 560,
          ease: 'outBack',
        }));
      }
      animations.push(animate(root.querySelectorAll('.reset-impact-card, .reset-prize-callout'), {
        opacity: [0, 1],
        y: [12, 0],
        duration: 420,
        delay: stagger(70, { start: 130 }),
        ease: 'outCubic',
      }));
    })();
    return () => {
      cancelled = true;
      animations.forEach((animation) => animation.cancel());
    };
  }, [open]);

  async function confirm() {
    if (pending) return;
    setError('');
    setPending(true);
    try {
      const result = await resetActivityAction();
      if (result.ok) onDone(result, '活动已初始化，所有答题者回到等待状态');
      else setError(result.error);
    } catch {
      setError('初始化失败，请检查网络后重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={pending}
      title="初始化本场活动"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>取消</button>
          <button type="button" className="btn btn-danger" onClick={confirm} disabled={pending}>
            {pending ? <Spinner /> : <RotateCcw size={18} aria-hidden="true" />}
            {pending ? '初始化中…' : '确认初始化'}
          </button>
        </>
      }
    >
      <div ref={dialogRef} className="reset-redesign">
        <div className="reset-hero">
          <div className="reset-hero-mark" aria-hidden="true"><RotateCcw size={28} /></div>
          <div className="reset-hero-copy">
            <span className="reset-eyebrow">新一轮准备</span>
            <h3>结束本场，开启下一轮</h3>
            <p>初始化后本场立即结束，所有答题者回到等待状态。</p>
          </div>
        </div>

        <div className="reset-impact-grid">
          <section className="reset-impact-card reset-impact-card--clear">
            <h4><span className="reset-impact-dot" aria-hidden="true" />会清空</h4>
            <ul>
              <li>本场答题记录与已公布结果</li>
              <li>当前题目和倒计时</li>
              <li>本轮金额设置</li>
            </ul>
          </section>
          <section className="reset-impact-card reset-impact-card--keep">
            <h4><span className="reset-impact-dot" aria-hidden="true" />会保留</h4>
            <ul>
              <li>题库、题组与正确答案</li>
              <li>答题时间设置与剩余复活卡</li>
              <li>恢复所有答题者的答题资格</li>
            </ul>
          </section>
        </div>

        <div className="reset-prize-callout">
          <Banknote size={19} aria-hidden="true" />
          <div>
            <strong>下一步先设置本轮金额</strong>
            <span>初始化完成后会自动弹出金额设置，保存后才能发布题目。</span>
          </div>
        </div>
        <InlineError message={error} />
      </div>
    </Modal>
  );
}

export function DeleteModal({ open, onClose, onDone, question }: BaseModalProps & { question: HostQuestion | null }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function confirm() {
    if (pending || !question) return;
    setError('');
    setPending(true);
    try {
      const result = await deleteQuestionAction(question.id);
      if (result.ok) onDone(result, '题目已删除');
      else setError(result.error);
    } catch {
      setError('删除失败，请检查网络后重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={pending}
      tone="danger"
      title="删除这道题目？"
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>取消</button>
          <button type="button" className="btn btn-danger" onClick={confirm} disabled={pending || !question}>
            {pending ? <Spinner /> : <Trash2 size={18} aria-hidden="true" />}
            {pending ? '删除中…' : '确认删除'}
          </button>
        </>
      }
    >
      <div className="confirm-body">
        <div className="danger-seal danger-seal--small" aria-hidden="true"><Trash2 size={23} /></div>
        {question ? <p className="confirm-quote">{question.content}</p> : null}
        <ul className="effect-list">
          <li>题目及其正确答案会被永久移除</li>
          <li>这道题已有的答题记录和统计也会一并清除</li>
        </ul>
        <InlineError message={error} />
      </div>
    </Modal>
  );
}
