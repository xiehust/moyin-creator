// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Project-Scoped Storage Adapters for Zustand
 * 
 * Routes store data to per-project files under _p/{projectId}/
 * and shared data to _shared/
 */

import type { StateStorage } from 'zustand/middleware';
import { fileStorage } from './indexed-db-storage';
import { useProjectStore, whenProjectsLoaded } from '@/stores/project-store';
import { useAppSettingsStore } from '@/stores/app-settings-store';
import { detectMode } from './runtime-mode';
import { createWebProjectStorage, createWebSplitStorage, load, loadedProject, refuseWrite } from './web-storage';

// ==================== Helpers ====================

/**
 * Get current activeProjectId from project-store.
 * MUST be called synchronously (before any await) to avoid race conditions.
 */
function getActiveProjectId(): string | null {
  try {
    return useProjectStore.getState().activeProjectId;
  } catch {
    return null;
  }
}

/**
 * Get resource sharing settings from app-settings-store.
 */
function getResourceSharing(): { shareCharacters: boolean; shareScenes: boolean; shareMedia: boolean } {
  try {
    return useAppSettingsStore.getState().resourceSharing;
  } catch {
    return { shareCharacters: true, shareScenes: true, shareMedia: true };
  }
}

/**
 * Get all project IDs from project-store.
 */
function getAllProjectIds(): string[] {
  try {
    return useProjectStore.getState().projects.map(p => p.id);
  } catch {
    return [];
  }
}

// ==================== Load tracking (desktop) ====================

/** store 名 → 已成功读取过的项目。只有这些项目的数据可以写。 */
const loadedPids = new Map<string, Set<string>>();

/**
 * 读取文件。主进程读取出错时也返回 null，所以文件存在却读不到时要抛错，
 * 不能当作“没有数据”。
 */
async function readStored(key: string): Promise<string | null> {
  const data = await fileStorage.getItem(key);
  if (data !== null || !window.fileStorage) return data;
  const raw = await window.fileStorage.getItem(key);
  if (raw === null && await window.fileStorage.exists(key)) throw new Error(`文件读取失败：${key}`);
  return raw || null;
}

/** 包装 getItem：记录内存数据属于哪个项目；读取失败时登记故障，由 StorageGuard 提示。 */
function trackLoad(read: (name: string) => Promise<string | null>): StateStorage['getItem'] {
  return (name) => {
    let pid: string | null = null;
    return load(name, async () => {
      await whenProjectsLoaded();
      pid = getActiveProjectId();
      const value = await read(name);
      if (value) JSON.parse(value); // 内容损坏也算读取失败
      return {
        value,
        commit: () => {
          loadedProject.set(name, pid);
          if (pid) loadedPids.set(name, (loadedPids.get(name) ?? new Set()).add(pid));
        },
      };
    }, () => {
      if (pid) loadedPids.get(name)?.delete(pid);
      if (loadedProject.get(name) === pid) loadedProject.delete(name);
    });
  };
}

/** `pid` 为 null 表示读取时没有打开的项目。 */
function canWrite(name: string, pid: string | null | undefined): pid is string | null {
  if (pid === null) return true;
  if (pid && !getAllProjectIds().includes(pid)) return false; // 项目已删除，不再生成它的文件
  if (pid && loadedPids.get(name)?.has(pid)) return true;
  if (!pid || pid === getActiveProjectId()) refuseWrite(name);
  return false;
}

// ==================== Project-Scoped Storage ====================

/**
 * Creates a StateStorage that routes data to _p/{activeProjectId}/{storeName}.json
 * Used for stores that are entirely project-scoped (script, director, timeline).
 * 
 * On getItem: reads from _p/{pid}/{storeName}, falls back to legacy key if not migrated
 * On setItem: writes to _p/{pid}/{storeName}
 */
export function createProjectScopedStorage(storeName: string): StateStorage {
  if (detectMode() === 'web') {
    return createWebProjectStorage(storeName, { ready: whenProjectsLoaded, activeProjectId: getActiveProjectId });
  }
  return {
    getItem: trackLoad(async (name) => {
      // 等待 project-store 完成 rehydration，确保拿到正确的 activeProjectId
      // 否则启动时可能读到默认值 "default-project"，导致读错文件
      await whenProjectsLoaded();

      const pid = getActiveProjectId();
      
      if (!pid) {
        console.warn(`[ProjectStorage] No activeProjectId, falling back to legacy key: ${name}`);
        return readStored(name);
      }

      const projectKey = `_p/${pid}/${storeName}`;
      
      // Try project-scoped path first
      const projectData = await readStored(projectKey);
      if (projectData) {
        console.log(`[ProjectStorage] Loaded ${storeName} for project ${pid.substring(0, 8)}`);
        return projectData;
      }

      // Fall back to legacy monolithic file (pre-migration)
      console.log(`[ProjectStorage] Project file not found for ${storeName}, trying legacy key: ${name}`);
      return readStored(name);
    }),

    setItem: async (name: string, value: string): Promise<void> => {
      // Extract the intended project ID from the data being persisted.
      // This ensures data is always written to the correct per-project file,
      // even if getActiveProjectId() returns a different value due to race conditions
      // (e.g., during app startup when project-store hasn't rehydrated yet,
      //  or during project duplication when createProject changes the active ID).
      // Data without a project ID (timeline) belongs to the project it was loaded for,
      // which is not the active one after the active project was deleted.
      let dataProjectId: string | null = null;
      try {
        const parsed = JSON.parse(value);
        const state = parsed?.state ?? parsed;
        if (state && typeof state === 'object' && typeof state.activeProjectId === 'string') {
          dataProjectId = state.activeProjectId;
        }
      } catch {
        // If we can't parse the value, fall back to the loaded project
      }

      const pid = dataProjectId || loadedProject.get(name);
      if (!canWrite(name, pid)) return;
      
      if (!pid) {
        // No project active, save to legacy location
        await fileStorage.setItem(name, value);
        return;
      }

      // Log a warning if there's a mismatch (indicates a race condition was avoided)
      const routerPid = getActiveProjectId();
      if (dataProjectId && routerPid && dataProjectId !== routerPid) {
        console.warn(
          `[ProjectStorage] Routing mismatch for ${storeName}: data.pid=${dataProjectId.substring(0, 8)}, ` +
          `router.pid=${routerPid.substring(0, 8)}. Using data.pid to prevent cross-project overwrite.`
        );
      }

      const projectKey = `_p/${pid}/${storeName}`;
      console.log(`[ProjectStorage] Saving ${storeName} for project ${pid.substring(0, 8)} (${Math.round(value.length / 1024)}KB)`);
      await fileStorage.setItem(projectKey, value);
    },

    removeItem: async (name: string): Promise<void> => {
      const pid = getActiveProjectId();
      if (!pid) {
        await fileStorage.removeItem(name);
        return;
      }
      const projectKey = `_p/${pid}/${storeName}`;
      await fileStorage.removeItem(projectKey);
    },
  };
}

// ==================== Split Storage ====================

/**
 * Split/merge function types for flat-array stores.
 * splitFn: takes the persisted state object and splits it into project-specific and shared parts
 * mergeFn: merges project-specific and shared data back into a single state object
 */
export type SplitFn<T = any> = (state: T, projectId: string) => { projectData: T; sharedData: T };
export type MergeFn<T = any> = (projectData: T | null, sharedData: T | null) => T;

/**
 * Creates a StateStorage that splits flat-array data between:
 * - _p/{activeProjectId}/{storeName}.json (project-specific items)
 * - _shared/{storeName}.json (shared/global items)
 * 
 * Used for stores with flat arrays that have projectId fields (media, characters, scenes).
 * 
 * @param storeName - Base name for the storage files
 * @param splitFn - Function to split state into project and shared parts
 * @param mergeFn - Function to merge project and shared parts back together
 * @param sharingKey - Optional key in resourceSharing settings to check (e.g., 'shareCharacters')
 */
export function createSplitStorage<T = any>(
  storeName: string,
  splitFn: SplitFn<T>,
  mergeFn: MergeFn<T>,
  sharingKey?: 'shareCharacters' | 'shareScenes' | 'shareMedia',
): StateStorage {
  if (detectMode() === 'web') {
    return createWebSplitStorage(storeName, { split: splitFn, merge: mergeFn }, {
      ready: whenProjectsLoaded,
      activeProjectId: getActiveProjectId,
      sharedProjectIds: () => (sharingKey && getResourceSharing()[sharingKey] ? getAllProjectIds() : []),
    });
  }
  return {
    getItem: trackLoad(async (name) => {
      // 等待 project-store 完成 rehydration
      await whenProjectsLoaded();

      const pid = getActiveProjectId();
      
      if (!pid) {
        console.warn(`[SplitStorage] No activeProjectId, falling back to legacy key: ${name}`);
        return readStored(name);
      }

      const projectKey = `_p/${pid}/${storeName}`;
      const sharedKey = `_shared/${storeName}`;
      
      // Try to read current project's data
      const projectRaw = await readStored(projectKey);
      
      // If project file doesn't exist, try legacy file (pre-migration)
      if (!projectRaw) {
        console.log(`[SplitStorage] Project file not found for ${storeName}, trying legacy key: ${name}`);
        return readStored(name);
      }

      // Check if cross-project sharing is enabled
      let sharingEnabled = false;
      if (sharingKey) {
        const sharing = getResourceSharing();
        sharingEnabled = sharing[sharingKey];
      }
      // Load shared data (items without projectId).
      // 它会随每次保存写回，读取失败或内容损坏时要抛错，不能当作空数据继续
      const sharedRaw = sharingEnabled ? await readStored(sharedKey) : null;
      const sharedParsed = sharedRaw ? JSON.parse(sharedRaw) : null;
      const sharedPayload: T | null = sharedParsed?.state ?? sharedParsed;

      try {
        const projectState = JSON.parse(projectRaw);
        const projectPayload = projectState?.state ?? projectState;

        if (sharingEnabled) {
          // Cross-project sharing ON: load ALL projects' data + shared
          const allPids = getAllProjectIds();
          const otherPayloads: T[] = [];
          
          for (const otherPid of allPids) {
            if (otherPid === pid) continue; // Current project already loaded
            const otherKey = `_p/${otherPid}/${storeName}`;
            try {
              const otherRaw = await fileStorage.getItem(otherKey);
              if (otherRaw) {
                const otherParsed = JSON.parse(otherRaw);
                otherPayloads.push(otherParsed?.state ?? otherParsed);
              }
            } catch {
              // Skip corrupted project files
            }
          }

          // Merge: shared → other projects → current project (last gets priority for currentFolderId etc.)
          let merged: T = mergeFn(null, sharedPayload);
          for (const pd of otherPayloads) {
            merged = mergeFn(pd, merged);
          }
          merged = mergeFn(projectPayload, merged);

          console.log(`[SplitStorage] Loaded ${storeName}: ${allPids.length} projects merged (sharing ON)`);
          return JSON.stringify({
            state: merged,
            version: projectState?.version ?? 0,
          });
        } else {
          // Cross-project sharing OFF: only current project's data
          console.log(`[SplitStorage] Loaded ${storeName}: project-only for ${pid.substring(0, 8)} (sharing OFF)`);
          return JSON.stringify({
            state: projectPayload,
            version: projectState?.version ?? 0,
          });
        }
      } catch (error) {
        console.error(`[SplitStorage] Failed to parse/merge ${storeName}:`, error);
        return projectRaw;
      }
    }),

    setItem: async (name: string, value: string): Promise<void> => {
      const pid = loadedProject.get(name);
      if (!canWrite(name, pid)) return;
      
      if (!pid) {
        await fileStorage.setItem(name, value);
        return;
      }

      try {
        const parsed = JSON.parse(value);
        const state = parsed.state ?? parsed;
        const version = parsed.version ?? 0;

        // Collect ALL unique projectIds from the state.
        // When sharing is ON, the store may contain items from other projects
        // that were modified (e.g. adding a variation to a character from another project).
        // We must write each project's data back to its own file.
        const allPids = new Set<string>([pid]);
        for (const val of Object.values(state as Record<string, unknown>)) {
          if (Array.isArray(val)) {
            for (const item of val) {
              if (item && typeof item === 'object' && 'projectId' in item &&
                  typeof (item as any).projectId === 'string') {
                allPids.add((item as any).projectId);
              }
            }
          }
        }

        // Write each project's data to its respective file
        for (const projectId of allPids) {
          const { projectData } = splitFn(state as T, projectId);
          const key = `_p/${projectId}/${storeName}`;
          const payload = JSON.stringify({ state: projectData, version });
          await fileStorage.setItem(key, payload);
        }

        // Write shared data (items without projectId)
        const { sharedData } = splitFn(state as T, pid);
        const sharedKey = `_shared/${storeName}`;
        const sharedPayload = JSON.stringify({ state: sharedData, version });
        await fileStorage.setItem(sharedKey, sharedPayload);
        
        console.log(`[SplitStorage] Saved ${storeName} to ${allPids.size} project(s) + shared`);
      } catch (error) {
        console.error(`[SplitStorage] Failed to split ${storeName}, saving to legacy:`, error);
        await fileStorage.setItem(name, value);
      }
    },

    removeItem: async (name: string): Promise<void> => {
      const pid = getActiveProjectId();
      if (!pid) {
        await fileStorage.removeItem(name);
        return;
      }
      const projectKey = `_p/${pid}/${storeName}`;
      await fileStorage.removeItem(projectKey);
      // Note: shared data is NOT removed when a single project's data is removed
    },
  };
}
