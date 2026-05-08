// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { useMemo } from 'react';
import { detectMode, getApiBase } from '@/lib/runtime-mode';

export function useResolvedImageUrl(rawUrl: string | null | undefined): string | null {
  return useMemo(() => {
    if (!rawUrl) return null;
    return resolveMediaUrl(rawUrl);
  }, [rawUrl]);
}

/** Pure helper — same logic, usable outside React. */
export function resolveMediaUrl(url: string): string {
  if (!url.startsWith('local-image://')) return url;
  const mode = detectMode();
  if (mode === 'electron') return url; // Electron protocol handler takes care of it
  // web or browser-only: rewrite to /media/ path
  const m = url.match(/^local-image:\/\/([^/]+)\/(.+)$/);
  if (!m) return url;
  return `${getApiBase()}/media/${encodeURIComponent(m[1])}/${encodeURIComponent(decodeURIComponent(m[2]))}`;
}
