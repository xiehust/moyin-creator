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

const FORBIDDEN_FIELDS = new Set(['__proto__', 'constructor', 'prototype']);

const fieldNameSchema = z.string()
  .min(1)
  .max(200)
  .refine((k: string) => !FORBIDDEN_FIELDS.has(k), 'field name is not allowed');

/**
 * Per-entry update of a stored `{ state, version }` document, so that clients
 * holding a stale copy only touch what the user actually changed:
 * - items: array of records identified by `id`
 * - keys:  plain object, updated key by key
 * - set:   replace the whole field
 */
export const storagePatchSchema = z.object({
  version: z.number().optional(),
  fields: z.record(fieldNameSchema, z.discriminatedUnion('op', [
    z.object({
      op: z.literal('items'),
      upsert: z.array(z.object({ id: z.string() }).passthrough()),
      remove: z.array(z.string()),
    }),
    z.object({
      op: z.literal('keys'),
      set: z.record(fieldNameSchema, z.unknown()),
      remove: z.array(fieldNameSchema),
    }),
    z.object({ op: z.literal('set'), value: z.unknown() }),
  ])),
});

export type StoragePatch = z.infer<typeof storagePatchSchema>;
