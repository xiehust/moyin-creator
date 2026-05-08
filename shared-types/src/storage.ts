// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { z } from 'zod';

/**
 * Storage keys use path-like format: "foo" or "_p/{projectId}/script".
 * Server must reject keys containing ".." or absolute paths.
 */
export const storageKeySchema = z.string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_\-/]+$/, 'key must match [A-Za-z0-9_\\-/]+')
  .refine((k: string) => !k.includes('..'), 'key must not contain ".."')
  .refine((k: string) => !k.startsWith('/'), 'key must not start with /')
  .refine((k: string) => !k.endsWith('/'), 'key must not end with /');

export const storageListResponseSchema = z.object({
  keys: z.array(z.string()),
});

export const storageListDirsResponseSchema = z.object({
  dirs: z.array(z.string()),
});
