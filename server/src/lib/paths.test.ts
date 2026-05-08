// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { resolveUnder, assertSafeKey } from './paths.js';
import * as path from 'node:path';

describe('resolveUnder', () => {
  const root = path.resolve('/tmp/moyin-test');

  it('resolves a safe relative path', () => {
    expect(resolveUnder(root, 'foo/bar.json')).toBe(path.join(root, 'foo/bar.json'));
  });

  it('rejects paths with ".."', () => {
    expect(() => resolveUnder(root, '../etc/passwd')).toThrow(/outside/i);
  });

  it('rejects paths with embedded ".."', () => {
    expect(() => resolveUnder(root, 'foo/../../etc')).toThrow(/outside/i);
  });

  it('rejects absolute paths', () => {
    expect(() => resolveUnder(root, '/etc/passwd')).toThrow(/absolute/i);
  });
});

describe('assertSafeKey', () => {
  it('accepts nested project keys', () => {
    expect(() => assertSafeKey('_p/abc-123/script')).not.toThrow();
  });

  it('rejects ".." segments', () => {
    expect(() => assertSafeKey('_p/../secret')).toThrow();
  });

  it('rejects leading slash', () => {
    expect(() => assertSafeKey('/etc/passwd')).toThrow();
  });

  it('rejects empty string', () => {
    expect(() => assertSafeKey('')).toThrow();
  });
});
