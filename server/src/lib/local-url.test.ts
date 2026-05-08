// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { parseLocalImageUrl } from './local-url.js';

describe('parseLocalImageUrl', () => {
  it('parses local-image://cat/file.png', () => {
    expect(parseLocalImageUrl('local-image://characters/abc.png')).toEqual({
      category: 'characters', filename: 'abc.png',
    });
  });

  it('decodes URL-encoded filenames', () => {
    expect(parseLocalImageUrl('local-image://cat/a%2Db.png')).toEqual({
      category: 'cat', filename: 'a-b.png',
    });
  });

  it('rejects paths with traversal', () => {
    expect(parseLocalImageUrl('local-image://..//etc/passwd')).toBeNull();
  });

  it('returns null for non-local-image URLs', () => {
    expect(parseLocalImageUrl('https://example.com/a.png')).toBeNull();
  });
});
