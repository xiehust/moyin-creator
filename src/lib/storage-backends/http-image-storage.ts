// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { apiFetch } from '@/lib/api-fetch';

export interface ImageStorageApi {
  saveImage: (url: string, category: string, filename: string) =>
    Promise<{ success: boolean; localPath?: string; error?: string }>;
  readAsBase64: (localPath: string) =>
    Promise<{ success: boolean; base64?: string; mimeType?: string; size?: number; error?: string }>;
  deleteImage: (localPath: string) => Promise<boolean>;
  getImagePath: (localPath: string) => Promise<string | null>;
  getAbsolutePath: (localPath: string) => Promise<string | null>;
}

function parseLocal(url: string): { category: string; filename: string } | null {
  const m = url.match(/^local-image:\/\/([^/]+)\/(.+)$/);
  if (!m) return null;
  return { category: m[1], filename: decodeURIComponent(m[2]) };
}

export function createHttpImageStorage(): ImageStorageApi {
  return {
    saveImage: async (url, category, filename) => {
      const res = await apiFetch(`/api/media/${encodeURIComponent(category)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url, filename }),
      });
      if (!res.ok) return { success: false, error: `HTTP ${res.status}` };
      return res.json();
    },

    readAsBase64: async (localPath) => {
      const res = await apiFetch('/api/media/read-base64', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ localPath }),
      });
      if (!res.ok) return { success: false, error: `HTTP ${res.status}` };
      return res.json();
    },

    deleteImage: async (localPath) => {
      const loc = parseLocal(localPath);
      if (!loc) return false;
      const res = await apiFetch(
        `/api/media/${encodeURIComponent(loc.category)}/${encodeURIComponent(loc.filename)}`,
        { method: 'DELETE' },
      );
      return res.ok;
    },

    // In web mode return an HTTP URL the browser can render
    getImagePath: async (localPath) => {
      const loc = parseLocal(localPath);
      if (!loc) return null;
      return `/media/${encodeURIComponent(loc.category)}/${encodeURIComponent(loc.filename)}`;
    },

    // Absolute path is Electron-only (used by FFmpeg etc.)
    getAbsolutePath: async () => null,
  };
}
