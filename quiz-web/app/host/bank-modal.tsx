'use client';

import { useState, type FormEvent } from 'react';
import { CircleAlert, FolderPlus, LoaderCircle, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Modal } from '@/components/modal';
import type { ActionResult, HostGroup, HostQuestion } from '@/lib/types';
import { createGroupAction, deleteGroupAction, deleteQuestionAction } from './actions';

interface BankModalProps {
  open: boolean;
  groups: HostGroup[];
  questions: HostQuestion[];
  selectedGroupId: string | null;
  currentQuestionId: string | null;
  onSelectGroup: (groupId: string) => void;
  onAddQuestion: (groupId: string) => void;
  onEditQuestion: (question: HostQuestion) => void;
  onChanged: (result: ActionResult, successMessage: string) => void;
  onClose: () => void;
}

async function playRowAnimation(questionId: string, direction: 'out' | 'in') {
  if (typeof document === 'undefined') return;
  const row = document.querySelector<HTMLElement>(`[data-question-row="${questionId}"]`);
  if (!row) return;
  const { animate } = await import('animejs');
  await new Promise<void>((resolve) => {
    animate(row, direction === 'out'
      ? { opacity: [1, 0], x: [0, 28], scale: [1, 0.96], duration: 220, ease: 'inQuad', onComplete: () => resolve() }
      : { opacity: [0, 1], x: [28, 0], scale: [0.96, 1], duration: 280, ease: 'outBack', onComplete: () => resolve() });
  });
}

export function BankModal({
  open,
  groups,
  questions,
  selectedGroupId,
  currentQuestionId,
  onSelectGroup,
  onAddQuestion,
  onEditQuestion,
  onChanged,
  onClose,
}: BankModalProps) {
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const selectedGroup = groups.find((group) => group.id === selectedGroupId) ?? groups[0] ?? null;
  const selectedQuestions = selectedGroup
    ? questions.filter((question) => question.group_id === selectedGroup.id)
    : [];

  async function createGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy('create-group');
    try {
      const result = await createGroupAction(newName);
      if (result.ok) {
        const created = result.data.groups.find((group) => !groups.some((old) => old.id === group.id));
        if (created) onSelectGroup(created.id);
        setNewName('');
      }
      onChanged(result, '题组已添加');
    } catch {
      onChanged({ ok: false, error: '新建题组失败，请检查网络后重试' }, '');
    } finally {
      setBusy(null);
    }
  }

  async function removeSelectedGroup() {
    if (!selectedGroup || busy) return;
    setBusy('delete-group');
    try {
      const result = await deleteGroupAction(selectedGroup.id);
      if (result.ok) {
        const remaining = result.data.groups[0];
        if (remaining) onSelectGroup(remaining.id);
      }
      onChanged(result, '空题组已删除');
    } catch {
      onChanged({ ok: false, error: '删除题组失败，请检查网络后重试' }, '');
    } finally {
      setBusy(null);
    }
  }

  async function removeQuestion(question: HostQuestion) {
    if (busy) return;
    setBusy(`delete:${question.id}`);
    try {
      await playRowAnimation(question.id, 'out');
      const result = await deleteQuestionAction(question.id);
      if (result.ok) {
        setDeleteTargetId(null);
        onChanged(result, '题目已删除');
      } else {
        await playRowAnimation(question.id, 'in');
        onChanged(result, '');
      }
    } catch {
      await playRowAnimation(question.id, 'in');
      onChanged({ ok: false, error: '删除题目失败，请检查网络后重试' }, '');
    } finally {
      setBusy(null);
    }
  }

  function chooseSelectedGroup() {
    if (!selectedGroup) return;
    onSelectGroup(selectedGroup.id);
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy !== null}
      title="题库管理"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy !== null}>
            关闭
          </button>
          <button
            type="button"
            className="btn btn-accent"
            onClick={chooseSelectedGroup}
            disabled={!selectedGroup || busy !== null}
          >
            选择该题组
          </button>
        </>
      }
    >
      <div className="bank-manager">
        <section className="bank-manager-section" aria-label="题组管理">
          <div className="bank-manager-title">
            <h3>题组 <span className="count-badge">{groups.length}</span></h3>
          </div>
          <div className="group-tabs" role="tablist" aria-label="选择题组">
            {groups.map((group) => {
              const active = group.id === selectedGroup?.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`group-tab${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setDeleteTargetId(null);
                    onSelectGroup(group.id);
                  }}
                  disabled={busy !== null}
                >
                  <span>{group.name}</span>
                  <span className="group-tab-count">
                    {questions.filter((question) => question.group_id === group.id).length}
                  </span>
                </button>
              );
            })}
          </div>
          <form className="bank-group-create" onSubmit={createGroup} noValidate>
            <label className="field">
              <span className="sr-only">新题组名称</span>
              <input
                className="text-input"
                type="text"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="输入新题组名称"
                maxLength={80}
                disabled={busy !== null}
              />
            </label>
            <button type="submit" className="btn btn-dark btn-small" disabled={busy !== null || !newName.trim()}>
              {busy === 'create-group' ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <FolderPlus size={16} aria-hidden="true" />}
              新建题组
            </button>
          </form>
          <button
            type="button"
            className="btn btn-ghost btn-small btn-ghost--danger bank-group-remove"
            onClick={() => void removeSelectedGroup()}
            disabled={busy !== null || !selectedGroup || selectedQuestions.length > 0 || groups.length <= 1}
            title={selectedQuestions.length > 0 ? '题组里还有题目，不能删除' : '仅可删除空题组'}
          >
            {busy === 'delete-group' ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
            删除空题组
          </button>
          {selectedQuestions.length > 0 ? (
            <p className="bank-manager-note">
              <CircleAlert size={15} aria-hidden="true" />
              题组里还有题目，不能删除；可在下方修改或删除题目。
            </p>
          ) : null}
        </section>

        <section className="bank-manager-section" aria-label="当前题组内容">
          <div className="bank-manager-title">
            <h3>{selectedGroup?.name ?? '题目'}</h3>
            <span className="bank-manager-count">{selectedQuestions.length} 道题</span>
          </div>
          {selectedQuestions.length === 0 ? (
            <p className="bank-manager-empty">这个题组还没有题目。</p>
          ) : (
            <ul className="bank-manage-list">
              {selectedQuestions.map((question) => {
                const published = Boolean(question.published_at);
                const isDeleting = deleteTargetId === question.id;
                return (
                  <li key={question.id} data-question-row={question.id} className="bank-manage-row">
                    {isDeleting ? (
                      <div className="bank-delete-confirm" role="alert">
                        <div className="bank-delete-copy">
                          <strong>删除这道题？</strong>
                          <span>题目、正确答案和已有答题记录都会清除。</span>
                        </div>
                        <div className="bank-row-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => setDeleteTargetId(null)}
                            disabled={busy !== null}
                          >
                            <X size={15} aria-hidden="true" />
                            取消
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-small"
                            onClick={() => void removeQuestion(question)}
                            disabled={busy !== null}
                          >
                            {busy === `delete:${question.id}` ? (
                              <LoaderCircle className="spin" size={15} aria-hidden="true" />
                            ) : (
                              <Trash2 size={15} aria-hidden="true" />
                            )}
                            {busy === `delete:${question.id}` ? '正在删除…' : '确认删除'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <span className="bank-manage-content">{question.content}</span>
                        <div className="bank-row-actions">
                          <button
                            type="button"
                            className="btn btn-soft btn-small"
                            onClick={() => onEditQuestion(question)}
                            disabled={busy !== null || published}
                            title={published ? '本轮已发布的题目不能修改，请先初始化下一轮' : '修改题目'}
                          >
                            <Pencil size={15} aria-hidden="true" />
                            修改
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-small btn-ghost--danger"
                            onClick={() => setDeleteTargetId(question.id)}
                            disabled={busy !== null || question.id === currentQuestionId}
                            title={question.id === currentQuestionId ? '当前题目使用中，公布答案或初始化后才能删除' : '删除题目'}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            删除
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <button
            type="button"
            className="btn btn-dark btn-small bank-manager-add"
            onClick={() => selectedGroup && onAddQuestion(selectedGroup.id)}
            disabled={!selectedGroup || busy !== null}
          >
            <Plus size={16} aria-hidden="true" />
            向本组添加题目
          </button>
        </section>
      </div>
    </Modal>
  );
}
