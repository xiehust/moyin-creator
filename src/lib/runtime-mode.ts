// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
export type RuntimeMode = 'electron' | 'web' | 'browser-only';

function readEnv(name: string): string | undefined {
  const fromImportMeta = (import.meta as any).env?.[name];
  if (fromImportMeta !== undefined) return fromImportMeta;
  // Test/Node fallback — guard against ReferenceError in browser where `process` is undefined.
  if (typeof process !== 'undefined' && process.env) {
    return process.env[name];
  }
  return undefined;
}

export function detectMode(): RuntimeMode {
  if (typeof window !== 'undefined' && (window as any).fileStorage) {
    return 'electron';
  }
  if (readEnv('VITE_STORAGE_BACKEND') === 'web') return 'web';
  return 'browser-only';
}

/** Base URL for the server API. Empty = same-origin. */
export function getApiBase(): string {
  const env = readEnv('VITE_API_BASE');
  return typeof env === 'string' ? env : '';
}
