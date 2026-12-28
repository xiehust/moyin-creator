// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * 复制项目时改写数据，使副本与原项目完全独立：
 * - 项目 ID 换成副本的 ID；
 * - 角色、场景、素材及其文件夹换成新 id，剧本、导演、S级里的引用同步更新。
 */
import { isObject } from './storage-diff';

/** 条目按 projectId 归属的 store */
const OWNED_STORES = new Set(['characters', 'scenes', 'media']);

const stateOf = (doc: unknown): unknown => (isObject(doc) && 'state' in doc ? doc.state : doc);

/** `files`：store 名 → 解析后的文件内容。返回改写后的内容，不修改传入的数据。 */
export function rewriteProjectCopy(
  files: Map<string, unknown>, sourceId: string, copyId: string,
): Map<string, unknown> {
  const replacements = new Map([[sourceId, copyId]]);
  for (const [store, doc] of files) {
    const state = stateOf(doc);
    if (!OWNED_STORES.has(store) || !isObject(state)) continue;
    for (const item of Object.values(state).filter(Array.isArray).flat()) {
      if (isObject(item) && typeof item.id === 'string') {
        replacements.set(item.id, `${item.id}-${copyId.slice(0, 8)}`);
      }
    }
  }

  const replaceText = (text: string): string => {
    const exact = replacements.get(text);
    if (exact) return exact;
    // S级素材引用的 id 是固定前缀加角色或场景 id
    const [, prefix, id] = text.match(/^(char_|scene_lib_)(.+)$/) ?? [];
    const renamed = id && replacements.get(id);
    return renamed ? prefix + renamed : text;
  };
  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') return replaceText(value);
    if (Array.isArray(value)) return value.map(rewrite);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [replaceText(k), rewrite(v)]));
  };

  return new Map([...files].map(([store, doc]) => [store, rewrite(doc)]));
}
