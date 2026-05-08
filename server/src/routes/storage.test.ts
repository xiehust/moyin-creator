// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { storageRoutes } from './storage.js';

describe('storageRoutes', () => {
  let app: FastifyInstance;
  let dataDir: string;

  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-test-'));
    app = Fastify();
    await app.register(storageRoutes, { dataDir });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('GET returns 404 for missing key', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(res.statusCode).toBe(404);
  });

  it('PUT then GET round-trips content', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/storage/foo',
      payload: '{"hello":"world"}',
      headers: { 'content-type': 'application/json' },
    });
    expect(put.statusCode).toBe(204);

    const get = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(get.statusCode).toBe(200);
    expect(get.body).toBe('{"hello":"world"}');
  });

  it('PUT creates nested directories for "_p/proj/script" keys', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/storage/_p%2Fabc%2Fscript',
      payload: 'x',
    });
    expect(put.statusCode).toBe(204);
    expect(fs.existsSync(path.join(dataDir, '_p/abc/script.json'))).toBe(true);
  });

  it('HEAD returns 200 when key exists, 404 when not', async () => {
    await app.inject({ method: 'PUT', url: '/api/storage/foo', payload: 'x' });
    const head1 = await app.inject({ method: 'HEAD', url: '/api/storage/foo' });
    expect(head1.statusCode).toBe(200);
    const head2 = await app.inject({ method: 'HEAD', url: '/api/storage/missing' });
    expect(head2.statusCode).toBe(404);
  });

  it('DELETE removes the file', async () => {
    await app.inject({ method: 'PUT', url: '/api/storage/foo', payload: 'x' });
    const del = await app.inject({ method: 'DELETE', url: '/api/storage/foo' });
    expect(del.statusCode).toBe(204);
    const get = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(get.statusCode).toBe(404);
  });

  it('DELETE is idempotent on missing key', async () => {
    const del = await app.inject({ method: 'DELETE', url: '/api/storage/missing' });
    expect(del.statusCode).toBe(204);
  });

  it('rejects traversal keys with 400', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/storage/' + encodeURIComponent('../etc'),
    });
    expect(res.statusCode).toBe(400);
  });

  describe('list endpoints', () => {
    it('GET /_list returns keys under prefix', async () => {
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fabc%2Fscript', payload: 'x' });
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fabc%2Fdirector', payload: 'y' });
      const res = await app.inject({ method: 'GET', url: '/api/storage/_list?prefix=_p/abc' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body) as { keys: string[] };
      expect(body.keys.sort()).toEqual(['_p/abc/director', '_p/abc/script']);
    });

    it('GET /_dirs returns subdirectories under prefix', async () => {
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fproj1%2Fscript', payload: 'x' });
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fproj2%2Fscript', payload: 'x' });
      const res = await app.inject({ method: 'GET', url: '/api/storage/_dirs?prefix=_p' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body) as { dirs: string[] };
      expect(body.dirs.sort()).toEqual(['proj1', 'proj2']);
    });

    it('DELETE /_dir removes a project directory', async () => {
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fproj1%2Fscript', payload: 'x' });
      const del = await app.inject({ method: 'DELETE', url: '/api/storage/_dir/_p%2Fproj1' });
      expect(del.statusCode).toBe(204);
      const res = await app.inject({ method: 'GET', url: '/api/storage/_dirs?prefix=_p' });
      expect(JSON.parse(res.body).dirs).toEqual([]);
    });
  });
});
