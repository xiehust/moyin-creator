// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import * as path from 'node:path';
import { storageKeySchema } from '@moyin/shared-types';

/**
 * Resolve `relative` under `root` and throw if the result escapes `root`.
 * Always returns an absolute, normalized path.
 */
export function resolveUnder(root: string, relative: string): string {
  if (path.isAbsolute(relative)) {
    throw new Error(`refuse to resolve absolute path: ${relative}`);
  }
  const absoluteRoot = path.resolve(root);
  const resolved = path.resolve(absoluteRoot, relative);
  const rel = path.relative(absoluteRoot, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`path escapes root (outside ${absoluteRoot}): ${relative}`);
  }
  return resolved;
}

/** Validate a storage key (used for routes). Delegates to the shared zod schema. */
export function assertSafeKey(key: string): void {
  storageKeySchema.parse(key);
}
