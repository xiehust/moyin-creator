// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * CORS-safe fetch wrapper.
 *
 * Electron: direct fetch (no CORS from main-process net).
 * Web:      route through /api/proxy on the Fastify backend.
 * Dev browser (no backend): falls back to /__api_proxy (Vite plugin) if in dev.
 */
import { detectMode } from './runtime-mode';
import { apiFetch } from './api-fetch';

export async function corsFetch(url: string | URL, init: RequestInit = {}): Promise<Response> {
  const targetUrl = url.toString();
  const mode = detectMode();

  if (mode === 'electron') {
    return fetch(targetUrl, init);
  }

  if (mode === 'web') {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => { headers[k] = v; });

    let bodyStr: string | undefined;
    let bodyEncoding: 'utf8' | 'base64' = 'utf8';
    if (init.body) {
      if (typeof init.body === 'string') {
        bodyStr = init.body;
      } else if (init.body instanceof ArrayBuffer || ArrayBuffer.isView(init.body)) {
        const buf = init.body instanceof ArrayBuffer
          ? new Uint8Array(init.body)
          : new Uint8Array((init.body as ArrayBufferView).buffer);
        bodyStr = btoa(String.fromCharCode(...buf));
        bodyEncoding = 'base64';
      } else if (init.body instanceof FormData || init.body instanceof Blob) {
        throw new Error('corsFetch in web mode does not yet support FormData/Blob bodies');
      }
    }

    const res = await apiFetch('/api/proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: targetUrl,
        method: init.method || 'GET',
        headers,
        body: bodyStr,
        bodyEncoding,
      }),
    });
    return res;
  }

  // browser-only dev fallback (kept for backward compat with Vite plugin)
  const proxyUrl = `/__api_proxy?url=${encodeURIComponent(targetUrl)}`;
  const proxyHeaders: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => { proxyHeaders[k] = v; });
  return fetch(proxyUrl, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'x-proxy-headers': JSON.stringify(proxyHeaders) },
  });
}
