// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { basicAuthPlugin } from './plugins/auth.js';
import { storageRoutes } from './routes/storage.js';
import { mediaRoutes } from './routes/media.js';
import { proxyRoutes } from './routes/proxy.js';
import { imageHostRoutes } from './routes/image-host.js';
import type { ServerConfig } from './config.js';

export interface AppConfig extends ServerConfig {
  mediaDir: string;
}

export async function buildApp(cfg: AppConfig): Promise<FastifyInstance> {
  const app = Fastify({ bodyLimit: 50 * 1024 * 1024 /* 50MB */ });

  await app.register(basicAuthPlugin, { password: cfg.password });
  await app.register(storageRoutes, { dataDir: cfg.dataDir });
  await app.register(mediaRoutes, { mediaDir: cfg.mediaDir });
  await app.register(proxyRoutes, { allowedHosts: cfg.allowedProxyHosts });
  await app.register(imageHostRoutes, { mediaDir: cfg.mediaDir });

  app.get('/api/health', async () => ({ ok: true }));

  if (cfg.staticDir) {
    const fastifyStatic = (await import('@fastify/static')).default;
    await app.register(fastifyStatic, {
      root: cfg.staticDir,
      prefix: '/',
      wildcard: false,
    });
    // SPA fallback: any GET that isn't /api/* or /media/* falls through to index.html
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/media/')) {
        reply.code(404).send({ error: 'not found' });
        return;
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
