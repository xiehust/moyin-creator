// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Storage Migration: Monolithic → Per-Project Files
 * 
 * Splits old single-file stores into per-project directories:
 *   _p/{projectId}/script.json, director.json, media.json, characters.json, scenes.json
 *   _shared/media.json, characters.json, scenes.json
 * 
 * Safe: only creates files that do not exist yet; old files are never changed
 * Idempotent: the _p/_migrated flag is written only after every step succeeded,
 *   so an interrupted migration simply continues on next startup
 */

import { fileStorage } from './indexed-db-storage';
import { isObject } from './storage-diff';
import { defaultProjectData as defaultScriptData } from '@/stores/script-store';
import { defaultProjectData as defaultDirectorData } from '@/stores/director-store';

const MIGRATION_FLAG_KEY = '_p/_migrated';

/**
 * 目标文件确认不存在时才写入。已有的文件（包括读不出来或损坏的）可能是更新的数据，一律不动。
 * 写入失败时抛错，这样不会标记迁移完成，下次启动会接着做。
 */
async function writeIfMissing(key: string, value: string): Promise<boolean> {
  if (await window.fileStorage!.exists(key)) return false;
  if (!await window.fileStorage!.setItem(key, value)) throw new Error(`写入失败：${key}`);
  return true;
}

/** 旧文件的内容；没有或已损坏时返回 null（重试也没有用），读取失败时抛错。 */
async function readLegacy(legacyKey: string) {
  const raw = await fileStorage.getItem(legacyKey);
  if (!raw) {
    console.log(`[Migration] ${legacyKey} not found, skipping.`);
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return { raw, state: parsed.state ?? parsed, version: parsed.version ?? 0 };
  } catch (error) {
    console.error(`[Migration] ${legacyKey} is corrupted, skipping:`, error);
    return null;
  }
}

/**
 * Run migration if needed. Should be called early in app initialization,
 * before stores rehydrate from the new per-project paths.
 */
export async function migrateToProjectStorage(): Promise<void> {
  // Only run in Electron
  if (!window.fileStorage) return;

  // Check migration flag
  try {
    const flagExists = await window.fileStorage.exists(MIGRATION_FLAG_KEY);
    if (flagExists) {
      console.log('[Migration] Already migrated, skipping.');
      return;
    }
  } catch {
    // exists() not available, check by trying to read
    const flag = await fileStorage.getItem(MIGRATION_FLAG_KEY);
    if (flag) return;
  }

  console.log('[Migration] Starting per-project migration...');

  try {
    // 1. Read project index to get all project IDs
    const projectStoreRaw = await fileStorage.getItem('moyin-project-store');
    if (!projectStoreRaw) {
      console.log('[Migration] No project store found, nothing to migrate.');
      await writeMigrationFlag();
      return;
    }

    const projectStoreData = JSON.parse(projectStoreRaw);
    const projectState = projectStoreData.state ?? projectStoreData;
    const projectIds: string[] = (projectState.projects ?? []).map((p: any) => p.id);

    if (projectIds.length === 0) {
      console.log('[Migration] No projects found, nothing to migrate.');
      await writeMigrationFlag();
      return;
    }

    console.log(`[Migration] Found ${projectIds.length} projects: ${projectIds.map(id => id.substring(0, 8)).join(', ')}`);

    // 2. Migrate Record-based stores (script, director)
    await migrateRecordStore('moyin-script-store', 'script', projectIds);
    await migrateRecordStore('moyin-director-store', 'director', projectIds);

    // 3. Migrate flat-array stores (media, characters, scenes)
    await migrateFlatStore('moyin-media-store', 'media', projectIds, {
      arrayKeys: ['mediaFiles', 'folders'],
      projectIdField: 'projectId',
      sharedFilter: (item: any, key: string) => {
        if (key === 'folders') return item.isSystem || !item.projectId;
        return !item.projectId;
      },
    });

    await migrateFlatStore('moyin-character-library', 'characters', projectIds, {
      arrayKeys: ['characters', 'folders'],
      projectIdField: 'projectId',
      sharedFilter: (item: any) => !item.projectId,
    });

    await migrateFlatStore('moyin-scene-store', 'scenes', projectIds, {
      arrayKeys: ['scenes', 'folders'],
      projectIdField: 'projectId',
      sharedFilter: (item: any) => !item.projectId,
    });

    // 4. Migrate timeline (simple: whole state is project-scoped, assign to active project)
    await migrateTimelineStore(projectState.activeProjectId || projectIds[0]);

    // 5. Write migration flag
    await writeMigrationFlag();

    // 6. Rename old files to .bak (via a special IPC or just leave them)
    // The old files will be ignored by the new storage adapters since they check _p/ first
    console.log('[Migration] ✅ Migration complete! Old files remain as fallback.');

  } catch (error) {
    console.error('[Migration] ❌ Migration failed:', error);
    // Don't write flag - will retry on next startup
  }
}

// ==================== Record Store Migration ====================

async function migrateRecordStore(
  legacyKey: string,
  storeName: string,
  projectIds: string[],
): Promise<void> {
  const legacy = await readLegacy(legacyKey);
  if (!legacy) return;
  const { state, version } = legacy;
  const projects = state.projects;

  if (!projects || typeof projects !== 'object') {
    console.log(`[Migration] ${legacyKey} has no projects record, skipping.`);
    return;
  }

  let migratedCount = 0;
  for (const pid of Object.keys(projects)) {
    const projectData = projects[pid];
    if (!projectData) continue;

    const payload = JSON.stringify({
      state: {
        activeProjectId: pid,
        projectData,
        // For director-store, also include config
        ...(state.config ? { config: state.config } : {}),
      },
      version,
    });
    if (await writeIfMissing(`_p/${pid}/${storeName}`, payload)) migratedCount++;
  }

  console.log(`[Migration] ${legacyKey}: migrated ${migratedCount} projects to per-project files.`);
}

// ==================== Flat Array Store Migration ====================

interface FlatMigrationConfig {
  arrayKeys: string[];        // e.g., ['mediaFiles', 'folders']
  projectIdField: string;     // e.g., 'projectId'
  sharedFilter: (item: any, arrayKey: string) => boolean;
}

async function migrateFlatStore(
  legacyKey: string,
  storeName: string,
  projectIds: string[],
  config: FlatMigrationConfig,
): Promise<void> {
  const legacy = await readLegacy(legacyKey);
  if (!legacy) return;
  const { state, version } = legacy;

  // Collect shared items
  const sharedState: Record<string, any[]> = {};
  for (const key of config.arrayKeys) {
    const arr = state[key] ?? [];
    sharedState[key] = arr.filter((item: any) => config.sharedFilter(item, key));
  }

  // Write shared file
  const sharedKey = `_shared/${storeName}`;
  await writeIfMissing(sharedKey, JSON.stringify({ state: sharedState, version }));

  // Group by projectId and write per-project files
  let migratedCount = 0;
  for (const pid of projectIds) {
    const projectState: Record<string, any[]> = {};
    let hasData = false;

    for (const key of config.arrayKeys) {
      const arr = state[key] ?? [];
      const projectItems = arr.filter((item: any) => {
        // For folders, system folders go to shared (already handled above)
        if (key === 'folders' && item.isSystem) return false;
        return item[config.projectIdField] === pid;
      });
      projectState[key] = projectItems;
      if (projectItems.length > 0) hasData = true;
    }

    if (hasData) {
      const projectKey = `_p/${pid}/${storeName}`;
      if (await writeIfMissing(projectKey, JSON.stringify({ state: projectState, version }))) migratedCount++;
    }
  }

  console.log(`[Migration] ${legacyKey}: migrated ${migratedCount} project files + 1 shared file.`);
}

// ==================== Timeline Store Migration ====================

async function migrateTimelineStore(activeProjectId: string): Promise<void> {
  const legacy = await readLegacy('moyin-timeline-store');
  if (!legacy) return;
  const { raw, state } = legacy;

  // Timeline has no projectId - assign entire state to active project
  if (state.clips && state.clips.length > 0 && await writeIfMissing(`_p/${activeProjectId}/timeline`, raw)) {
    console.log(`[Migration] Timeline: migrated ${state.clips.length} clips to project ${activeProjectId.substring(0, 8)}`);
  }
}

// ==================== Data Recovery ====================

/**
 * Recover per-project data that was overwritten by the switchProject() bug.
 * 
 * Bug: switchProject() called setActiveProjectId() BEFORE rehydrate(), which triggered
 * persist writes that overwrote per-project files with empty/default data.
 * 
 * Recovery: if the per-project file is missing or still holds only default values,
 * and the legacy monolithic file has content, restore it from there.
 * 
 * This runs on every startup (fast: only reads and compares when needed).
 */
export async function recoverFromLegacy(): Promise<void> {
  if (!window.fileStorage) return;

  // Only run if migration has already happened
  try {
    const flagExists = await window.fileStorage.exists(MIGRATION_FLAG_KEY);
    if (!flagExists) return; // Migration hasn't run yet, nothing to recover
  } catch {
    return;
  }

  console.log('[Recovery] Checking for data that needs recovery from legacy files...');

  try {
    // Recover Record-based stores
    const isDeleted = await findDeletedProjects();
    await recoverRecordStore('moyin-script-store', 'script', isScriptDataRich, defaultScriptData(), isDeleted);
    await recoverRecordStore('moyin-director-store', 'director', isDirectorDataRich, defaultDirectorData(), isDeleted);

    console.log('[Recovery] Recovery check complete.');
  } catch (error) {
    console.error('[Recovery] Recovery failed:', error);
  }
}

/**
 * 判断旧文件里的项目是否已被用户删除：项目列表里没有它，磁盘上也没有它的目录
 * （迁移时给每个项目都建过目录）。恢复它会重新生成目录，下次启动又出现在列表里。
 * 项目列表读不出来时无法判断，一律当作没有删除。
 */
async function findDeletedProjects(): Promise<(projectId: string) => boolean> {
  try {
    const parsed = JSON.parse(await window.fileStorage!.getItem('moyin-project-store') ?? '');
    const listed = new Set((parsed.state ?? parsed).projects.map((p: { id: string }) => p.id));
    const onDisk = new Set(await window.fileStorage!.listDirs('_p'));
    return (projectId) => !listed.has(projectId) && !onDisk.has(projectId);
  } catch {
    return () => false;
  }
}

/** Check if script project data has meaningful content */
function isScriptDataRich(data: any): boolean {
  if (!data) return false;
  if (data.rawScript && data.rawScript.length > 10) return true;
  if (data.shots && data.shots.length > 0) return true;
  if (data.scriptData && data.scriptData.episodes && data.scriptData.episodes.length > 0) return true;
  if (data.episodeRawScripts && data.episodeRawScripts.length > 0) return true;
  return false;
}

/** Check if director project data has meaningful content */
function isDirectorDataRich(data: any): boolean {
  if (!data) return false;
  if (data.splitScenes && data.splitScenes.length > 0) return true;
  if (data.screenplay) return true;
  if (data.storyboardImage) return true;
  return false;
}

/** 空值，或只含空值的对象 */
const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || value === '' ||
  (Array.isArray(value) ? value.length === 0 : isObject(value) && Object.values(value).every(isBlank));

/**
 * 项目文件是否从没写过内容（只有默认值）。用户只要改过任何一项就不算，不能用旧数据替换。
 * 读取失败时抛错；内容损坏也不算，留给用户处理。
 */
async function isUntouched(projectKey: string, defaults: object): Promise<boolean> {
  const raw = await window.fileStorage!.getItem(projectKey);
  if (raw === null) {
    if (await window.fileStorage!.exists(projectKey)) throw new Error(`文件读取失败：${projectKey}`);
    return true;
  }
  try {
    const parsed = JSON.parse(raw);
    const state = parsed.state ?? parsed;
    // 旧缺陷也可能只写下项目 ID，没有内容
    if (!state.projectData) return Object.keys(state).every((key) => key === 'activeProjectId' || key === 'config' || isBlank(state[key]));
    const known = new Map(Object.entries(defaults));
    return Object.entries(state.projectData).every(([key, value]) =>
      key === 'updatedAt' || isBlank(value) || JSON.stringify(value) === JSON.stringify(known.get(key)));
  } catch {
    return false;
  }
}

/**
 * Restore projects from the legacy monolithic store when their per-project file
 * is missing or was never filled in.
 */
async function recoverRecordStore(
  legacyKey: string,
  storeName: string,
  isRich: (data: any) => boolean,
  defaults: object,
  isDeleted: (projectId: string) => boolean,
): Promise<void> {
  // Read legacy monolithic file directly from file system (bypass indexed-db-storage adapter)
  const legacyRaw = await window.fileStorage!.getItem(legacyKey);
  if (!legacyRaw) return;

  try {
    const parsed = JSON.parse(legacyRaw);
    const state = parsed.state ?? parsed;
    const projects = state.projects;

    if (!projects || typeof projects !== 'object') return;

    let recoveredCount = 0;

    for (const pid of Object.keys(projects)) {
      const legacyData = projects[pid];
      if (!legacyData || !isRich(legacyData) || isDeleted(pid)) continue;

      const projectKey = `_p/${pid}/${storeName}`;
      let untouched = false;
      try {
        untouched = await isUntouched(projectKey, defaults);
      } catch (error) {
        console.warn(`[Recovery] Skipping ${projectKey}:`, error);
      }

      if (untouched) {
        const payload = JSON.stringify({
          state: {
            activeProjectId: pid,
            projectData: legacyData,
            ...(state.config ? { config: state.config } : {}),
          },
          version: parsed.version ?? 0,
        });

        await fileStorage.setItem(projectKey, payload);
        recoveredCount++;
        console.log(`[Recovery] Restored ${storeName} for project ${pid.substring(0, 8)} from legacy data`);
      }
    }

    if (recoveredCount > 0) {
      console.log(`[Recovery] ${legacyKey}: recovered ${recoveredCount} projects`);
    }
  } catch (error) {
    console.error(`[Recovery] Failed to recover ${legacyKey}:`, error);
  }
}

// ==================== Helpers ====================

async function writeMigrationFlag(): Promise<void> {
  const flag = JSON.stringify({
    migratedAt: new Date().toISOString(),
    version: 1,
  });
  await fileStorage.setItem(MIGRATION_FLAG_KEY, flag);
  console.log('[Migration] Migration flag written.');
}
