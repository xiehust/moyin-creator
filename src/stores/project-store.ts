// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { isProjectList, projectListStorage } from "@/lib/indexed-db-storage";
import { generateUUID } from "@/lib/utils";

export const DEFAULT_FPS = 30;

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

interface ProjectStore {
  projects: Project[];
  activeProjectId: string | null;
  activeProject: Project | null;
  createProject: (name?: string) => Project;
  renameProject: (id: string, name: string) => void;
  deleteProject: (id: string) => void;
  setActiveProject: (id: string | null) => void;
  ensureDefaultProject: () => void;
}

// Default project for desktop app
const DEFAULT_PROJECT: Project = {
  id: "default-project",
  name: "魔因漫创项目",
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

export const useProjectStore = create<ProjectStore>()(
  persist(
    (set, get) => ({
      projects: [DEFAULT_PROJECT],
      activeProjectId: DEFAULT_PROJECT.id,
      activeProject: DEFAULT_PROJECT,

      ensureDefaultProject: () => {
        const { projects, activeProjectId } = get();
        if (projects.length === 0) {
          set({
            projects: [DEFAULT_PROJECT],
            activeProjectId: DEFAULT_PROJECT.id,
            activeProject: DEFAULT_PROJECT,
          });
          return;
        }
        if (!activeProjectId) {
          set({
            activeProjectId: projects[0].id,
            activeProject: projects[0],
          });
        }
      },

      createProject: (name) => {
        const newProject: Project = {
          id: generateUUID(),
          name: name?.trim() || `新项目 ${new Date().toLocaleDateString('zh-CN')}`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        set((state) => ({
          projects: [newProject, ...state.projects],
          // 不在这里设置 activeProjectId —— 由 switchProject() 统一处理
          // 避免 switchProject 因 ID 已相同而跳过 rehydration
        }));
        return newProject;
      },

      renameProject: (id, name) => {
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === id ? { ...p, name, updatedAt: Date.now() } : p
          ),
          activeProject:
            state.activeProject?.id === id
              ? { ...state.activeProject, name, updatedAt: Date.now() }
              : state.activeProject,
        }));
      },

      deleteProject: (id) => {
        set((state) => {
          const remaining = state.projects.filter((p) => p.id !== id);
          const nextActive =
            state.activeProjectId === id ? remaining[0] || null : state.activeProject;
          return {
            projects: remaining,
            activeProjectId: nextActive?.id || null,
            activeProject: nextActive,
          };
        });
        // Clean up per-project storage directory
        if (window.fileStorage?.removeDir) {
          window.fileStorage.removeDir(`_p/${id}`).catch((err: any) =>
            console.warn(`[ProjectStore] Failed to remove project dir _p/${id}:`, err)
          );
        }
      },

      setActiveProject: (id) => {
        set((state) => {
          const project = state.projects.find((p) => p.id === id) || null;
          return {
            activeProjectId: project?.id || null,
            activeProject: project,
          };
        });
      },
    }),
    {
      name: "moyin-project-store",
      storage: createJSONStorage(() => projectListStorage),
      partialize: (state) => ({
        projects: state.projects,
        activeProjectId: state.activeProjectId,
      }),
      migrate: (persisted: any) => {
        if (persisted?.projects && persisted.projects.length > 0) {
          return persisted;
        }
        return {
          projects: [DEFAULT_PROJECT],
          activeProjectId: DEFAULT_PROJECT.id,
        };
      },
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const project =
          state.projects.find((p) => p.id === state.activeProjectId) ||
          state.projects[0] ||
          null;
        state.activeProjectId = project?.id || null;
        state.activeProject = project;

        // 异步扫描磁盘上 _p/ 目录，将遗漏的项目恢复到列表中
        // 解决路径切换/导入/迁移后项目列表为空的问题
        discoverProjectsFromDisk().catch((err) =>
          console.warn('[ProjectStore] Disk discovery failed:', err)
        );
      },
    }
  )
);

/** 等项目列表读取成功。读取失败时一直等待，直到重试成功。 */
export async function whenProjectsLoaded(): Promise<void> {
  if (useProjectStore.persist.hasHydrated()) return;
  await new Promise<void>((resolve) => {
    const unsub = useProjectStore.persist.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });
}

/**
 * 扫描磁盘上 _p/ 目录下的实际项目文件夹，
 * 将未在 projects 列表中注册的项目自动恢复。
 * 
 * 解决以下场景：
 * - 更改存储路径并迁移数据后，前端 store 未 reload，或 moyin-project-store.json
 *   中的 projects 列表不完整（旧版本、手动复制等）
 * - 导入数据后 moyin-project-store.json 缺失或不含新项目
 * - 换电脑后指向旧数据目录，projects 列表为空
 */
async function discoverProjectsFromDisk(): Promise<void> {
  if (!window.fileStorage?.listDirs) return;

  try {
    // 列出 _p/ 下所有子目录名（每个子目录名就是一个 projectId）
    const diskProjectIds = await window.fileStorage.listDirs('_p');
    const listed = useProjectStore.getState().projects;
    const recovered = await describeProjects(withoutListed(diskProjectIds, listed));
    if (recovered.length === 0) return;

    useProjectStore.setState((state) => ({
      projects: [...state.projects, ...recovered],
    }));
    console.log(
      `[ProjectStore] Recovered ${recovered.length} projects from disk:`,
      recovered.map((p) => `${p.id.substring(0, 8)}:${p.name}`)
    );
  } catch (err) {
    console.error('[ProjectStore] discoverProjectsFromDisk error:', err);
  }
}

const withoutListed = (ids: string[], listed: Project[]): string[] => {
  const known = new Set(listed.map((p) => p.id));
  return [...new Set(ids)].filter((id) => !known.has(id));
};

/** 为不在列表里的项目生成列表条目，尽量从数据里找出名称。 */
async function describeProjects(missingIds: string[]): Promise<Project[]> {
  if (!window.fileStorage) return [];

  // 尝试从每个遗漏项目的 director / script store 文件中提取项目名
  const recoveredProjects: Project[] = [];
  for (const pid of missingIds) {
    let name = `恢复的项目 (${pid.substring(0, 8)})`;
    const createdAt = Date.now();

    // 尝试从 script store 获取名称
    try {
      const scriptRaw = await window.fileStorage.getItem(`_p/${pid}/script-store`);
      if (scriptRaw) {
        const parsed = JSON.parse(scriptRaw);
        const state = parsed?.state ?? parsed;
        // script-store 的 projects 字段中可能有项目信息
        if (state?.projects?.[pid]?.title) {
          name = state.projects[pid].title;
        }
      }
    } catch { /* ignore */ }

    // 尝试从 director store 获取创建时间等信息
    try {
      const directorRaw = await window.fileStorage.getItem(`_p/${pid}/director-store`);
      if (directorRaw) {
        const parsed = JSON.parse(directorRaw);
        const state = parsed?.state ?? parsed;
        if (state?.projects?.[pid]?.screenplay) {
          // 有剧本内容，说明确实是有效项目
          const screenplay = state.projects[pid].screenplay;
          if (!name.includes('恢复的项目')) {
            // 已经有名称了，不覆盖
          } else if (screenplay) {
            // 用剧本前几个字做临时名称
            const preview = screenplay.substring(0, 20).replace(/\n/g, ' ').trim();
            if (preview) name = preview + '...';
          }
        }
      }
    } catch { /* ignore */ }

    recoveredProjects.push({
      id: pid,
      name,
      createdAt,
      updatedAt: Date.now(),
    });
  }
  return recoveredProjects;
}

const LIST_KEY = 'moyin-project-store';

/** 迁移前的旧文件里出现过的项目 ID。迁移完成后旧文件已过时，还可能包含已删除的项目，不再使用。 */
async function listUnmigratedProjectIds(): Promise<string[]> {
  const files = window.fileStorage!;
  if (await files.exists('_p/_migrated')) return [];
  const ids: string[] = [];
  for (const key of ['moyin-script-store', 'moyin-director-store', 'moyin-character-library', 'moyin-scene-store', 'moyin-media-store']) {
    try {
      const parsed = JSON.parse(await files.getItem(key) ?? '{}');
      const state = parsed.state ?? parsed;
      ids.push(...Object.keys(state.projects ?? {}));
      for (const item of Object.values(state).filter(Array.isArray).flat()) {
        if (typeof item?.projectId === 'string') ids.push(item.projectId);
      }
    } catch { /* 旧文件损坏，从其他文件里找 */ }
  }
  return ids;
}

/** 从损坏的列表文件里找出还完整的条目，保留原来的名称。 */
function salvageProjects(raw: string): Project[] {
  const entries = raw.match(/\{"id":"[^"]+","name":"(?:[^"\\]|\\.)*","createdAt":\d+,"updatedAt":\d+\}/g) ?? [];
  return entries.flatMap((text) => {
    try { return [JSON.parse(text) as Project]; } catch { return []; }
  });
}

/**
 * 桌面版：项目列表文件损坏、重试无效时的出路，由用户确认后执行。
 * 先把损坏的文件原样另存，再根据文件里还能认出的条目和磁盘上的项目重建列表。
 * 返回另存的文件名；文件已恢复正常、不需要重建时返回 null。任何一步失败都会抛错。
 */
export async function rebuildProjectList(): Promise<string | null> {
  const files = window.fileStorage!;
  const raw = await files.getItem(LIST_KEY);
  if (raw !== null && isProjectList(raw)) {
    await useProjectStore.persist.rehydrate();
    return null;
  }

  const salvaged = salvageProjects(raw ?? '');
  const ids = [...await files.listDirs('_p'), ...await listUnmigratedProjectIds()];
  const projects = [...salvaged, ...await describeProjects(withoutListed(ids, salvaged))];

  const backup = await files.backup(LIST_KEY);
  if (!backup) throw new Error('无法另存损坏的文件，没有做任何改动');
  const state = { projects, activeProjectId: projects[0]?.id ?? null };
  if (!await files.setItem(LIST_KEY, JSON.stringify({ state, version: 0 }))) {
    throw new Error(`无法写入新的项目列表。损坏的文件已另存为 ${backup}`);
  }
  await useProjectStore.persist.rehydrate();
  return backup;
}
