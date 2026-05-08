// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { imageHostUploadRequestSchema } from '@moyin/shared-types';
import { parseDataUrl, downloadToBuffer, extFromMime } from '../lib/download.js';
import { parseLocalImageUrl } from '../lib/local-url.js';
import { resolveUnder } from '../lib/paths.js';

interface Options {
  mediaDir: string;
}

export const imageHostRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const { mediaDir } = opts;

  app.post<{ Body: unknown }>('/api/image-host/upload', async (req, reply) => {
    const parsed = imageHostUploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ success: false, error: 'invalid body' });
      return;
    }
    const { provider, apiKey, imageData, options } = parsed.data;

    try {
      let buffer: Buffer;
      let mimeType = 'image/png';
      const dataUrl = parseDataUrl(imageData);
      if (dataUrl) {
        buffer = dataUrl.buffer;
        mimeType = dataUrl.mimeType;
      } else if (/^https?:\/\//i.test(imageData)) {
        buffer = await downloadToBuffer(imageData);
      } else {
        const loc = parseLocalImageUrl(imageData);
        if (!loc) { reply.code(400).send({ success: false, error: 'unsupported image source' }); return; }
        buffer = await fs.readFile(resolveUnder(mediaDir, path.join(loc.category, loc.filename)));
      }

      const uploadUrl = resolveUploadUrl(provider);
      if (!uploadUrl) { reply.send({ success: false, error: '图床上传地址未配置' }); return; }

      const fieldName = provider.imageField || 'image';
      const nameField = provider.nameField || 'name';
      const payloadType = provider.imagePayloadType || 'base64';

      const formData = new FormData();
      for (const [k, v] of Object.entries(provider.staticFormFields || {})) formData.append(k, v);
      if (provider.apiKeyFormField && apiKey) formData.append(provider.apiKeyFormField, apiKey);

      if (payloadType === 'file') {
        const filename = options?.name && /\.[a-z0-9]{2,8}$/i.test(options.name)
          ? options.name
          : `${options?.name || 'upload'}.${extFromMime(mimeType)}`;
        formData.append(fieldName, new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
      } else {
        formData.append(fieldName, buffer.toString('base64'));
      }
      if (options?.name) formData.append(nameField, options.name);

      const url = new URL(uploadUrl);
      if (provider.apiKeyParam && apiKey) url.searchParams.set(provider.apiKeyParam, apiKey);
      if (provider.expirationParam && options?.expiration) {
        url.searchParams.set(provider.expirationParam, String(options.expiration));
      }

      const headers: Record<string, string> = { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8' };
      if (provider.apiKeyHeader && apiKey) headers[provider.apiKeyHeader] = apiKey;

      const res = await fetch(url.toString(), { method: 'POST', headers, body: formData });
      const text = await res.text();
      let data: unknown = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }

      if (!res.ok) {
        const msg = getByPath(data, 'error.message') ?? getByPath(data, 'message') ?? text ?? `${res.status}`;
        reply.send({ success: false, error: typeof msg === 'string' ? msg : String(msg) });
        return;
      }

      const urlField = getByPath(data, provider.responseUrlField || 'url');
      const deleteField = getByPath(data, provider.responseDeleteUrlField || 'delete_url');
      const extracted = text.match(/https?:\/\/[^\s"'<>]+/i)?.[0];

      if (urlField) {
        reply.send({
          success: true,
          url: typeof urlField === 'string' ? urlField : String(urlField),
          deleteUrl: deleteField != null ? String(deleteField) : undefined,
        });
        return;
      }
      if (extracted) { reply.send({ success: true, url: extracted }); return; }
      reply.send({ success: false, error: `图床 ${provider.name} 上传成功但未返回 URL` });
    } catch (err) {
      reply.send({ success: false, error: String(err) });
    }
  });
};

function resolveUploadUrl(p: { baseUrl?: string; uploadPath?: string }): string {
  const up = (p.uploadPath || '').trim();
  if (/^https?:\/\//i.test(up)) return up;
  const base = (p.baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  if (!up) return base;
  return `${base}${up.startsWith('/') ? up : '/' + up}`;
}

function getByPath(obj: unknown, p?: string): unknown {
  if (!p || typeof obj !== 'object' || obj === null) return undefined;
  return p.split('.').reduce<unknown>((acc, k) => {
    if (typeof acc !== 'object' || acc === null) return undefined;
    return (acc as Record<string, unknown>)[k];
  }, obj);
}
