'use client';

import { useState, type FormEvent } from 'react';
import { CircleAlert, FolderPlus, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/modal';
import type { ActionResult, HostGroup, HostQuestion } from '@/lib/types';
import { createGroupAction, deleteGroupAction, setQuestionGroupAction } from './actions';

interface BankModalProps {
  open: boolean;
  groups: HostGroup[];
  questions: HostQuestion[];
  selectedGroupId: string | null;
  canRegroup: boolean;
  onSelectGroup: (groupId: string) => void;
  onAddQuestion: (groupId: string) => void;
  onChanged: (result: ActionResult, successMessage: string) => void;
  onClose: () => void;
}

export function BankModal({
  open,
  groups,
  questions,
  selectedGroupId,
  canRegroup,
  onSelectGroup,
  onAddQuestion,
  onChanged,
  onClose,
}: BankModalProps) {
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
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

  async function moveQuestion(questionId: string, groupId: string) {
    if (!canRegroup || busy) return;
    setBusy(`move:${questionId}`);
    try {
      const result = await setQuestionGroupAction(questionId, groupId);
      onChanged(result, '题目已移动到新题组');
    } catch {
      onChanged({ ok: false, error: '移动题目失败，请检查网络后重试' }, '');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy !== null}
      title="题库管理"
      size="lg"
      footer={
        <button type="button" className="btn btn-dark" onClick={onClose} disabled={busy !== null}>
          关闭
        </button>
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
                  onClick={() => onSelectGroup(group.id)}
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
              题组里还有题目，不能删除；可先移动题目到其他题组。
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
                return (
                  <li key={question.id} className="bank-manage-row">
                    <span className="bank-manage-content">{question.content}</span>
                    <label className="bank-manage-move">
                      <span className="sr-only">{`移动「${question.content}」到题组`}</span>
                      <select
                        className="text-input bank-group-select"
                        value={question.group_id}
                        onChange={(event) => void moveQuestion(question.id, event.target.value)}
                        disabled={busy !== null || !canRegroup}
                        title={published ? '本轮已发布的题目不能调整题组' : !canRegroup ? '请先初始化进入下一轮再调整' : '移动到其他题组'}
                      >
                        {groups.map((group) => (
                          <option key={group.id} value={group.id}>{group.name}</option>
                        ))}
                      </select>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {!canRegroup ? (
            <p className="bank-manager-note">本轮已经开始或题目已发布；初始化进入下一轮后可调整题目所属题组。</p>
          ) : null}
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
