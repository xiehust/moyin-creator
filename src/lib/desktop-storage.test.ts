// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/** 桌面版读写的对照测试：Web 版的改动不应影响桌面版的文件内容和写入路径。 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const P1 = 'project-1';
const P2 = 'project-2';
let dataDir: string;
const written = new Set<string>();
/** 主进程读取这些 key 时出错。 */
const unreadable = new Set<string>();

const fileOf = (key: string) => path.join(dataDir, `${key}.json`);
const write = (key: string, value: string) => {
  fs.mkdirSync(path.dirname(fileOf(key)), { recursive: true });
  fs.writeFileSync(fileOf(key), value);
};
const put = (key: string, state: unknown) => write(key, JSON.stringify({ state, version: 0 }));
const read = (key: string) => (fs.existsSync(fileOf(key)) ? fs.readFileSync(fileOf(key), 'utf-8') : null);
const get = (key: string) => JSON.parse(read(key) ?? 'null')?.state;
const settle = () => new Promise((r) => setTimeout(r, 150));

const SCOPED = ['script', 'director', 'sclass', 'timeline', 'characters', 'scenes', 'media'];

/** 每个项目的 7 类数据各放一份可辨认的内容。 */
function seedProject(pid: string) {
  put(`_p/${pid}/script`, { activeProjectId: pid, projectData: { rawScript: `剧本 ${pid}` } });
  put(`_p/${pid}/director`, { activeProjectId: pid, projectData: { storyboardImage: `图 ${pid}`, splitScenes: [], trailerScenes: [] } });
  put(`_p/${pid}/sclass`, { activeProjectId: pid, projectData: { lastGridImageUrl: `图 ${pid}`, shotGroups: [] } });
  put(`_p/${pid}/timeline`, { clips: [{ id: `clip-${pid}`, startTime: 0, duration: 1 }], totalDuration: 1 });
  put(`_p/${pid}/characters`, {
    folders: [], characters: [{ id: `c-${pid}`, name: 'x', projectId: pid, views: [], variations: [] }], currentFolderId: null,
  });
  put(`_p/${pid}/scenes`, { scenes: [{ id: `s-${pid}`, name: 'x', projectId: pid }], folders: [] });
  put(`_p/${pid}/media`, { mediaFiles: [{ id: `m-${pid}`, name: 'x', type: 'image', projectId: pid }], folders: [] });
}

/** 从磁盘读出 seedProject 写入的内容，用来判断是否还在。 */
function onDisk(pid: string) {
  const ids = (items?: { id: string }[]) => (items ?? []).map((item) => item.id);
  return {
    script: get(`_p/${pid}/script`)?.projectData?.rawScript,
    director: get(`_p/${pid}/director`)?.projectData?.storyboardImage,
    sclass: get(`_p/${pid}/sclass`)?.projectData?.lastGridImageUrl,
    timeline: ids(get(`_p/${pid}/timeline`)?.clips),
    characters: ids(get(`_p/${pid}/characters`)?.characters),
    scenes: ids(get(`_p/${pid}/scenes`)?.scenes),
    media: ids(get(`_p/${pid}/media`)?.mediaFiles),
  };
}

const seeded = (pid: string) => ({
  script: `剧本 ${pid}`, director: `图 ${pid}`, sclass: `图 ${pid}`,
  timeline: [`clip-${pid}`], characters: [`c-${pid}`], scenes: [`s-${pid}`], media: [`m-${pid}`],
});

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyin-desktop-'));
  written.clear();
  unreadable.clear();
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('fetch', () => { throw new Error('桌面版不应请求 server'); });
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  // 与 electron/main.ts 的 file-storage-* 行为一致：读取出错时同样返回 null
  (window as unknown as { fileStorage: unknown }).fileStorage = {
    getItem: async (key: string) => (unreadable.has(key) ? null : read(key)),
    setItem: async (key: string, value: string) => { write(key, value); written.add(key); return true; },
    removeItem: async (key: string) => { fs.rmSync(fileOf(key), { force: true }); return true; },
    exists: async (key: string) => fs.existsSync(fileOf(key)),
    listKeys: async () => [],
    listDirs: async () => (fs.existsSync(path.join(dataDir, '_p')) ? fs.readdirSync(path.join(dataDir, '_p')) : []),
    removeDir: async (prefix: string) => { fs.rmSync(path.join(dataDir, prefix), { recursive: true, force: true }); return true; },
  };
  put('moyin-project-store', {
    projects: [P1, P2].map((id) => ({ id, name: id, createdAt: 1, updatedAt: 1 })), activeProjectId: P1,
  });
});

afterEach(async () => {
  await settle();
  Reflect.deleteProperty(window, 'fileStorage');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('桌面版存储', () => {
  beforeEach(() => {
    for (const pid of [P1, P2]) {
      put(`_p/${pid}/script`, { activeProjectId: pid, projectData: { rawScript: `剧本 ${pid}` } });
      put(`_p/${pid}/characters`, {
        folders: [], characters: [{ id: `c-${pid}`, name: 'x', projectId: pid, views: [], variations: [] }], currentFolderId: null,
      });
    }
  });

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

describe.each([['开启', true], ['关闭', false]])('删除项目后打开其他项目（跨项目共享%s）', (_label, share) => {
  beforeEach(() => {
    put('moyin-app-settings', { resourceSharing: { shareCharacters: share, shareScenes: share, shareMedia: share } });
    seedProject(P1);
    seedProject(P2);
  });

  async function startApp() {
    const { useAppSettingsStore } = await import('@/stores/app-settings-store');
    await useAppSettingsStore.persist.rehydrate();
    const { useProjectStore } = await import('@/stores/project-store');
    const { useScriptStore } = await import('@/stores/script-store');
    const { useDirectorStore } = await import('@/stores/director-store');
    const { useSClassStore } = await import('@/stores/sclass-store');
    const { useSimpleTimelineStore } = await import('@/stores/simple-timeline-store');
    const { useCharacterLibraryStore } = await import('@/stores/character-library-store');
    const { useSceneStore } = await import('@/stores/scene-store');
    const { useMediaStore } = await import('@/stores/media-store');
    const { switchProject, retryStorage } = await import('@/lib/project-switcher');
    const { useStorageStatus } = await import('@/lib/storage-status');
    await settle();

    return {
      projects: useProjectStore,
      retryStorage,
      loadFailures: () => Object.keys(useStorageStatus.getState().loadFailures),
      /** 点开项目卡片，再依次打开剧本、导演、S级面板。 */
      open: async (id: string) => {
        await switchProject(id);
        for (const store of [useScriptStore, useDirectorStore, useSClassStore]) {
          store.getState().setActiveProjectId(id);
          store.getState().ensureProject(id);
        }
        await settle();
      },
      /** 在时间线、角色、场景、素材里各新增一条。 */
      addItems: async (projectId: string) => {
        useSimpleTimelineStore.setState((s) => ({ clips: [...s.clips, { ...s.clips[0], id: 'clip-new' }] }));
        useCharacterLibraryStore.setState((s) => ({
          characters: [...s.characters, { id: 'c-new', name: 'new', projectId, views: [], variations: [] } as never],
        }));
        useSceneStore.setState((s) => ({ scenes: [...s.scenes, { id: 's-new', name: 'new', projectId } as never] }));
        useMediaStore.setState((s) => ({ mediaFiles: [...s.mediaFiles, { id: 'm-new', name: 'new', type: 'image', projectId } as never] }));
        await settle();
      },
    };
  }

  const withNewItems = (pid: string) => ({
    ...seeded(pid),
    timeline: [`clip-${pid}`, 'clip-new'],
    characters: [`c-${pid}`, 'c-new'],
    scenes: [`s-${pid}`, 's-new'],
    media: [`m-${pid}`, 'm-new'],
  });

  it('删除当前项目后打开自动选中的项目，原有数据都在', async () => {
    const app = await startApp();
    app.projects.getState().deleteProject(P1);
    expect(app.projects.getState().activeProjectId).toBe(P2);
    await app.open(P2);
    expect(onDisk(P2)).toEqual(seeded(P2));

    await app.addItems(P2);
    expect(onDisk(P2)).toEqual(withNewItems(P2));
  });

  it('删除非当前项目后继续编辑当前项目，原有数据都在', async () => {
    const app = await startApp();
    app.projects.getState().deleteProject(P2);
    expect(app.projects.getState().activeProjectId).toBe(P1);
    await app.open(P1);
    await app.addItems(P1);
    expect(onDisk(P1)).toEqual(withNewItems(P1));
  });

  it('删除最后一个项目后新建项目能正常保存，不把旧数据写进全局旧文件', async () => {
    const app = await startApp();
    app.projects.getState().deleteProject(P2);
    app.projects.getState().deleteProject(P1);
    expect(app.projects.getState().activeProjectId).toBeNull();
    await app.addItems(P1); // 还在后台运行的任务写入
    for (const legacy of ['moyin-timeline-store', 'moyin-character-library', 'moyin-scene-store', 'moyin-media-store']) {
      expect(read(legacy)).toBeNull();
    }

    expect(fs.existsSync(path.join(dataDir, '_p', P1))).toBe(false);

    const created = app.projects.getState().createProject('新项目');
    await app.open(created.id);
    const { useScriptStore } = await import('@/stores/script-store');
    useScriptStore.getState().setRawScript(created.id, '新剧本');
    await settle();
    expect(onDisk(created.id).script).toBe('新剧本');
    expect(get('moyin-project-store').projects.map((p: { name: string }) => p.name)).toEqual(['新项目']);
  });

  it.each([
    ['读取出错', (key: string) => { unreadable.add(key); }],
    ['文件内容损坏', (key: string) => { write(key, (read(key) ?? '').slice(0, -5)); }],
  ])('下一个项目%s时不写入空数据，恢复后重试能读到', async (_reason, breakFile) => {
    const app = await startApp();
    const original = new Map(SCOPED.map((store) => [store, read(`_p/${P2}/${store}`)!]));
    for (const store of SCOPED) breakFile(`_p/${P2}/${store}`);
    const broken = new Map(SCOPED.map((store) => [store, read(`_p/${P2}/${store}`)!]));

    app.projects.getState().deleteProject(P1);
    await app.open(P2);
    await app.addItems(P2);
    for (const store of SCOPED) expect([store, read(`_p/${P2}/${store}`)]).toEqual([store, broken.get(store)]);
    expect(app.loadFailures()).toHaveLength(SCOPED.length);

    unreadable.clear();
    for (const [store, value] of original) write(`_p/${P2}/${store}`, value);
    await app.retryStorage();
    await app.open(P2);
    await app.addItems(P2);
    expect(app.loadFailures()).toEqual([]);
    expect(onDisk(P2)).toEqual(withNewItems(P2));
  });

  // 关闭共享时不读取共享数据
  it.skipIf(!share).each([
    ['读取出错', () => { unreadable.add('_shared/characters'); }],
    ['内容损坏', () => { write('_shared/characters', '{"state":{"characters":[{"id":"c-sha'); }],
  ])('共享数据%s时不覆盖它', async (_reason, breakFile) => {
    const shared = JSON.stringify({ state: { folders: [], characters: [{ id: 'c-shared', name: 'x', views: [] }], currentFolderId: null }, version: 0 });
    write('_shared/characters', shared);
    const app = await startApp();
    breakFile();
    const broken = read('_shared/characters');
    app.projects.getState().deleteProject(P1);
    await app.open(P2);
    await app.addItems(P2);
    expect(read('_shared/characters')).toBe(broken);
  });
});
