// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { apiFetch, setAuth, getAuth, clearAuth } from './api-fetch';

describe('apiFetch', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('adds Authorization header when auth is set', async () => {
    setAuth('secret');
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await apiFetch('/api/x');
    expect(fetchMock).toHaveBeenCalled();
    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toMatch(/^Basic /);
  });

  it('omits Authorization header when auth is not set', async () => {
    clearAuth();
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await apiFetch('/api/x');
    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBeNull();
  });

  it('persists auth to sessionStorage via setAuth', () => {
    setAuth('secret');
    expect(getAuth()).toBe('secret');
    expect(sessionStorage.getItem('moyin.auth')).toBeTruthy();
  });

  it('clears auth via clearAuth', () => {
    setAuth('secret');
    clearAuth();
    expect(getAuth()).toBeNull();
  });

  it('throws AuthError on 401', async () => {
    setAuth('secret');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
    await expect(apiFetch('/api/x')).rejects.toThrow(/unauthorized/i);
  });
});
