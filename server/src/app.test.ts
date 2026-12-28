// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { buildApp, type AppConfig } from './app.js';

describe('buildApp — end-to-end', () => {
  let cfg: AppConfig;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyin-'));
    cfg = {
      password: 'pw',
      port: 0,
      dataDir: path.join(dir, 'projects'),
      mediaDir: path.join(dir, 'media'),
    };
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    fs.mkdirSync(cfg.mediaDir, { recursive: true });
  });

  it('rejects unauthenticated requests to /api/*', async () => {
    const app = await buildApp(cfg);
    const res = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('rejects unauthenticated PATCH and leaves the data alone', async () => {
    const app = await buildApp(cfg);
    const file = path.join(cfg.dataDir, 'list.json');
    fs.writeFileSync(file, '{"state":{},"version":0}');
    const payload = { fields: { a: { op: 'set', value: 1 } } };
    const anonymous = await app.inject({ method: 'PATCH', url: '/api/storage/list', payload });
    expect(anonymous.statusCode).toBe(401);
    expect(fs.readFileSync(file, 'utf-8')).toBe('{"state":{},"version":0}');

    const authorization = 'Basic ' + Buffer.from(':pw').toString('base64');
    const ok = await app.inject({ method: 'PATCH', url: '/api/storage/list', payload, headers: { authorization } });
    expect(ok.statusCode).toBe(204);
    await app.close();
  });

  it('accepts authenticated storage round-trip', async () => {
    const app = await buildApp(cfg);
    const auth = 'Basic ' + Buffer.from(':pw').toString('base64');
    const put = await app.inject({
      method: 'PUT', url: '/api/storage/foo',
      payload: '{"a":1}', headers: { authorization: auth },
    });
    expect(put.statusCode).toBe(204);
    const get = await app.inject({
      method: 'GET', url: '/api/storage/foo',
      headers: { authorization: auth },
    });
    expect(get.statusCode).toBe(200);
    expect(get.body).toBe('{"a":1}');
    await app.close();
  });

  it('rejects unauthenticated /media/* requests', async () => {
    const app = await buildApp(cfg);
    const res = await app.inject({ method: 'GET', url: '/media/cat/file.png' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});
