// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * File Storage Adapter for Zustand
 * Uses Electron's file system for unlimited storage
 * Falls back to localStorage in browser
 */

import type { StateStorage } from 'zustand/middleware';
import { detectMode } from './runtime-mode';
import { createWebListStorage, createWebStorage, load, refuseWrite } from './web-storage';
import { isObject } from './storage-diff';

// Type declarations for the fileStorage API exposed by preload
declare global {
  interface Window {
    fileStorage?: {
      getItem: (key: string) => Promise<string | null>;
      setItem: (key: string, value: string) => Promise<boolean>;
      removeItem: (key: string) => Promise<boolean>;
      backup: (key: string) => Promise<string | null>;
      exists: (key: string) => Promise<boolean>;
      listKeys: (prefix: string) => Promise<string[]>;
      listDirs: (prefix: string) => Promise<string[]>;
      removeDir: (prefix: string) => Promise<boolean>;
    };
  }
}

const isElectron = (): boolean => {
  return typeof window !== 'undefined' && !!window.fileStorage;
};

// Check if data has meaningful content (not just empty state)
const hasRichData = (jsonStr: string | null): boolean => {
  if (!jsonStr) return false;
  try {
    const data = JSON.parse(jsonStr);
    const state = data.state || data;
    
    // Check common store patterns for meaningful data
    if (state.projects && Array.isArray(state.projects) && state.projects.length > 1) return true;
    if (state.splitScenes && Array.isArray(state.splitScenes) && state.splitScenes.length > 0) return true;
    if (state.scenes && Array.isArray(state.scenes) && state.scenes.length > 0) return true;
    if (state.episodes && Array.isArray(state.episodes) && state.episodes.length > 0) return true;
    if (state.characters && Array.isArray(state.characters) && state.characters.length > 0) return true;
    if (state.media && Array.isArray(state.media) && state.media.length > 0) return true;
    
    // For director store, check nested project data
    if (state.projects && typeof state.projects === 'object') {
      for (const projectId of Object.keys(state.projects)) {
        const proj = state.projects[projectId];
        if (proj.splitScenes && proj.splitScenes.length > 0) return true;
        if (proj.screenplay) return true;
      }
    }
    
    // Check data size as fallback (more than 1KB likely has real data)
    return jsonStr.length > 1000;
  } catch {
    return jsonStr.length > 1000;
  }
};

const electronStorage: StateStorage = {
  getItem: async (name: string): Promise<string | null> => {
    console.log(`[Storage] getItem: ${name}, isElectron: ${isElectron()}`);
    if (isElectron()) {
      // Get data from all sources
      const fileData = await window.fileStorage!.getItem(name);
      // 主进程读取出错时也返回 null，不能当作“文件不存在”
      if (fileData === null && await window.fileStorage!.exists(name)) {
        throw new Error(`文件读取失败：${name}`);
      }
      const localData = localStorage.getItem(name);
      let idbData: string | null = null;
      try {
        idbData = await getFromIndexedDB(name);
      } catch (e) {
        // IndexedDB not available
      }
      
      console.log(`[Storage] Data sizes for ${name}: file=${fileData?.length || 0}, local=${localData?.length || 0}, idb=${idbData?.length || 0}`);
      
      // Determine which data source has the richest data
      const fileHasData = hasRichData(fileData);
      const localHasData = hasRichData(localData);
      const idbHasData = hasRichData(idbData);
      
      console.log(`[Storage] Rich data check for ${name}: file=${fileHasData}, local=${localHasData}, idb=${idbHasData}`);
      
      // Priority: localStorage > IndexedDB > file (for migration)
      // Only migrate when the file does not exist (or is empty): never replace saved data
      if (localHasData && !fileData) {
        console.log(`[Storage] Migrating ${name} from localStorage to file storage (richer data)...`);
        await window.fileStorage!.setItem(name, localData!);
        localStorage.removeItem(name);
        console.log(`[Storage] Migration complete for ${name}`);
        return localData;
      }
      
      if (idbHasData && !fileData && !localHasData) {
        console.log(`[Storage] Migrating ${name} from IndexedDB to file storage (richer data)...`);
        await window.fileStorage!.setItem(name, idbData!);
        await removeFromIndexedDB(name);
        console.log(`[Storage] Migration complete for ${name}`);
        return idbData;
      }
      
      // Clean up old data if file storage has the data
      if (fileHasData) {
        if (localData) {
          console.log(`[Storage] Cleaning up localStorage for ${name}`);
          localStorage.removeItem(name);
        }
        if (idbData) {
          console.log(`[Storage] Cleaning up IndexedDB for ${name}`);
          await removeFromIndexedDB(name);
        }
        return fileData;
      }
      
      // Return whatever we have
      return fileData || localData || idbData || null;
    }
    // Fallback to localStorage (browser mode)
    return localStorage.getItem(name);
  },

  setItem: async (name: string, value: string): Promise<void> => {
    console.log(`[Storage] setItem: ${name}, size: ${value.length} chars, isElectron: ${isElectron()}`);
    if (isElectron()) {
      try {
        const result = await window.fileStorage!.setItem(name, value);
        console.log(`[Storage] File save result for ${name}:`, result);
        return;
      } catch (error) {
        console.error('[Storage] File storage setItem error:', error);
      }
    }
    // Fallback to localStorage
    try {
      localStorage.setItem(name, value);
    } catch (error) {
      console.error('localStorage setItem error:', error);
    }
  },

  removeItem: async (name: string): Promise<void> => {
    if (isElectron()) {
      try {
        await window.fileStorage!.removeItem(name);
        return;
      } catch (error) {
        console.error('File storage removeItem error:', error);
      }
    }
    localStorage.removeItem(name);
  },
};

const localOnlyStorage: StateStorage = {
  getItem: async (name) => localStorage.getItem(name),
  setItem: async (name, value) => {
    try { localStorage.setItem(name, value); } catch (error) { console.error('localStorage setItem error:', error); }
  },
  removeItem: async (name) => localStorage.removeItem(name),
};

function pickBackend(web: StateStorage, electron: StateStorage): StateStorage {
  const mode = detectMode();
  if (mode === 'electron') return electron;
  if (mode === 'web') return web;
  return localOnlyStorage;
}

const dispatchTo = (web: StateStorage, electron = electronStorage): StateStorage => ({
  getItem: (name) => pickBackend(web, electron).getItem(name),
  setItem: (name, value) => pickBackend(web, electron).setItem(name, value),
  removeItem: (name) => pickBackend(web, electron).removeItem(name),
});

export const fileStorage = dispatchTo(createWebStorage());

/** 文件是否包含可用的项目列表。 */
export function isProjectList(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isObject(parsed) && isObject(parsed.state) && Array.isArray(parsed.state.projects);
  } catch {
    return false;
  }
}

/** 桌面版的项目列表：读取失败或内容损坏时禁止写入，由 StorageGuard 提示。 */
function createElectronListStorage(): StateStorage {
  let loaded = false;
  return {
    ...electronStorage,
    getItem: (name) => load(name, async () => {
      const value = await electronStorage.getItem(name);
      // 空文件会读成 null，但它不是“没有列表”
      if (value === null ? await window.fileStorage!.exists(name) : !isProjectList(value)) {
        throw new Error('项目列表文件已损坏');
      }
      return { value, commit: () => { loaded = true; } };
    }, () => { loaded = false; }),
    setItem: async (name, value) => (loaded ? electronStorage.setItem(name, value) : refuseWrite(name)),
  };
}

/** 项目列表专用：Web 版按条目更新；读取失败时都不写入。 */
export const projectListStorage = dispatchTo(createWebListStorage(), createElectronListStorage());

// Helper to get data from IndexedDB (for migration)
const getFromIndexedDB = (name: string): Promise<string | null> => {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open('moyin-creator-db', 1);
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('zustand-storage')) {
          resolve(null);
          return;
        }
        const transaction = db.transaction('zustand-storage', 'readonly');
        const store = transaction.objectStore('zustand-storage');
        const getRequest = store.get(name);
        getRequest.onerror = () => resolve(null);
        getRequest.onsuccess = () => resolve(getRequest.result ?? null);
      };
    } catch {
      resolve(null);
    }
  });
};

const removeFromIndexedDB = (name: string): Promise<void> => {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open('moyin-creator-db', 1);
      request.onerror = () => resolve();
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('zustand-storage')) {
          resolve();
          return;
        }
        const transaction = db.transaction('zustand-storage', 'readwrite');
        const store = transaction.objectStore('zustand-storage');
        store.delete(name);
        resolve();
      };
    } catch {
      resolve();
    }
  });
};

// Migration helper (kept for backward compatibility, but migration now happens in getItem)
export const migrateFromLocalStorage = async (_key: string): Promise<void> => {
  // Migration now happens automatically in fileStorage.getItem
};

// For backward compatibility
export const indexedDBStorage = fileStorage;
