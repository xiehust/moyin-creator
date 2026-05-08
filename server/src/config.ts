// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
export interface ServerConfig {
  password: string;
  port: number;
  dataDir: string;
  staticDir?: string;
  allowedProxyHosts?: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const password = env.MOYIN_PASSWORD;
  if (!password) throw new Error('MOYIN_PASSWORD env var is required');

  const dataDir = env.MOYIN_DATA_DIR;
  if (!dataDir) throw new Error('MOYIN_DATA_DIR env var is required');

  const port = env.MOYIN_PORT ? Number(env.MOYIN_PORT) : 3000;
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error(`MOYIN_PORT must be a positive integer, got: ${env.MOYIN_PORT}`);
  }

  const staticDir = env.MOYIN_STATIC_DIR;

  const allowedProxyHosts = env.MOYIN_PROXY_ALLOWED_HOSTS
    ? env.MOYIN_PROXY_ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean)
    : undefined;

  return { password, port, dataDir, staticDir, allowedProxyHosts };
}
