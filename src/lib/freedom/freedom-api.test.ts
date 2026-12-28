// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import {
  bindTwoProviders,
  findMismatched,
  jsonResponse,
  mockProviderFetch,
} from '@/test-utils/provider-fixtures';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generateFreedomImage, generateFreedomVideo } from './freedom-api';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const OK = () => jsonResponse({ url: 'https://cdn.example.test/out', data: [{ url: 'https://cdn.example.test/out' }] });
const BUSY = () => jsonResponse({ error: { message: 'busy' } }, 503);

describe('自由板块：多供应商绑定时请求配置同源', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    bindTwoProviders('freedom_image', 'freedom_video');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const cases = [
    ['视频', generateFreedomVideo],
    ['图片', generateFreedomImage],
  ] as const;

  it.each(cases)('%s：连续请求在 A、B 之间轮询', async (_name, generate) => {
    const requests = mockProviderFetch(OK);
    for (let i = 0; i < 4; i++) await generate({ prompt: 'test' });

    expect(requests.map(r => r.host)).toEqual(['a', 'b', 'a', 'b']);
    expect(findMismatched(requests)).toEqual([]);
  });

  it.each(cases)('%s：失败重试留在同一供应商，并换用该供应商的另一个 Key', async (_name, generate) => {
    const requests = mockProviderFetch((_req, seq) => (seq === 0 ? BUSY() : OK()));
    const promise = generate({ prompt: 'test' });
    await vi.runAllTimersAsync();
    await promise;

    expect(requests).toHaveLength(2);
    expect(findMismatched(requests)).toEqual([]);
    expect(requests[1].host).toBe(requests[0].host);
    expect(requests[1].key).not.toBe(requests[0].key);
  });
});
