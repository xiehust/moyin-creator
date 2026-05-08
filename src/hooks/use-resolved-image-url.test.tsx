// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useResolvedImageUrl } from './use-resolved-image-url';

describe('useResolvedImageUrl', () => {
  beforeEach(() => {
    delete (window as any).fileStorage;
    vi.stubEnv('VITE_STORAGE_BACKEND', 'web');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rewrites local-image:// to /media/ in web mode', () => {
    const { result } = renderHook(() => useResolvedImageUrl('local-image://cat/file.png'));
    expect(result.current).toBe('/media/cat/file.png');
  });

  it('passes through https URLs', () => {
    const { result } = renderHook(() => useResolvedImageUrl('https://example.com/a.png'));
    expect(result.current).toBe('https://example.com/a.png');
  });

  it('passes through data: URLs', () => {
    const { result } = renderHook(() => useResolvedImageUrl('data:image/png;base64,xxx'));
    expect(result.current).toBe('data:image/png;base64,xxx');
  });

  it('returns null for null/empty', () => {
    const { result } = renderHook(() => useResolvedImageUrl(''));
    expect(result.current).toBeNull();
  });

  it('passes through local-image:// in electron mode', () => {
    (window as any).fileStorage = {};
    const { result } = renderHook(() => useResolvedImageUrl('local-image://cat/file.png'));
    expect(result.current).toBe('local-image://cat/file.png');
  });
});
