// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import { proxyRequestSchema } from '@moyin/shared-types';

interface Options {
  allowedHosts?: string[];
}

export const proxyRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const allowlist = opts.allowedHosts;

  app.post<{ Body: unknown }>('/api/proxy', async (req, reply) => {
    const parsed = proxyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ error: 'invalid request', detail: parsed.error.issues });
      return;
    }
    const { url, method, headers, body, bodyEncoding } = parsed.data;

    let target: URL;
    try { target = new URL(url); } catch { reply.code(400).send({ error: 'invalid url' }); return; }
    if (target.protocol !== 'https:' && target.protocol !== 'http:') {
      reply.code(400).send({ error: 'unsupported protocol' }); return;
    }

    if (allowlist && allowlist.length > 0) {
      if (!allowlist.includes(target.hostname)) {
        reply.code(403).send({ error: 'host not in allowlist' });
        return;
      }
    }

    const init: RequestInit = {
      method,
      headers,
      body: body
        ? (bodyEncoding === 'base64' ? new Uint8Array(Buffer.from(body, 'base64')) : body)
        : undefined,
    };

    try {
      const upstream = await fetch(target.toString(), init);
      const buf = Buffer.from(await upstream.arrayBuffer());
      const ct = upstream.headers.get('content-type');
      if (ct) reply.header('content-type', ct);
      reply.code(upstream.status).send(buf);
    } catch (err) {
      reply.code(502).send({ error: 'upstream failed', detail: String(err) });
    }
  });
};
