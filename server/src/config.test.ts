// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('reads MOYIN_PASSWORD, MOYIN_PORT, MOYIN_DATA_DIR from env', () => {
    const cfg = loadConfig({
      MOYIN_PASSWORD: 'secret',
      MOYIN_PORT: '3000',
      MOYIN_DATA_DIR: '/data',
    });
    expect(cfg.password).toBe('secret');
    expect(cfg.port).toBe(3000);
    expect(cfg.dataDir).toBe('/data');
  });

  it('defaults MOYIN_PORT to 3000 when unset', () => {
    const cfg = loadConfig({ MOYIN_PASSWORD: 's', MOYIN_DATA_DIR: '/d' });
    expect(cfg.port).toBe(3000);
  });

  it('throws when MOYIN_PASSWORD is missing', () => {
    expect(() => loadConfig({ MOYIN_DATA_DIR: '/d' })).toThrow(/MOYIN_PASSWORD/);
  });

  it('throws when MOYIN_DATA_DIR is missing', () => {
    expect(() => loadConfig({ MOYIN_PASSWORD: 's' })).toThrow(/MOYIN_DATA_DIR/);
  });
});
