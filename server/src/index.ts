// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig(process.env);
  console.log('Moyin server starting with config:', {
    port: config.port,
    dataDir: config.dataDir,
    hasPassword: !!config.password,
  });
  // Fastify app will be mounted in Task 4.2
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
