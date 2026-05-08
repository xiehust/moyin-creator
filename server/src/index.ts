// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import 'dotenv/config';
import * as path from 'node:path';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';

async function main() {
  const cfg = loadConfig(process.env);
  const mediaDir = process.env.MOYIN_MEDIA_DIR
    ?? path.join(path.dirname(cfg.dataDir), 'media');

  const app = await buildApp({ ...cfg, mediaDir });

  const address = await app.listen({ port: cfg.port, host: '0.0.0.0' });
  app.log.info(`Moyin server listening on ${address}`);

  const shutdown = async (sig: string) => {
    app.log.info(`Received ${sig}, shutting down…`);
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
