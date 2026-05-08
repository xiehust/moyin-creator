// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { proxyRoutes } from './proxy.js';

describe('proxyRoutes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify();
    await app.register(proxyRoutes, {
      allowedHosts: ['api.allowed.example'],
    });
    await app.ready();

    vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      return new Response(JSON.stringify({ url: String(url), method: init?.method ?? 'GET' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
  });

  it('forwards GET to allowed host', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'https://api.allowed.example/v1/x', method: 'GET' },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { url: string };
    expect(body.url).toBe('https://api.allowed.example/v1/x');
  });

  it('rejects host not in allowlist with 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'https://evil.example/x' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('rejects invalid URL with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'not-a-url' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('with no allowlist configured, allows any https host', async () => {
    const open = Fastify();
    await open.register(proxyRoutes, { allowedHosts: undefined });
    await open.ready();
    const res = await open.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'https://anything.example/x' },
    });
    expect(res.statusCode).toBe(200);
    await open.close();
  });
});
