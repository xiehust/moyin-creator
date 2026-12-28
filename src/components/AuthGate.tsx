// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { useEffect, useState, type ReactNode } from 'react';
import { detectMode } from '@/lib/runtime-mode';
import { setAuth, clearAuth, getAuth, apiFetch, AuthError } from '@/lib/api-fetch';

interface LoginFormProps {
  onSuccess: () => void;
  notice?: string;
  initialPassword?: string;
  initialError?: string | null;
}

export function LoginForm({ onSuccess, notice, initialPassword = '', initialError = null }: LoginFormProps) {
  const [password, setPassword] = useState(initialPassword);
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    setAuth(password);
    try {
      const res = await apiFetch('/api/health');
      if (res.ok) onSuccess();
      else { clearAuth(); setError('无法连接服务器,请重试'); }
    } catch (err) {
      clearAuth();
      setError(err instanceof AuthError ? '密码错误' : '登录失败,请重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-screen w-screen flex items-center justify-center bg-background">
      <form onSubmit={onSubmit} className="w-80 p-6 border rounded-lg space-y-4">
        <h1 className="text-lg font-semibold">魔因漫创</h1>
        {notice && <p className="text-sm">{notice}</p>}
        <label className="block">
          <span className="text-sm">密码</span>
          <input
            type="password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border rounded px-2 py-1"
          />
        </label>
        {error && <div className="text-sm text-red-600">{error}</div>}
        <button
          type="submit"
          disabled={busy || !password}
          className="w-full border rounded py-1 bg-primary text-primary-foreground disabled:opacity-50"
        >
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const mode = detectMode();
  // 已保存的密码要先验证，验证通过前不渲染 children，否则会用失效的密码去读取数据
  const [status, setStatus] = useState<'checking' | 'login' | 'ready'>(() => {
    if (mode !== 'web') return 'ready';
    return getAuth() ? 'checking' : 'login';
  });
  const [savedPassword, setSavedPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'checking') return;
    (async () => {
      const password = getAuth() ?? '';
      try {
        const res = await apiFetch('/api/health');
        if (res.ok) { setStatus('ready'); return; }
        throw new Error(`health check failed: ${res.status}`);
      } catch (e) {
        if (!(e instanceof AuthError)) {
          setSavedPassword(password);
          setError('无法连接服务器,请重试');
        }
        setStatus('login');
      }
    })();
  }, [status]);

  if (status === 'ready') return <>{children}</>;
  if (status === 'checking') return null;
  return <LoginForm onSuccess={() => setStatus('ready')} initialPassword={savedPassword} initialError={error} />;
}
