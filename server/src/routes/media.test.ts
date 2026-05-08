// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { mediaRoutes } from './media.js';

describe('mediaRoutes — save', () => {
  let app: FastifyInstance;
  let mediaDir: string;

  beforeEach(async () => {
    mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-test-'));
    app = Fastify();
    await app.register(mediaRoutes, { mediaDir });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(mediaDir, { recursive: true, force: true });
  });

  it('saves a data URL image and returns local-image:// path', async () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const res = await app.inject({
      method: 'POST',
      url: '/api/media/characters',
      payload: { url: dataUrl, filename: 'test.png' },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { success: boolean; localPath: string };
    expect(body.success).toBe(true);
    expect(body.localPath).toMatch(/^local-image:\/\/characters\/.+\.png$/);

    const saved = body.localPath.replace('local-image://', '');
    expect(fs.existsSync(path.join(mediaDir, saved))).toBe(true);
  });

  it('rejects invalid category with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/media/..%2Fescape',
      payload: { url: 'data:image/png;base64,iVBORw0KGgo=', filename: 'x.png' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects empty data URL with 500', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/media/characters',
      payload: { url: 'data:image/png;base64,', filename: 'x.png' },
    });
    expect(res.statusCode).toBe(500);
  });
});
