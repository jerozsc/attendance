'use client';

import { useActionState, useState } from 'react';
import { CircleAlert, Eye, EyeOff, LoaderCircle, LockKeyhole, LogIn } from 'lucide-react';
import { loginAction } from './actions';

export function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, { error: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');


  return (
    <form action={formAction} className="login-form" noValidate>
      <label className="field">
        <span className="field-label">账号</span>
        <input
          className="text-input"
          name="username"
          type="text"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="请输入主持人账号"
          maxLength={80}
          disabled={pending}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      </label>

      <label className="field">
        <span className="field-label">密码</span>
        <span className="password-field">
          <input
            className="text-input"
            name="password"
            type={showPassword ? 'text' : 'password'}
            required
            autoComplete="current-password"
            placeholder="请输入密码"
            maxLength={128}
            disabled={pending}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showPassword ? '隐藏密码' : '显示密码'}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((visible) => !visible)}
            disabled={pending}
          >
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </span>
      </label>

      {state.error ? (
        <p className="form-error" role="alert">
          <CircleAlert size={17} aria-hidden="true" />
          <span>{state.error}</span>
        </p>
      ) : null}

      <button className="btn btn-accent btn-block btn-lg" type="submit" disabled={pending}>
        {pending ? <LoaderCircle className="spin" size={19} aria-hidden="true" /> : <LogIn size={19} aria-hidden="true" />}
        {pending ? '正在验证…' : '登录控制台'}
      </button>
    </form>
  );
}

export function LoginSupport() {
  return (
    <>
      <div className="login-icon" aria-hidden="true">
        <LockKeyhole size={26} />
      </div>
      <h2>主持人登录</h2>
      <LoginForm />
    </>
  );
}
