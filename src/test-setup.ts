// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Vitest global setup.
 *
 * Node.js 22's built-in Response constructor rejects null-body status codes
 * (204, 205, 304) as invalid.  The WHATWG Fetch spec allows them in *received*
 * responses and test mocks legitimately use them, so we patch the constructor
 * to substitute status 200 for internal construction when a null-body code is
 * requested, then restore the real status via Object.defineProperty.
 */

const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const OriginalResponse = globalThis.Response;

class PatchedResponse extends OriginalResponse {
  constructor(body?: BodyInit | null, init?: ResponseInit) {
    const status = init?.status;
    if (status !== undefined && NULL_BODY_STATUSES.has(status)) {
      // Construct with a safe status code, then override.
      super(body ?? null, { ...init, status: 200 });
      Object.defineProperty(this, 'status', { value: status, writable: false, enumerable: true, configurable: true });
    } else {
      super(body ?? null, init);
    }
  }
}

// Preserve all static methods (redirect, error, json) on the patched class.
Object.setPrototypeOf(PatchedResponse, OriginalResponse);

globalThis.Response = PatchedResponse as unknown as typeof Response;
