// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import * as fs from 'node:fs/promises';
import { assertSafeKey, resolveUnder } from '../lib/paths.js';
import { atomicWriteFile } from '../lib/atomic-write.js';

interface Options {
  dataDir: string;
}

function keyToFile(dataDir: string, key: string): string {
  return resolveUnder(dataDir, `${key}.json`);
}

async function fileExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true; } catch { return false; }
}

export const storageRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const { dataDir } = opts;

  // Parse PUT body as raw string for any content-type (including none)
  app.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) =>
    done(null, body),
  );

  app.get<{ Params: { key: string } }>('/api/storage/:key', async (req, reply) => {
    try {
      assertSafeKey(req.params.key);
    } catch (e) {
      reply.code(400).send({ error: String(e) });
      return;
    }
    const p = keyToFile(dataDir, req.params.key);
    if (!(await fileExists(p))) {
      reply.code(404).send();
      return;
    }
    const data = await fs.readFile(p, 'utf-8');
    reply.type('application/json').send(data);
  });

  app.head<{ Params: { key: string } }>('/api/storage/:key', async (req, reply) => {
    try { assertSafeKey(req.params.key); } catch { reply.code(400).send(); return; }
    const p = keyToFile(dataDir, req.params.key);
    reply.code((await fileExists(p)) ? 200 : 404).send();
  });

  app.put<{ Params: { key: string }; Body: string }>(
    '/api/storage/:key',
    async (req, reply) => {
      try { assertSafeKey(req.params.key); }
      catch (e) { reply.code(400).send({ error: String(e) }); return; }
      const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      const p = keyToFile(dataDir, req.params.key);
      await atomicWriteFile(p, body);
      reply.code(204).send();
    },
  );

  app.delete<{ Params: { key: string } }>('/api/storage/:key', async (req, reply) => {
    try { assertSafeKey(req.params.key); }
    catch (e) { reply.code(400).send({ error: String(e) }); return; }
    const p = keyToFile(dataDir, req.params.key);
    await fs.unlink(p).catch(() => {});
    reply.code(204).send();
  });

  app.get<{ Querystring: { prefix?: string } }>(
    '/api/storage/_list',
    async (req, reply) => {
      const prefix = req.query.prefix ?? '';
      if (prefix) {
        try { assertSafeKey(prefix); }
        catch (e) { reply.code(400).send({ error: String(e) }); return; }
      }
      const dir = resolveUnder(dataDir, prefix);
      const keys: string[] = [];
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isFile() && e.name.endsWith('.json')) {
            const base = e.name.slice(0, -5);
            keys.push(prefix ? `${prefix}/${base}` : base);
          }
        }
      } catch { /* dir missing — empty list */ }
      reply.send({ keys });
    },
  );

  app.get<{ Querystring: { prefix?: string } }>(
    '/api/storage/_dirs',
    async (req, reply) => {
      const prefix = req.query.prefix ?? '';
      if (prefix) {
        try { assertSafeKey(prefix); }
        catch (e) { reply.code(400).send({ error: String(e) }); return; }
      }
      const dir = resolveUnder(dataDir, prefix);
      const dirs: string[] = [];
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isDirectory() && !e.name.startsWith('.') && e.name !== '_migrated') {
            dirs.push(e.name);
          }
        }
      } catch { /* dir missing */ }
      reply.send({ dirs });
    },
  );

  app.delete<{ Params: { prefix: string } }>(
    '/api/storage/_dir/:prefix',
    async (req, reply) => {
      try { assertSafeKey(req.params.prefix); }
      catch (e) { reply.code(400).send({ error: String(e) }); return; }
      const dir = resolveUnder(dataDir, req.params.prefix);
      await fs.rm(dir, { recursive: true, force: true });
      reply.code(204).send();
    },
  );
};
