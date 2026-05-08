// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { atomicWriteFile } from './atomic-write.js';

describe('atomicWriteFile', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes content to a file', async () => {
    const target = path.join(tmpDir, 'out.json');
    await atomicWriteFile(target, '{"hello":"world"}');
    expect(fs.readFileSync(target, 'utf-8')).toBe('{"hello":"world"}');
  });

  it('creates parent directories if missing', async () => {
    const target = path.join(tmpDir, 'deep/nested/file.json');
    await atomicWriteFile(target, 'x');
    expect(fs.existsSync(target)).toBe(true);
  });

  it('overwrites existing file', async () => {
    const target = path.join(tmpDir, 'out.json');
    fs.writeFileSync(target, 'old');
    await atomicWriteFile(target, 'new');
    expect(fs.readFileSync(target, 'utf-8')).toBe('new');
  });

  it('leaves no temp files on success', async () => {
    const target = path.join(tmpDir, 'out.json');
    await atomicWriteFile(target, 'x');
    const siblings = fs.readdirSync(tmpDir);
    expect(siblings).toEqual(['out.json']);
  });
});
