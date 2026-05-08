// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { mediaCategorySchema, mediaFilenameSchema } from '@moyin/shared-types';

export function parseLocalImageUrl(url: string): { category: string; filename: string } | null {
  const m = url.match(/^local-image:\/\/([^/]+)\/(.+)$/);
  if (!m) return null;
  const category = m[1];
  let filename: string;
  try { filename = decodeURIComponent(m[2]); } catch { return null; }
  if (!mediaCategorySchema.safeParse(category).success) return null;
  if (!mediaFilenameSchema.safeParse(filename).success) return null;
  return { category, filename };
}
