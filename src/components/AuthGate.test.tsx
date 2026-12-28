// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AuthGate } from './AuthGate';

describe('AuthGate', () => {
  beforeEach(() => {
    sessionStorage.clear();
    delete (window as any).fileStorage;
    vi.stubEnv('VITE_STORAGE_BACKEND', 'web');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('shows login form when not authenticated', () => {
    render(<AuthGate><div>secret</div></AuthGate>);
    expect(screen.queryByText('secret')).toBeNull();
    expect(screen.queryByLabelText(/密码/i)).not.toBeNull();
  });

  it('shows children when already authenticated and health check passes', async () => {
    sessionStorage.setItem('moyin.auth', 'pw');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    render(<AuthGate><div>secret</div></AuthGate>);
    await waitFor(() => expect(screen.queryByText('secret')).not.toBeNull());
  });

  it('authenticates on successful password check', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    render(<AuthGate><div>secret</div></AuthGate>);
    fireEvent.change(screen.getByLabelText(/密码/i), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: /登录/i }));
    await waitFor(() => expect(screen.queryByText('secret')).not.toBeNull());
  });

  it('shows error on 401', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
    render(<AuthGate><div>secret</div></AuthGate>);
    fireEvent.change(screen.getByLabelText(/密码/i), { target: { value: 'bad' } });
    fireEvent.click(screen.getByRole('button', { name: /登录/i }));
    await waitFor(() => expect(screen.queryByText(/密码错误/i)).not.toBeNull());
  });

  it('never renders children with a stored password that is no longer valid', async () => {
    sessionStorage.setItem('moyin.auth', 'old');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
    const onRender = vi.fn(() => null);
    const Child = () => onRender();
    render(<AuthGate><Child /></AuthGate>);
    await waitFor(() => expect(screen.queryByLabelText(/密码/i)).not.toBeNull());
    expect(onRender).not.toHaveBeenCalled();
  });

  it('bypasses entirely in electron mode', () => {
    (window as any).fileStorage = {};
    render(<AuthGate><div>secret</div></AuthGate>);
    expect(screen.queryByText('secret')).not.toBeNull();
  });
});
