// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * 计算两份 state 之间按条目的差异，以及把差异合并到已保存的内容。
 * Web 版通过 PATCH /api/storage/:key 由 server 合并，格式对应 shared-types 的 storagePatchSchema；
 * 桌面版用 applyChanges 在本地合并。
 */

export type JsonObject = Record<string, unknown>;
type Item = JsonObject & { id: string };

export type FieldChange =
  | { op: 'items'; upsert: Item[]; remove: string[] }
  | { op: 'keys'; set: JsonObject; remove: string[] }
  | { op: 'set'; value: unknown };

export interface StoragePatch {
  version?: number;
  fields: Record<string, FieldChange>;
}

export const isObject = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isItemList = (v: unknown): v is Item[] =>
  Array.isArray(v) && v.every((item) => isObject(item) && typeof item.id === 'string');

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function diffField(prev: unknown, next: unknown): FieldChange | null {
  if (isItemList(next) && (prev === undefined || isItemList(prev))) {
    // 同一个 id 可能出现多次（旧版复制项目留下的）：内容与其中任意一份相同就算没改；
    // 只要有一份改了，就把这个 id 的各份一起提交，合并时整组替换
    const known = new Map<string, Set<string>>();
    for (const item of prev ?? []) {
      known.set(item.id, (known.get(item.id) ?? new Set()).add(JSON.stringify(item)));
    }
    const kept = new Set(next.map((item) => item.id));
    const changed = new Set(
      next.filter((item) => !known.get(item.id)?.has(JSON.stringify(item))).map((item) => item.id),
    );
    const upsert = next.filter((item) => changed.has(item.id));
    const remove = [...known.keys()].filter((id) => !kept.has(id));
    return prev === undefined || upsert.length || remove.length ? { op: 'items', upsert, remove } : null;
  }
  if (isObject(next) && (prev === undefined || isObject(prev))) {
    const before = prev ?? {};
    const set = Object.fromEntries(
      Object.entries(next).filter(([k, v]) => v !== undefined && !same(before[k], v)),
    );
    const remove = Object.keys(before).filter((k) => next[k] === undefined);
    return prev === undefined || Object.keys(set).length || remove.length ? { op: 'keys', set, remove } : null;
  }
  return same(prev, next) ? null : { op: 'set', value: next };
}

/** `prev` 为 null 表示服务器上还没有这份数据。没有差异时返回 null。 */
export function diffState(prev: JsonObject | null, next: JsonObject): Record<string, FieldChange> | null {
  const fields: Record<string, FieldChange> = {};
  for (const [name, value] of Object.entries(next)) {
    if (value === undefined) continue;
    const change = diffField(prev?.[name], value);
    if (change) fields[name] = change;
  }
  return Object.keys(fields).length ? fields : null;
}

/** 把差异合并到已保存的 state，没有提到的内容保持原样。`state` 为 null 表示还没有文件。 */
export function applyChanges(state: JsonObject | null, fields: Record<string, FieldChange>): JsonObject {
  const next: JsonObject = { ...state };
  for (const [name, change] of Object.entries(fields)) {
    const current = next[name] ?? undefined;
    if (change.op === 'set') {
      next[name] = change.value;
    } else if (change.op === 'keys') {
      const removed = new Set(change.remove);
      next[name] = Object.fromEntries(
        Object.entries({ ...(isObject(current) ? current : {}), ...change.set }).filter(([k]) => !removed.has(k)),
      );
    } else {
      if (current !== undefined && !Array.isArray(current)) throw new Error(`数据文件格式不正确：${name}`);
      const removed = new Set(change.remove);
      const pending = new Map<string, Item[]>();
      for (const item of change.upsert) pending.set(item.id, [...(pending.get(item.id) ?? []), item]);
      const replaced = new Set(pending.keys());
      const kept = (current ?? []).flatMap((item: unknown) => {
        const id = isObject(item) && typeof item.id === 'string' ? item.id : null;
        if (id === null || (!removed.has(id) && !replaced.has(id))) return [item];
        const items = pending.get(id) ?? []; // 在第一次出现的位置替换，后面同 id 的去掉
        pending.delete(id);
        return items;
      });
      next[name] = [...kept, ...[...pending.values()].flat()];
    }
  }
  return next;
}
