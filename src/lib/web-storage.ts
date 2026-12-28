// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Web 版的 Zustand 存储适配器。
 * 桌面版（project-storage.ts）共用角色/场景/素材的适配器，以及“没读到就不写”的保护。
 *
 * 多人共用一个 server，而 persist 每次都会写出内存里的整份数据，所以这里保证：
 * - 没有成功读到的数据不能写。404 是“没有数据”，其他错误是“读取失败”。
 * - 只写与上次读到（或写成功）的内容不同的部分。
 * - 项目列表和角色/场景/素材按条目更新，不整份覆盖。
 * - 同一份数据的写入依次发送；失败后修改留在内存里，等待重试。
 */
import type { StateStorage } from 'zustand/middleware';
import { createHttpStorage } from './storage-backends/http-storage';
import { diffState, isObject, type JsonObject, type StoragePatch } from './storage-diff';
import {
  clearLoadFailure, clearSaveFailure, reportLoadFailure, reportSaveFailure, useStorageStatus,
} from './storage-status';

const http = createHttpStorage();

// ==================== 文档：服务器上的一份数据 ====================

abstract class Doc<T> {
  desired: T;
  private sending: Promise<boolean> | null = null;

  /** `base` 是已知的服务器内容。 */
  constructor(readonly key: string, protected base: T) {
    this.desired = base;
  }

  abstract isDirty(): boolean;
  protected abstract send(target: T): Promise<void>;

  /** 把未保存的修改发到服务器，返回是否已全部保存。发送期间的新修改合并到下一次。 */
  flush(): Promise<boolean> {
    this.sending ??= this.sendAll();
    return this.sending;
  }

  private async sendAll(): Promise<boolean> {
    await null; // 让 flush() 先记下 sending，finally 才能可靠地清掉它
    try {
      while (this.isDirty()) {
        const target = this.desired;
        await this.send(target);
        this.base = target;
      }
      clearSaveFailure(this.key);
      return true;
    } catch (error) {
      console.error(`[WebStorage] 保存失败 ${this.key}:`, error);
      reportSaveFailure(this.key, error);
      return false;
    } finally {
      this.sending = null;
    }
  }
}

/** 整份写入（剧本、导演、S级、时间线、应用设置），同一份数据最后写入生效。 */
class WholeDoc extends Doc<string | null> {
  isDirty() { return this.desired !== this.base; }
  protected async send(target: string | null) { await http.setItem(this.key, target!); }
}

/** 按条目写入（项目列表、角色、场景、素材）。 */
class EntriesDoc extends Doc<JsonObject> {
  /** `stored` 为 false 表示服务器上没有这个文件，首次写入要带上全部内容。 */
  constructor(
    key: string, base: JsonObject, private stored: boolean,
    private patch: SplitBackend['patchItem'] = http.patchItem,
  ) { super(key, base); }

  isDirty() { return diffState(this.base, this.desired) !== null; }

  protected async send(target: JsonObject) {
    const fields = diffState(this.stored ? this.base : null, target);
    if (fields) await this.patch(this.key, { version: 0, fields });
    this.stored = true;
  }
}

const wholeDocs = new Map<string, WholeDoc>();
const entriesDocs = new Map<string, EntriesDoc>();
const allDocs = () => [...wholeDocs.values(), ...entriesDocs.values()];

/** 重试所有没存上的修改。 */
export async function flushPendingWrites(): Promise<void> {
  await Promise.all(allDocs().map((doc) => doc.flush()));
}

export function hasUnsavedChanges(): boolean {
  return allDocs().some((doc) => doc.isDirty());
}

// ==================== 读取 ====================

class UnsavedChangesError extends Error {
  constructor() { super('之前的修改还没有保存'); }
}

const loadSeq = new Map<string, number>();
const loading = new Set<string>();

/** 执行一次读取；`read` 返回的 commit 只在成功且没有被更新的读取取代时调用。 */
export async function load(
  name: string,
  read: () => Promise<{ value: string | null; commit: () => void }>,
  onReadFailure: () => void,
): Promise<string | null> {
  const seq = (loadSeq.get(name) ?? 0) + 1;
  loadSeq.set(name, seq);
  loading.add(name);
  const isCurrent = () => loadSeq.get(name) === seq;
  try {
    const { value, commit } = await read();
    if (!isCurrent()) return null; // persist 同样会丢弃被取代的结果
    commit();
    clearLoadFailure(name);
    return value;
  } catch (error) {
    if (isCurrent()) {
      if (!(error instanceof UnsavedChangesError)) onReadFailure();
      reportLoadFailure(name, error);
    }
    throw error;
  } finally {
    if (isCurrent()) loading.delete(name);
  }
}

/** 先等相关写入完成再读，避免用旧内容替换刚改过的数据。 */
async function readSettled<T>(matches: (key: string) => boolean, read: () => Promise<T>): Promise<T> {
  const related = () => allDocs().filter((doc) => matches(doc.key));
  for (;;) {
    const saved = await Promise.all(related().map((doc) => doc.flush()));
    if (saved.includes(false)) throw new UnsavedChangesError();
    const before = related().map((doc) => doc.desired);
    const result = await read();
    const after = related().map((doc) => doc.desired);
    if (after.length === before.length && after.every((v, i) => v === before[i])) return result;
  }
}

/** 数据还没有读到，拒绝写入。正在读取时不提示，读取结果会替换内存数据。 */
export function refuseWrite(name: string): void {
  console.warn(`[Storage] ${name} 尚未读取成功，已阻止写入`);
  if (!loading.has(name) && !(name in useStorageStatus.getState().loadFailures)) {
    reportLoadFailure(name, new Error('数据尚未读取'));
  }
}

function parseState(raw: string): JsonObject {
  const parsed: unknown = JSON.parse(raw);
  const state = isObject(parsed) && 'state' in parsed ? parsed.state : parsed;
  if (!isObject(state)) throw new Error('数据文件格式不正确');
  return state;
}

// ==================== 按项目区分的 store ====================

interface PersistedStore {
  getState(): unknown;
  persist: {
    getOptions(): {
      name?: string;
      version?: number;
      merge?(persisted: unknown, current: unknown): unknown;
      partialize?(state: unknown): unknown;
    };
  };
}

const projectStores = new Map<string, PersistedStore>();
/** store 名 → 内存数据所属的项目；null 表示没有打开的项目。 */
export const loadedProject = new Map<string, string | null>();

/**
 * 登记按项目区分的 store，用于换算读取后的基准内容，以及判断项目是否已完整加载。
 * 必须在 store 创建后立即调用，早于首次读取完成。
 */
export function registerProjectStore(store: PersistedStore): void {
  projectStores.set(store.persist.getOptions().name!, store);
}

export function isProjectLoaded(projectId: string): boolean {
  return [...projectStores.keys()].every((name) => loadedProject.get(name) === projectId);
}

/**
 * store 的 merge/partialize 会规范化数据（补默认值、去掉 base64 等）。
 * 用规范化之后的内容作基准，才不会把这些差异当成用户的修改。
 */
function toPersisted(name: string, state: JsonObject): { state: JsonObject; version?: number } {
  const store = projectStores.get(name);
  if (!store) return { state, version: 0 };
  const { merge, partialize, version } = store.persist.getOptions();
  const merged = merge!(state, store.getState());
  return JSON.parse(JSON.stringify({ state: partialize!(merged), version }));
}

export interface ProjectContext {
  /** 等项目列表读取成功。 */
  ready: () => Promise<void>;
  activeProjectId: () => string | null;
  /** 除当前项目外需要一起读取的项目（跨项目共享）。 */
  sharedProjectIds?: () => string[];
  /** 项目是否还在列表里。提供时，不再写入已删除项目的文件。 */
  projectExists?: (projectId: string) => boolean;
}

/**
 * 迁移前的整份旧文件里有所有项目的数据，只取这个项目的部分，转成现在的格式。
 * 整份放进内存的话，其他项目的旧数据可能随后被写回它们的新文件。
 * 旧文件里没有这个项目，或旧文件本身已损坏时，返回 null。
 */
export function pickLegacyProject(raw: string | null, projectId: string): string | null {
  if (!raw) return null;
  try {
    const state = parseState(raw);
    if (!isObject(state.projects)) {
      // 时间线不区分项目；其他情况是单个项目的数据
      return !('activeProjectId' in state) || state.activeProjectId === projectId ? raw : null;
    }
    const { projects, ...rest } = state;
    const projectData = (projects as JsonObject)[projectId];
    if (!projectData) return null;
    return JSON.stringify({ state: { ...rest, activeProjectId: projectId, projectData }, version: 0 });
  } catch (error) {
    console.warn('[Storage] 旧文件已损坏，忽略它:', error);
    return null;
  }
}

/** 整个 store 属于当前项目：_p/{projectId}/{storeName} */
export function createWebProjectStorage(storeName: string, context: ProjectContext): StateStorage {
  return {
    getItem: (name) => {
      let key: string | null = null;
      return load(name, async () => {
        await context.ready();
        const pid = context.activeProjectId();
        if (!pid) return { value: null, commit: () => { loadedProject.set(name, null); } };

        const projectKey = key = `_p/${pid}/${storeName}`;
        const raw = await readSettled((k) => k === projectKey, async () => http.getItem(projectKey));
        const value = raw || pickLegacyProject(await http.getItem(name), pid);
        return {
          value,
          commit: () => {
            wholeDocs.set(projectKey, new WholeDoc(
              projectKey, raw ? JSON.stringify(toPersisted(name, parseState(raw))) : null,
            ));
            loadedProject.set(name, pid);
          },
        };
      }, () => {
        if (key) wholeDocs.delete(key);
        loadedProject.delete(name);
      });
    },

    setItem: async (name, value) => {
      const state = parseState(value);
      const pid = 'activeProjectId' in state ? state.activeProjectId : loadedProject.get(name);
      if (pid === null) return; // 没有打开项目，没有可保存的内容
      const doc = wholeDocs.get(`_p/${pid}/${storeName}`);
      if (!doc) return refuseWrite(name);
      doc.desired = value;
      await doc.flush();
    },

    // persist 只在 clearStorage() 时调用，应用没有用到
    removeItem: async () => {},
  };
}

interface SplitRules {
  split(state: unknown, projectId: string): { projectData: unknown; sharedData: unknown };
  merge(projectData: unknown, sharedData: unknown): unknown;
}

/** 读写各个文件的方式；默认通过 server，桌面版直接读写本地文件。 */
export interface SplitBackend {
  /** 没有文件时返回 null，读取失败时抛错。 */
  getItem: (key: string) => Promise<string | null>;
  patchItem: (key: string, patch: StoragePatch) => Promise<void>;
  /** 其他项目的文件读不出来时跳过它，而不是让当前项目也打不开。 */
  skipUnreadableProjects?: boolean;
}

const httpBackend: SplitBackend = {
  getItem: async (key) => http.getItem(key),
  patchItem: http.patchItem,
};

const mapLists = (state: JsonObject, map: (items: unknown[], field: string) => unknown[]): JsonObject =>
  Object.fromEntries(Object.entries(state).map(([field, v]) => [field, Array.isArray(v) ? map(v, field) : v]));

/**
 * 项目目录下的条目都属于这个项目。旧版复制项目时没有改 projectId，
 * 副本里的条目仍标着原项目，保存时会写进原项目的文件，所以读取时按目录纠正。
 */
const withOwner = (state: JsonObject, projectId: string): JsonObject =>
  mapLists(state, (items) => items.map((item) =>
    isObject(item) && !item.isSystem && item.projectId !== projectId ? { ...item, projectId } : item));

/** 条目分别属于各项目或共享库：_p/{projectId}/{storeName} 和 _shared/{storeName} */
export function createWebSplitStorage(
  storeName: string, { split, merge }: SplitRules, context: ProjectContext, backend: SplitBackend = httpBackend,
): StateStorage {
  const sharedKey = `_shared/${storeName}`;
  const keyOf = (pid: string) => `_p/${pid}/${storeName}`;
  const isOurs = (key: string) => key === sharedKey || (key.startsWith('_p/') && key.endsWith(`/${storeName}`));
  /** 当前内存数据包含的项目 */
  let includedProjects: string[] = [];

  /** 把内存数据拆成各文件的内容。非当前项目只含条目，不含界面状态等单值字段。 */
  const splitByFile = (state: JsonObject, activeId: string, projectIds: Iterable<string>) => {
    const parts = new Map<string, JsonObject>([[sharedKey, split(state, activeId).sharedData as JsonObject]]);
    for (const pid of projectIds) {
      const data = split(state, pid).projectData as JsonObject;
      parts.set(keyOf(pid), pid === activeId
        ? data
        : Object.fromEntries(Object.entries(data).filter(([, v]) => Array.isArray(v))));
    }
    return parts;
  };

  return {
    getItem: (name) => load(name, async () => {
      await context.ready();
      const activeId = context.activeProjectId();
      if (!activeId) return { value: null, commit: () => { loadedProject.set(name, null); } };

      const others = (context.sharedProjectIds?.() ?? []).filter((id) => id !== activeId);
      const files = await readSettled(isOurs, async () => {
        const result = new Map<string, JsonObject | null>();
        await Promise.all([sharedKey, ...[...others, activeId].map(keyOf)].map(async (key) => {
          try {
            const raw = await backend.getItem(key);
            result.set(key, raw ? parseState(raw) : null);
          } catch (error) {
            if (!backend.skipUnreadableProjects || key === sharedKey || key === keyOf(activeId)) throw error;
            console.warn(`[Storage] 跳过读不出来的文件 ${key}:`, error);
          }
        }));
        return result;
      });
      const projectIds = [...others, activeId].filter((pid) => files.has(keyOf(pid)));

      // 迁移前的整份旧文件：只补上还没有独立文件的部分
      const legacyRaw = [...files.values()].includes(null) ? await backend.getItem(name) : null;
      let legacy: unknown = null;
      try {
        legacy = legacyRaw ? merge(null, parseState(legacyRaw)) : null;
      } catch (error) {
        console.warn(`[Storage] 旧文件已损坏，忽略它 ${name}:`, error);
      }

      // 旧版复制出来的项目与原项目的条目 id 相同，而 store 按 id 修改条目，同时放进内存会一起被改。
      // 每个 id 只保留一处：当前项目优先，其次是较早的项目（新项目排在列表前面）。没放进内存的条目不会被写。
      const seen = new Set<string>();
      const withoutTwins = (part: unknown): unknown => {
        if (!isObject(part)) return part;
        const claimed: string[] = [];
        const visible = mapLists(part, (items, field) => items.filter((item) => {
          if (!isObject(item) || typeof item.id !== 'string') return true;
          const key = `${field}/${item.id}`;
          claimed.push(key);
          return !seen.has(key);
        }));
        claimed.forEach((key) => seen.add(key));
        return visible;
      };
      const projectParts = new Map<string, unknown>();
      for (const pid of [...projectIds].reverse()) {
        const file = files.get(keyOf(pid));
        projectParts.set(pid, withoutTwins(file ? withOwner(file, pid) : legacy && split(legacy, pid).projectData));
      }

      let state = merge(null, withoutTwins(files.get(sharedKey) ?? (legacy && split(legacy, activeId).sharedData)));
      for (const pid of projectIds) state = merge(projectParts.get(pid), state);
      return {
        value: JSON.stringify({ state, version: 0 }),
        commit: () => {
          const parts = splitByFile(toPersisted(name, state as JsonObject).state, activeId, projectIds);
          for (const key of [...entriesDocs.keys()].filter(isOurs)) entriesDocs.delete(key);
          for (const [key, base] of parts) entriesDocs.set(key, new EntriesDoc(key, base, files.get(key) != null, backend.patchItem));
          includedProjects = projectIds;
          loadedProject.set(name, activeId);
        },
      };
    }, () => {}), // 内存仍是上一次成功读取的数据，对它的修改仍按条目保存，不会覆盖别的内容

    setItem: async (name, value) => {
      const activeId = loadedProject.get(name);
      if (activeId === null) return;
      if (activeId === undefined) return refuseWrite(name);
      const exists = (pid: string) => context.projectExists?.(pid) ?? true;
      if (!exists(activeId)) return; // 内存里是已删项目的数据，等打开其他项目时重新读取

      const state = parseState(value);
      const projectIds = new Set(includedProjects);
      for (const item of Object.values(state).filter(Array.isArray).flat()) {
        if (typeof item?.projectId === 'string') projectIds.add(item.projectId);
      }
      const touched = [...splitByFile(state, activeId, [...projectIds].filter(exists))].map(([key, desired]) => {
        // 没有读过的项目以空内容为基准，只会新增条目
        const empty = Object.fromEntries(Object.keys(desired).map((k) => [k, []]));
        const doc = entriesDocs.get(key) ?? new EntriesDoc(key, empty, false, backend.patchItem);
        entriesDocs.set(key, doc);
        doc.desired = desired;
        return doc;
      });
      await Promise.all(touched.map((doc) => doc.flush()));
    },

    removeItem: async () => {},
  };
}

// ==================== 全局数据 ====================

/** 整份读写的全局数据，如应用设置。 */
export function createWebStorage(): StateStorage {
  return {
    getItem: (name) => load(name, async () => {
      const value = await readSettled((k) => k === name, async () => http.getItem(name));
      return { value, commit: () => { wholeDocs.set(name, new WholeDoc(name, value)); } };
    }, () => { wholeDocs.delete(name); }),
    setItem: async (name, value) => {
      const doc = wholeDocs.get(name);
      if (!doc) return refuseWrite(name);
      doc.desired = value;
      await doc.flush();
    },
    removeItem: async (name) => {
      wholeDocs.delete(name);
      await http.removeItem(name);
    },
  };
}

/** 项目列表：新增、改名、删除都只更新对应的那一条。 */
export function createWebListStorage(): StateStorage {
  return {
    getItem: (name) => load(name, async () => {
      const value = await readSettled((k) => k === name, async () => http.getItem(name));
      const base = value ? parseState(value) : {};
      return { value, commit: () => { entriesDocs.set(name, new EntriesDoc(name, base, value !== null)); } };
    }, () => { entriesDocs.delete(name); }),
    setItem: async (name, value) => {
      const doc = entriesDocs.get(name);
      if (!doc) return refuseWrite(name);
      doc.desired = parseState(value);
      await doc.flush();
    },
    removeItem: async (name) => {
      entriesDocs.delete(name);
      await http.removeItem(name);
    },
  };
}
