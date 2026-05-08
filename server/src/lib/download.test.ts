// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { parseDataUrl } from './download.js';

describe('parseDataUrl', () => {
  it('parses standard data URL', () => {
    const r = parseDataUrl('data:image/png;base64,iVBORw0KGgo=');
    expect(r).not.toBeNull();
    expect(r!.mimeType).toBe('image/png');
    expect(r!.buffer.length).toBeGreaterThan(0);
  });

  it('returns null for non-data URL', () => {
    expect(parseDataUrl('https://example.com/a.png')).toBeNull();
  });

  it('returns null for invalid base64', () => {
    const r = parseDataUrl('data:image/png;base64,');
    expect(r).toBeNull();
  });
});
