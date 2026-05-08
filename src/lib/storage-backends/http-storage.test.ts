// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHttpStorage } from './http-storage';

describe('httpStorage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.setItem('moyin.auth', 'pw');
  });

  it('getItem returns string on 200', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{"a":1}', { status: 200 }));
    const s = createHttpStorage();
    const v = await s.getItem('foo');
    expect(v).toBe('{"a":1}');
  });

  it('getItem returns null on 404', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    const s = createHttpStorage();
    expect(await s.getItem('foo')).toBeNull();
  });

  it('setItem sends PUT with key-encoded URL', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 204 }));
    const s = createHttpStorage();
    await s.setItem('_p/abc/script', '{"x":1}');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/storage/_p%2Fabc%2Fscript');
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe('{"x":1}');
  });

  it('removeItem sends DELETE', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 204 }));
    const s = createHttpStorage();
    await s.removeItem('foo');
    expect(fetchMock.mock.calls[0][1]?.method).toBe('DELETE');
  });
});
