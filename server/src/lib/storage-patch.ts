// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { StoragePatch } from '@moyin/shared-types';

/** The stored document cannot be patched without risking its content. */
export class StoragePatchConflict extends Error {}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Apply `patch` to the stored document text (`null` = file does not exist yet). */
export function applyStoragePatch(raw: string | null, patch: StoragePatch): string {
  let doc: unknown = { state: {} };
  if (raw !== null) {
    try { doc = JSON.parse(raw); }
    catch { throw new StoragePatchConflict('stored data is not valid JSON'); }
  }
  if (!isRecord(doc)) throw new StoragePatchConflict('stored data is not an object');

  // Some legacy files hold the bare state without the { state, version } wrapper.
  const state = 'state' in doc ? doc.state : doc;
  if (!isRecord(state)) throw new StoragePatchConflict('stored state is not an object');

  for (const [field, change] of Object.entries(patch.fields)) {
    const current = state[field] ?? undefined;
    if (change.op === 'set') {
      state[field] = change.value;
    } else if (change.op === 'items') {
      if (current !== undefined && !Array.isArray(current)) {
        throw new StoragePatchConflict(`stored field is not an array: ${field}`);
      }
      // An id may occur more than once in a file; all its entries are replaced as a group
      const pending = new Map<string, unknown[]>();
      for (const item of change.upsert) pending.set(item.id, [...(pending.get(item.id) ?? []), item]);
      const replaced = new Set(pending.keys());
      const removed = new Set(change.remove);
      const next: unknown[] = [];
      for (const item of current ?? []) {
        const id = isRecord(item) && typeof item.id === 'string' ? item.id : null;
        if (id !== null && removed.has(id)) continue;
        if (id !== null && replaced.has(id)) {
          next.push(...(pending.get(id) ?? []));
          pending.delete(id);
        } else {
          next.push(item);
        }
      }
      state[field] = [...next, ...[...pending.values()].flat()];
    } else {
      if (current !== undefined && !isRecord(current)) {
        throw new StoragePatchConflict(`stored field is not an object: ${field}`);
      }
      const next = { ...current, ...change.set };
      for (const key of change.remove) delete next[key];
      state[field] = next;
    }
  }

  if (doc !== state && patch.version !== undefined) doc.version = patch.version;
  return JSON.stringify(doc);
}
