// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { z } from 'zod';

export const imageHostProviderSchema = z.object({
  name: z.string(),
  platform: z.string(),
  baseUrl: z.string().optional(),
  uploadPath: z.string().optional(),
  apiKeyParam: z.string().optional(),
  apiKeyHeader: z.string().optional(),
  apiKeyFormField: z.string().optional(),
  expirationParam: z.string().optional(),
  imageField: z.string().optional(),
  imagePayloadType: z.enum(['base64', 'file']).optional(),
  nameField: z.string().optional(),
  staticFormFields: z.record(z.string()).optional(),
  responseUrlField: z.string().optional(),
  responseDeleteUrlField: z.string().optional(),
});

export const imageHostUploadRequestSchema = z.object({
  provider: imageHostProviderSchema,
  apiKey: z.string(),
  imageData: z.string(),
  options: z.object({
    name: z.string().optional(),
    expiration: z.number().optional(),
  }).optional(),
});

export const imageHostUploadResponseSchema = z.object({
  success: z.boolean(),
  url: z.string().optional(),
  deleteUrl: z.string().optional(),
  error: z.string().optional(),
});
