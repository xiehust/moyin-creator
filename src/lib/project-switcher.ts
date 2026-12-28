// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Project Switcher
 * 
 * Coordinates project switching across all stores:
 * 1. Updates activeProjectId in project-store
 * 2. Rehydrates all project-scoped stores from new project's files
 * 
 * Must be used instead of directly calling setActiveProject()
 * to ensure data consistency across stores.
 */

import { useProjectStore } from '@/stores/project-store';
import { useScriptStore } from '@/stores/script-store';
import { useDirectorStore } from '@/stores/director-store';
import { useMediaStore } from '@/stores/media-store';
import { useCharacterLibraryStore } from '@/stores/character-library-store';
import { useSceneStore } from '@/stores/scene-store';
import { useSimpleTimelineStore } from '@/stores/simple-timeline-store';
import { useSClassStore } from '@/stores/sclass-store';
import { useAppSettingsStore } from '@/stores/app-settings-store';
import { detectMode } from './runtime-mode';
import { useStorageStatus } from './storage-status';
import { flushPendingWrites, isProjectLoaded } from './web-storage';

/**
 * Switch to a different project. Saves current project data and loads new project data.
 * 
 * CRITICAL: The execution order matters! We must:
 * 1. Update project-store's activeProjectId (so storage adapters route to new project files)
 * 2. Rehydrate all stores (loads data from new project's per-project files)
 * 3. THEN sync internal activeProjectId (by this time data is already loaded, so persist
 *    writes will save correct data instead of empty defaults)
 * 
 * Previous bug: setting internal activeProjectId BEFORE rehydrate triggered persist writes
 * that overwrote per-project files with empty/default data.
 * 
 * @param newProjectId - The project ID to switch to
 * @returns Promise that resolves when all stores have been rehydrated
 */
export async function switchProject(newProjectId: string): Promise<void> {
  const currentId = useProjectStore.getState().activeProjectId;
  
  // No-op if same project. On the web the active project may not be loaded yet
  // (a read failed, or deleting the previous one made it active).
  if (currentId === newProjectId && (detectMode() !== 'web' || isProjectLoaded(newProjectId))) return;

  console.log(`[ProjectSwitcher] Switching from ${currentId?.substring(0, 8) ?? 'none'} to ${newProjectId.substring(0, 8)}`);

  // 1. Wait briefly for any pending persist writes to complete
  //    (persist middleware fires setItem synchronously on state change,
  //     but the actual IPC write is async)
  await new Promise((r) => setTimeout(r, 50));

  // 2. Update ONLY the project-store's activeProjectId
  //    This controls which per-project files the storage adapters read/write.
  //    DO NOT set activeProjectId on individual stores yet — that triggers persist
  //    writes which would overwrite per-project files with empty data.
  useProjectStore.getState().setActiveProject(newProjectId);

  await loadProjectStores(newProjectId);
}

/** Steps 3-5 of switchProject: load the active project's data into all stores. */
async function loadProjectStores(newProjectId: string): Promise<void> {
  // 3. Rehydrate all project-scoped stores FIRST
  //    The storage adapters call getActiveProjectId() → reads from project-store → newProjectId
  //    So they'll read from _p/{newProjectId}/ directory
  try {
    await useScriptStore.persist.rehydrate();
  } catch (e) {
    console.warn('[ProjectSwitcher] Failed to rehydrate script store:', e);
  }

  try {
    await useDirectorStore.persist.rehydrate();
  } catch (e) {
    console.warn('[ProjectSwitcher] Failed to rehydrate director store:', e);
  }

  try {
    await useMediaStore.persist.rehydrate();
  } catch (e) {
    console.warn('[ProjectSwitcher] Failed to rehydrate media store:', e);
  }

  try {
    await useCharacterLibraryStore.persist.rehydrate();
  } catch (e) {
    console.warn('[ProjectSwitcher] Failed to rehydrate character library:', e);
  }

  try {
    await useSceneStore.persist.rehydrate();
  } catch (e) {
    console.warn('[ProjectSwitcher] Failed to rehydrate scene store:', e);
  }

  try {
    await useSimpleTimelineStore.persist.rehydrate();
  } catch (e) {
    console.warn('[ProjectSwitcher] Failed to rehydrate timeline store:', e);
  }

  try {
    await useSClassStore.persist.rehydrate();
  } catch (e) {
    console.warn('[ProjectSwitcher] Failed to rehydrate sclass store:', e);
  }

  // rehydrate() never rejects, so ask the web adapter whether everything was read.
  // Continuing after a failed read (or for a superseded switch) would fill the
  // stores with empty defaults. StorageGuard tells the user and offers a retry.
  if (detectMode() === 'web' && (
    useProjectStore.getState().activeProjectId !== newProjectId || !isProjectLoaded(newProjectId)
  )) return;

  // 4. NOW sync internal activeProjectId in stores that track it.
  //    By this point, per-project data is already loaded into memory via rehydrate(),
  //    so the persist write triggered here will save the correct data (not empty defaults).
  useScriptStore.getState().setActiveProjectId(newProjectId);
  useDirectorStore.getState().setActiveProjectId(newProjectId);
  useSClassStore.getState().setActiveProjectId(newProjectId);

  // 5. Ensure project data exists in stores that need it
  useScriptStore.getState().ensureProject(newProjectId);
  useDirectorStore.getState().ensureProject(newProjectId);
  useSClassStore.getState().ensureProject(newProjectId);

  console.log(`[ProjectSwitcher] Switch complete → ${newProjectId.substring(0, 8)}`);
}

/** Web only: resend unsaved changes and reload everything that failed to load. */
export async function retryStorage(): Promise<void> {
  const failed = Object.keys(useStorageStatus.getState().loadFailures);
  useStorageStatus.setState({ authExpired: false });
  await flushPendingWrites();

  for (const store of [useAppSettingsStore, useProjectStore]) {
    if (failed.includes(store.persist.getOptions().name!)) await store.persist.rehydrate();
  }
  if (!useProjectStore.persist.hasHydrated()) return;

  const { activeProjectId } = useProjectStore.getState();
  if (activeProjectId && Object.keys(useStorageStatus.getState().loadFailures).length > 0) {
    await loadProjectStores(activeProjectId);
  }
}
