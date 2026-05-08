// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { useEffect, useState, type ReactNode } from 'react';
import { detectMode } from '@/lib/runtime-mode';
import { setAuth, clearAuth, getAuth, apiFetch, AuthError } from '@/lib/api-fetch';

export function AuthGate({ children }: { children: ReactNode }) {
  const mode = detectMode();
  const [ready, setReady] = useState(() => mode !== 'web' || !!getAuth());
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'web') { setReady(true); return; }
    const pw = getAuth();
    if (!pw) { setReady(false); return; }
    // Validate stored password by pinging health
    (async () => {
      try {
        const res = await apiFetch('/api/health');
        setReady(res.ok);
      } catch (e) {
        if (e instanceof AuthError) { clearAuth(); setReady(false); }
        else { setError('无法连接服务器'); }
      }
    })();
  }, [mode]);

  if (ready) return <>{children}</>;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    setAuth(password);
    try {
      const res = await apiFetch('/api/health');
      if (res.ok) setReady(true);
      else { clearAuth(); setError('密码错误'); }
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
