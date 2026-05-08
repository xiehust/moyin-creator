// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { getApiBase } from './runtime-mode';

const SESSION_KEY = 'moyin.auth';

export class AuthError extends Error {
  constructor(msg = 'unauthorized') { super(msg); this.name = 'AuthError'; }
}

/** Store password. Header is computed on each call so plaintext never leaves this file. */
export function setAuth(password: string): void {
  sessionStorage.setItem(SESSION_KEY, password);
}

export function getAuth(): string | null {
  return sessionStorage.getItem(SESSION_KEY);
}

export function clearAuth(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const base = getApiBase();
  const url = path.startsWith('http') ? path : `${base}${path}`;
  const headers = new Headers(init.headers);
  const pw = getAuth();
  if (pw) {
    headers.set('Authorization', 'Basic ' + btoa(':' + pw));
  }
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearAuth();
    throw new AuthError();
  }
  return res;
}
