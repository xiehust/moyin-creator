// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { basicAuthPlugin } from './auth.js';

describe('basicAuthPlugin', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify();
    await app.register(basicAuthPlugin, { password: 'secret' });
    app.get('/ping', async () => ({ ok: true }));
    await app.ready();
  });

  it('rejects missing Authorization header with 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/ping' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(/Basic/i);
  });

  it('rejects wrong password with 401', async () => {
    const wrong = Buffer.from(':wrong').toString('base64');
    const res = await app.inject({
      method: 'GET',
      url: '/ping',
      headers: { authorization: `Basic ${wrong}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('accepts correct password', async () => {
    const good = Buffer.from(':secret').toString('base64');
    const res = await app.inject({
      method: 'GET',
      url: '/ping',
      headers: { authorization: `Basic ${good}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('accepts any username, only password matters', async () => {
    const good = Buffer.from('anyuser:secret').toString('base64');
    const res = await app.inject({
      method: 'GET',
      url: '/ping',
      headers: { authorization: `Basic ${good}` },
    });
    expect(res.statusCode).toBe(200);
  });
});
