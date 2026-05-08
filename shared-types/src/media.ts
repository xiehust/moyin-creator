// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { z } from 'zod';

export const mediaCategorySchema = z.string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_\-]+$/, 'category must match [A-Za-z0-9_\\-]+');

export const mediaFilenameSchema = z.string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_\-.]+$/, 'filename must match [A-Za-z0-9_\\-.]+');

export const saveMediaRequestSchema = z.object({
  url: z.string().min(1),
  filename: z.string().min(1),
});

export const saveMediaResponseSchema = z.object({
  success: z.boolean(),
  localPath: z.string().optional(),
  error: z.string().optional(),
});

export const readBase64RequestSchema = z.object({
  localPath: z.string().min(1),
});

export const readBase64ResponseSchema = z.object({
  success: z.boolean(),
  base64: z.string().optional(),
  mimeType: z.string().optional(),
  size: z.number().optional(),
  error: z.string().optional(),
});
