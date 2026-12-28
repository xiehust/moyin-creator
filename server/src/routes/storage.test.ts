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

  it('GET reports 5xx, not 404, when an existing entry cannot be read', async () => {
    fs.mkdirSync(path.join(dataDir, 'broken.json'));
    const res = await app.inject({ method: 'GET', url: '/api/storage/broken' });
    expect(res.statusCode).toBe(500);
  });

  describe('PATCH', () => {
    const file = () => path.join(dataDir, 'list.json');
    const patch = (fields: unknown, key = 'list') => app.inject({
      method: 'PATCH', url: `/api/storage/${encodeURIComponent(key)}`, payload: { version: 0, fields },
    });

    it('updates, adds and removes single entries and keeps everything else', async () => {
      fs.writeFileSync(file(), JSON.stringify({
        state: { projects: [{ id: 'a', name: 'A' }, { id: 'b' }, { id: 'c' }], prefs: { x: 1, y: 2 }, active: 'a', other: 1 },
        version: 0,
      }));
      const res = await patch({
        projects: { op: 'items', upsert: [{ id: 'a', name: 'A2' }, { id: 'd' }], remove: ['b'] },
        prefs: { op: 'keys', set: { y: 3 }, remove: ['x'] },
        active: { op: 'set', value: 'd' },
      });
      expect(res.statusCode).toBe(204);
      expect(JSON.parse(fs.readFileSync(file(), 'utf-8'))).toEqual({
        state: { projects: [{ id: 'a', name: 'A2' }, { id: 'c' }, { id: 'd' }], prefs: { y: 3 }, active: 'd', other: 1 },
        version: 0,
      });
    });

    it('replaces entries sharing an id as a group instead of collapsing them', async () => {
      fs.writeFileSync(file(), JSON.stringify({ state: { projects: [{ id: 'a', n: 1 }, { id: 'b' }, { id: 'a', n: 2 }] } }));
      await patch({ projects: { op: 'items', upsert: [{ id: 'a', n: 1 }, { id: 'a', n: 3 }], remove: [] } });
      expect(JSON.parse(fs.readFileSync(file(), 'utf-8')).state.projects)
        .toEqual([{ id: 'a', n: 1 }, { id: 'a', n: 3 }, { id: 'b' }]);
    });

    it('creates the document when missing', async () => {
      await patch({ projects: { op: 'items', upsert: [{ id: 'a' }], remove: [] } }, '_p/x/characters');
      expect(JSON.parse(fs.readFileSync(path.join(dataDir, '_p/x/characters.json'), 'utf-8')))
        .toEqual({ state: { projects: [{ id: 'a' }] }, version: 0 });
    });

    it('keeps every entry when many clients write at once', async () => {
      await Promise.all(Array.from({ length: 30 }, (_, i) =>
        patch({ projects: { op: 'items', upsert: [{ id: `p${i}` }], remove: [] } })));
      expect(JSON.parse(fs.readFileSync(file(), 'utf-8')).state.projects).toHaveLength(30);
    });

    it('refuses to touch a corrupted or mismatching document', async () => {
      fs.writeFileSync(file(), '{"state":');
      expect((await patch({ a: { op: 'set', value: 1 } })).statusCode).toBe(409);
      expect(fs.readFileSync(file(), 'utf-8')).toBe('{"state":');

      const text = '{"state":{"projects":{"a":1}}}';
      fs.writeFileSync(file(), text);
      expect((await patch({ projects: { op: 'items', upsert: [], remove: [] } })).statusCode).toBe(409);
      expect(fs.readFileSync(file(), 'utf-8')).toBe(text);
    });

    it('rejects unsafe keys, malformed patches and prototype fields', async () => {
      expect((await patch({ a: { op: 'set', value: 1 } }, '_p/../secret')).statusCode).toBe(400);
      expect((await patch({ a: { op: 'drop' } })).statusCode).toBe(400);
      expect((await patch({ a: { op: 'items', upsert: [{ name: 'no id' }], remove: [] } })).statusCode).toBe(400);
      expect((await patch({ constructor: { op: 'set', value: 1 } })).statusCode).toBe(400);
      const res = await app.inject({
        method: 'PATCH', url: '/api/storage/list', headers: { 'content-type': 'application/json' },
        payload: '{"fields":{"__proto__":{"op":"set","value":1}}}',
      });
      expect(res.statusCode).toBe(400);
      expect(fs.existsSync(file())).toBe(false);
    });
  });
});
