// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { detectMode } from './runtime-mode';

describe('detectMode', () => {
  beforeEach(() => {
    delete (window as any).fileStorage;
    delete (window as any).imageStorage;
    delete (window as any).ipcRenderer;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns "electron" when window.fileStorage is present', () => {
    (window as any).fileStorage = {};
    expect(detectMode()).toBe('electron');
  });

  it('returns "web" when VITE_STORAGE_BACKEND=web', () => {
    vi.stubEnv('VITE_STORAGE_BACKEND', 'web');
    expect(detectMode()).toBe('web');
  });

  it('returns "browser-only" as default fallback', () => {
    expect(detectMode()).toBe('browser-only');
  });
});
