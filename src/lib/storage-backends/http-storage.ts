// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { StateStorage } from 'zustand/middleware';
import { apiFetch } from '@/lib/api-fetch';

export function createHttpStorage(): StateStorage {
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
    removeItem: async (key) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new Error(`storage remove failed: ${res.status}`);
    },
  };
}
