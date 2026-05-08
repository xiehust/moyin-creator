// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { timingSafeEqual } from 'node:crypto';

interface Options {
  password: string;
  realm?: string;
}

function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

const plugin: FastifyPluginAsync<Options> = async (app, opts) => {
  const realm = opts.realm ?? 'moyin';

  app.addHook('onRequest', async (req, reply) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Basic ')) {
      reply.header('WWW-Authenticate', `Basic realm="${realm}"`);
      reply.code(401).send({ error: 'Unauthorized' });
      return;
    }

    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colonIdx = decoded.indexOf(':');
    const password = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;

    if (!safeEqual(password, opts.password)) {
      reply.header('WWW-Authenticate', `Basic realm="${realm}"`);
      reply.code(401).send({ error: 'Unauthorized' });
      return;
    }
  });
};

export const basicAuthPlugin = fp(plugin, { name: 'basic-auth' });
