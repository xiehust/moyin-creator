// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  mediaCategorySchema,
  saveMediaRequestSchema,
} from '@moyin/shared-types';
import { resolveUnder } from '../lib/paths.js';
import { parseDataUrl, downloadToBuffer, extFromMime } from '../lib/download.js';

interface Options {
  mediaDir: string;
}

export const mediaRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const { mediaDir } = opts;

  app.post<{ Params: { category: string }; Body: unknown }>(
    '/api/media/:category',
    async (req, reply) => {
      const parsedCat = mediaCategorySchema.safeParse(req.params.category);
      if (!parsedCat.success) {
        reply.code(400).send({ success: false, error: 'invalid category' });
        return;
      }
      const parsedBody = saveMediaRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        reply.code(400).send({ success: false, error: 'invalid body' });
        return;
      }
      const { url, filename } = parsedBody.data;
      const category = parsedCat.data;

      try {
        let buffer: Buffer;
        let mime = 'image/png';
        const parsedData = parseDataUrl(url);
        if (parsedData) {
          buffer = parsedData.buffer;
          mime = parsedData.mimeType;
        } else if (/^data:/i.test(url)) {
          // data: URL that failed to parse (e.g. empty base64)
          reply.code(500).send({ success: false, error: 'failed to parse data URL' });
          return;
        } else if (/^https?:\/\//i.test(url)) {
          buffer = await downloadToBuffer(url);
          const ext = path.extname(filename).toLowerCase().replace('.', '');
          if (ext) mime = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
        } else {
          reply.code(400).send({ success: false, error: 'unsupported url scheme' });
          return;
        }

        if (buffer.length === 0) {
          reply.code(500).send({ success: false, error: 'empty content' });
          return;
        }

        const ext = path.extname(filename) || `.${extFromMime(mime)}`;
        const safeName = `${Date.now()}_${randomBytes(3).toString('hex')}${ext}`;
        const destDir = resolveUnder(mediaDir, category);
        await fs.mkdir(destDir, { recursive: true });
        await fs.writeFile(path.join(destDir, safeName), buffer);

        reply.send({ success: true, localPath: `local-image://${category}/${safeName}` });
      } catch (err) {
        reply.code(500).send({ success: false, error: String(err) });
      }
    },
  );
};
