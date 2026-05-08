// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
export type RuntimeMode = 'electron' | 'web' | 'browser-only';

export function detectMode(): RuntimeMode {
  if (typeof window !== 'undefined' && (window as any).fileStorage) {
    return 'electron';
  }
  const flag = (import.meta as any).env?.VITE_STORAGE_BACKEND ?? process.env.VITE_STORAGE_BACKEND;
  if (flag === 'web') return 'web';
  return 'browser-only';
}

/** Base URL for the server API. Empty = same-origin. */
export function getApiBase(): string {
  const env = (import.meta as any).env?.VITE_API_BASE ?? process.env.VITE_API_BASE;
  return typeof env === 'string' ? env : '';
}
