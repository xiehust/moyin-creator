// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/** 桌面版读写的对照测试：Web 版的改动不应影响桌面版的文件内容和写入路径。 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const P1 = 'project-1';
const P2 = 'project-2';
const files = new Map<string, string>();
const written = new Set<string>();

const put = (key: string, state: unknown) => files.set(key, JSON.stringify({ state, version: 0 }));
const get = (key: string) => JSON.parse(files.get(key) ?? 'null')?.state;
const settle = () => new Promise((r) => setTimeout(r, 150));

beforeEach(() => {
  files.clear();
  written.clear();
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('fetch', () => { throw new Error('桌面版不应请求 server'); });
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  (window as unknown as { fileStorage: unknown }).fileStorage = {
    getItem: async (key: string) => files.get(key) ?? null,
    setItem: async (key: string, value: string) => { files.set(key, value); written.add(key); return true; },
    removeItem: async (key: string) => files.delete(key),
    exists: async (key: string) => files.has(key),
    listKeys: async () => [],
    listDirs: async () => [P1, P2],
    removeDir: async () => true,
  };
  put('moyin-project-store', {
    projects: [P1, P2].map((id) => ({ id, name: id, createdAt: 1, updatedAt: 1 })), activeProjectId: P1,
  });
  for (const pid of [P1, P2]) {
    put(`_p/${pid}/script`, { activeProjectId: pid, projectData: { rawScript: `剧本 ${pid}` } });
    put(`_p/${pid}/characters`, {
      folders: [], characters: [{ id: `c-${pid}`, name: 'x', projectId: pid, views: [], variations: [] }], currentFolderId: null,
    });
  }
});

afterEach(() => {
  Reflect.deleteProperty(window, 'fileStorage');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('桌面版存储', () => {
  it('打开已有数据、切换项目、修改并保存', async () => {
    const { useProjectStore } = await import('@/stores/project-store');
    const { useScriptStore } = await import('@/stores/script-store');
    const { useCharacterLibraryStore } = await import('@/stores/character-library-store');
    const { switchProject } = await import('@/lib/project-switcher');
    await settle();

    await switchProject(P2);
    expect(useScriptStore.getState().projects[P2].rawScript).toBe(`剧本 ${P2}`);
    expect(useCharacterLibraryStore.getState().characters).toHaveLength(2);

    useScriptStore.getState().setRawScript(P2, '新剧本');
    useCharacterLibraryStore.getState().updateCharacter(`c-${P2}`, { name: '改过' });
    const created = useProjectStore.getState().createProject('新项目');
    await switchProject(created.id);
    await settle();

    expect(get(`_p/${P2}/script`).projectData.rawScript).toBe('新剧本');
    expect(get(`_p/${P1}/script`).projectData.rawScript).toBe(`剧本 ${P1}`);
    expect(get(`_p/${P2}/characters`).characters[0].name).toBe('改过');
    expect(get('moyin-project-store').projects.map((p: { name: string }) => p.name)).toEqual(['新项目', P1, P2]);
    expect(get('moyin-project-store').activeProjectId).toBe(created.id);
    expect(get(`_p/${created.id}/script`).activeProjectId).toBe(created.id);
    expect([...written].map((key) => key.replace(created.id, 'NEW')).sort()).toMatchInlineSnapshot(`
      [
        "_p/NEW/director",
        "_p/NEW/sclass",
        "_p/NEW/script",
        "_p/project-1/characters",
        "_p/project-1/media",
        "_p/project-2/characters",
        "_p/project-2/director",
        "_p/project-2/sclass",
        "_p/project-2/script",
        "_shared/characters",
        "_shared/media",
        "moyin-project-store",
      ]
    `);
  });
});
