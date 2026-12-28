// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { StateStorage } from 'zustand/middleware';
import { apiFetch } from '@/lib/api-fetch';
import type { StoragePatch } from '@/lib/storage-diff';

export interface HttpStorage extends StateStorage {
  /** 只更新文档中指定的条目，由 server 原子地合并。 */
  patchItem: (key: string, patch: StoragePatch) => Promise<void>;
}

/** 直接对应 /api/storage 的读写；404 返回 null，其他失败一律抛错。 */
export function createHttpStorage(): HttpStorage {
  return {
    getItem: async (key) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`storage get failed: ${res.status}`);
      return await res.text();
    },
    setItem: async (key, value) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: value,
      });
      if (!res.ok) throw new Error(`storage set failed: ${res.status}`);
    },
    patchItem: async (key, patch) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(`storage patch failed: ${res.status}`);
    },
    removeItem: async (key) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new Error(`storage remove failed: ${res.status}`);
    },
  };
}
