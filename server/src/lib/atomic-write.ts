// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Write `content` to `targetPath` atomically via temp file + rename.
 * Creates parent directories as needed.
 */
export async function atomicWriteFile(
  targetPath: string,
  content: string | Uint8Array,
): Promise<void> {
  const parent = path.dirname(targetPath);
  await fs.mkdir(parent, { recursive: true });

  const tmpName = `.${path.basename(targetPath)}.${randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(parent, tmpName);

  try {
    await fs.writeFile(tmpPath, content);
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}
