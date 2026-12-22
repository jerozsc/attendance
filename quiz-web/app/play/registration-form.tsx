'use client';

import { useState, type FormEvent } from 'react';
import { ArrowRight, Building2, CircleAlert, IdCard, LoaderCircle, UserRound } from 'lucide-react';
import { Brand } from '@/components/brand';
import { friendlyMessage } from '@/lib/errors';
import { getOrCreateParticipantToken } from '@/lib/participant-token';
import { validateParticipantInfo } from '@/lib/rules';
import { getSupabaseBrowserClient } from '@/lib/supabase-browser';

export function RegistrationForm({
  onRegistered,
  onBack,
}: {
  onRegistered: () => Promise<boolean>;
  onBack?: () => void;
}) {
  const [department, setDepartment] = useState('');
  const [name, setName] = useState('');
  const [employeeNo, setEmployeeNo] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const validation = validateParticipantInfo({ department, name, employee_no: employeeNo });
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setError('');
    setPending(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const deviceToken = getOrCreateParticipantToken();
      const { error: rpcError } = await supabase.rpc('register_participant', {
        p_department: validation.value.department,
        p_name: validation.value.name,
        p_employee_no: validation.value.employee_no,
        p_device_token: deviceToken,
      });
      if (rpcError) {
        setError(friendlyMessage(rpcError));
        return;
      }
      const loaded = await onRegistered();
      if (!loaded) setError('登记成功，但暂时读取不到本场状态，请刷新页面重试。');
    } catch (caught) {
      setError(friendlyMessage(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="play-shell register-shell">
      <header className="topbar play-topbar">
        <Brand href="/" />
      </header>

      <main className="register-main">
        <section className="register-intro">
          <h1>
            先登记，
            <br />
            <em>再上场。</em>
          </h1>
        </section>

        <form className="register-card" onSubmit={handleSubmit} noValidate>
          <div className="register-card-head">
            <div>
              <h2>填写个人信息</h2>
            </div>
          </div>

          <div className="register-fields">
            <label className="field">
              <span className="field-label"><Building2 size={16} aria-hidden="true" />部门</span>
              <input
                className="text-input"
                type="text"
                value={department}
                onChange={(event) => {
                  setDepartment(event.target.value);
                  if (error) setError('');
                }}
                placeholder="请输入您的部门"
                autoComplete="organization"
                maxLength={80}
                disabled={pending}
                required
              />
            </label>
            <label className="field">
              <span className="field-label"><UserRound size={16} aria-hidden="true" />姓名</span>
              <input
                className="text-input"
                type="text"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (error) setError('');
                }}
                placeholder="请输入您的姓名"
                autoComplete="name"
                maxLength={80}
                disabled={pending}
                required
              />
            </label>
            <label className="field">
              <span className="field-label"><IdCard size={16} aria-hidden="true" />工号</span>
              <input
                className="text-input"
                type="text"
                value={employeeNo}
                onChange={(event) => {
                  setEmployeeNo(event.target.value);
                  if (error) setError('');
                }}
                placeholder="请输入您的工号"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={50}
                disabled={pending}
                required
              />
            </label>
          </div>

          {error ? (
            <p className="form-error" role="alert">
              <CircleAlert size={17} aria-hidden="true" />
              <span>{error}</span>
            </p>
          ) : null}

          <button className="btn btn-accent btn-block btn-lg register-submit" type="submit" disabled={pending}>
            {pending ? <LoaderCircle className="spin" size={19} aria-hidden="true" /> : <ArrowRight size={19} aria-hidden="true" />}
            {pending ? '正在登记…' : '进入答题现场'}
          </button>
          {onBack ? (
            <button type="button" className="btn btn-ghost btn-block register-back" onClick={onBack} disabled={pending}>
              返回观赛
            </button>
          ) : null}

        </form>
      </main>
    </div>
  );
}
