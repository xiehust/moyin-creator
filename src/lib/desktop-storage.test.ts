// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/** 桌面版读写的对照测试：Web 版的改动不应影响桌面版的文件内容和写入路径。 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const P1 = 'project-1';
const P2 = 'project-2';
const P3 = 'project-3';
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

/** 启动应用；再次调用相当于重启，内存状态全部重来。 */
async function startApp() {
  cleanup();
  vi.resetModules();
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
    settings: useAppSettingsStore,
    characters: useCharacterLibraryStore,
    scenes: useSceneStore,
    media: useMediaStore,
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
    /** 在项目卡片菜单里点“复制项目”，返回副本的 id。 */
    duplicate: async (name: string) => {
      const { Dashboard } = await import('@/components/Dashboard');
      render(createElement(Dashboard));
      const card = screen.getByText(name).closest('.group')!;
      fireEvent.keyDown(card.querySelector('button')!, { key: 'Enter' });
      fireEvent.click(await screen.findByRole('menuitem', { name: '复制项目' }));
      const copy = () => useProjectStore.getState().projects.find((p) => p.name === `${name} (副本)`);
      await waitFor(() => expect(copy()).toBeDefined(), { timeout: 5000 });
      cleanup();
      return copy()!.id;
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
    listKeys: async (prefix: string) => (fs.existsSync(path.join(dataDir, prefix))
      ? fs.readdirSync(path.join(dataDir, prefix)).map((file) => `${prefix}/${file.replace('.json', '')}`) : []),
    listDirs: async () => (fs.existsSync(path.join(dataDir, '_p'))
      ? fs.readdirSync(path.join(dataDir, '_p'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []),
    removeDir: async (prefix: string) => { fs.rmSync(path.join(dataDir, prefix), { recursive: true, force: true }); return true; },
  };
  put('moyin-project-store', {
    projects: [P1, P2].map((id) => ({ id, name: id, createdAt: 1, updatedAt: 1 })), activeProjectId: P1,
  });
});

afterEach(async () => {
  await settle();
  cleanup();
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
        "_p/project-2/characters",
        "_p/project-2/director",
        "_p/project-2/sclass",
        "_p/project-2/script",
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

const LISTS = { characters: 'characters', scenes: 'scenes', media: 'mediaFiles' } as const;
type Item = { id: string; name: string; projectId?: string };
const itemsOf = (key: string): Item[] => {
  const store = key.split('/').pop() as keyof typeof LISTS;
  return get(key)?.[LISTS[store]] ?? [];
};
const namesOf = (key: string) => itemsOf(key).map((item) => item.name);
const SPLIT = Object.keys(LISTS) as (keyof typeof LISTS)[];
const snapshot = (dir: string) => Object.fromEntries(SPLIT.map((store) => [store, read(`${dir}/${store}`)]));

function putItems(dir: string, prefix: string, extra: Partial<Item>) {
  const item = (kind: string) => ({ id: `${kind}-${prefix}`, name: `${kind} ${prefix}`, ...extra });
  put(`${dir}/characters`, { folders: [], characters: [{ ...item('c'), views: [], variations: [] }], currentFolderId: null });
  put(`${dir}/scenes`, { scenes: [item('s')], folders: [] });
  put(`${dir}/media`, { mediaFiles: [{ ...item('m'), type: 'image' }], folders: [] });
}

function putProjects(ids: string[], activeProjectId = ids[0]) {
  put('moyin-project-store', { projects: ids.map((id, i) => ({ id, name: id, createdAt: 9 - i, updatedAt: 9 - i })), activeProjectId });
}

type App = Awaited<ReturnType<typeof startApp>>;
/** 把当前能看到的、属于 prefix 的角色、场景、素材各改一个名字。 */
async function renameAll(app: App, prefix: string, to: string, owner = prefix) {
  const find = (items: { id: string; name: string; projectId?: string }[], kind: string) => {
    const named = items.filter((i) => i.name === `${kind} ${prefix}`);
    return (named.find((i) => i.projectId === owner) ?? named[0]).id;
  };
  app.characters.getState().updateCharacter(find(app.characters.getState().characters, 'c'), { name: to });
  app.scenes.getState().updateScene(find(app.scenes.getState().scenes, 's'), { name: to });
  app.media.getState().renameMediaFile(find(app.media.getState().mediaFiles, 'm'), to);
  await settle();
}

describe.each([['开启', true], ['关闭', false]])('项目之间的数据互不影响（跨项目共享%s）', (_label, share) => {
  beforeEach(() => {
    put('moyin-app-settings', { resourceSharing: { shareCharacters: share, shareScenes: share, shareMedia: share } });
    putProjects([P1, P2]);
    for (const pid of [P1, P2]) {
      seedProject(pid);
      putItems(`_p/${pid}`, pid, { projectId: pid });
    }
    putItems('_shared', 'shared', {});
  });

  it('复制项目后编辑副本，原项目和副本都完整', async () => {
    put(`_p/${P1}/director`, {
      activeProjectId: P1,
      projectData: { storyboardImage: null, trailerScenes: [], splitScenes: [{ id: 1, characterIds: [`c-${P1}`], sceneLibraryId: `s-${P1}` }] },
    });
    let app = await startApp();
    const copy = await app.duplicate(P1);
    const original = snapshot(`_p/${P1}`);
    await app.open(copy);
    await renameAll(app, P1, '副本改过', copy);
    await app.addItems(copy);

    expect(snapshot(`_p/${P1}`)).toEqual(original);
    expect(namesOf(`_p/${copy}/characters`)).toEqual(['副本改过', 'new']);
    expect(namesOf(`_p/${copy}/scenes`)).toEqual(['副本改过', 'new']);
    expect(namesOf(`_p/${copy}/media`)).toEqual(['副本改过', 'new']);
    // 分镜引用的是副本自己的角色和场景
    const [shot] = get(`_p/${copy}/director`).projectData.splitScenes;
    expect(shot.characterIds).toEqual([itemsOf(`_p/${copy}/characters`)[0].id]);
    expect(shot.sceneLibraryId).toBe(itemsOf(`_p/${copy}/scenes`)[0].id);

    // 重启后改原项目，副本不变
    app = await startApp();
    await app.open(P1);
    const copied = snapshot(`_p/${copy}`);
    await renameAll(app, P1, '原项目改过');
    expect(namesOf(`_p/${P1}/characters`)).toEqual(['原项目改过']);
    expect(snapshot(`_p/${copy}`)).toEqual(copied);
  });

  describe('旧版复制出来的项目（归属和 id 都与原项目相同）', () => {
    beforeEach(() => {
      putProjects([P2, P1, P3], P1);
      putItems(`_p/${P2}`, P1, { projectId: P1 });
      putItems(`_p/${P3}`, P3, { projectId: P3 });
    });

    it('只打开不改写任何一方的文件', async () => {
      const app = await startApp();
      const before = [P1, P2, P3].map((pid) => snapshot(`_p/${pid}`));
      for (const pid of [P2, P1, P3]) await app.open(pid);
      expect([P1, P2, P3].map((pid) => snapshot(`_p/${pid}`))).toEqual(before);
    });

    it('编辑、新增、删除旧副本的内容，不影响原项目', async () => {
      const app = await startApp();
      const original = snapshot(`_p/${P1}`);
      await app.open(P2);
      await renameAll(app, P1, '副本改过');
      await app.addItems(P2);
      expect(snapshot(`_p/${P1}`)).toEqual(original);
      for (const store of SPLIT) expect(namesOf(`_p/${P2}/${store}`)).toEqual(['副本改过', 'new']);

      app.characters.getState().deleteCharacter(`c-${P1}`);
      app.scenes.getState().deleteScene(`s-${P1}`);
      await app.media.getState().removeMediaFile(P2, `m-${P1}`);
      await settle();
      expect(snapshot(`_p/${P1}`)).toEqual(original);
      for (const store of SPLIT) expect(namesOf(`_p/${P2}/${store}`)).toEqual(['new']);
    });

    it('旧版已把两份同 id 的内容混进原项目时，两份都保留', async () => {
      const entry = (name: string, notes: string) => ({ id: 'dup', name, notes, projectId: P1, views: [], variations: [] });
      put(`_p/${P1}/characters`, {
        folders: [], currentFolderId: null,
        characters: [entry('原来的', '原备注'), { ...entry('其他', ''), id: 'other' }, entry('混进来的', '副本备注')],
      });
      const app = await startApp();
      app.characters.getState().updateCharacter('other', { name: '其他改过' });
      await settle();
      expect(namesOf(`_p/${P1}/characters`)).toEqual(['原来的', '其他改过', '混进来的']);
      app.characters.getState().updateCharacter('dup', { gender: '女' });
      await settle();
      expect(get(`_p/${P1}/characters`).characters.filter((c: Item) => c.id === 'dup').map((c: { notes: string }) => c.notes))
        .toEqual(['原备注', '副本备注']);
    });

    it('编辑原项目，不影响旧副本', async () => {
      const app = await startApp();
      const copied = snapshot(`_p/${P2}`);
      await app.open(P1);
      await renameAll(app, P1, '原项目改过');
      expect(snapshot(`_p/${P2}`)).toEqual(copied);
      for (const store of SPLIT) expect(namesOf(`_p/${P1}/${store}`)).toEqual(['原项目改过']);
    });

    it.skipIf(!share)('在第三个项目里编辑原项目的内容，不影响旧副本', async () => {
      const app = await startApp();
      const copied = snapshot(`_p/${P2}`);
      await app.open(P3);
      await renameAll(app, P1, '原项目改过');
      expect(snapshot(`_p/${P2}`)).toEqual(copied);
      for (const store of SPLIT) expect(namesOf(`_p/${P1}/${store}`)).toEqual(['原项目改过']);
    });
  });

  it.each(SPLIT)('保存后共享库还在：%s', async (store) => {
    const app = await startApp();
    await app.open(P2);
    await renameAll(app, P2, '改过');
    expect(namesOf(`_p/${P2}/${store}`)).toEqual(['改过']);
    expect(namesOf(`_shared/${store}`)).toEqual([`${store[0]} shared`]);
  });

  it('当前项目还没有自己的文件时，新增内容不影响共享库和其他项目', async () => {
    putProjects([P3, P1, P2]);
    // 迁移前的整份旧文件，内容早已过时
    put('moyin-character-library', { folders: [], characters: [{ id: `c-${P1}`, name: '过时', projectId: P1, views: [], variations: [] }], currentFolderId: null });
    const before = [`_p/${P1}`, `_p/${P2}`].map(snapshot);
    const app = await startApp();
    await app.addItems(P3);
    for (const store of SPLIT) {
      expect(namesOf(`_p/${P3}/${store}`)).toEqual(['new']);
      expect(namesOf(`_shared/${store}`)).toEqual([`${store[0]} shared`]);
    }
    expect([`_p/${P1}`, `_p/${P2}`].map(snapshot)).toEqual(before);
  });

  it('删除其他项目后继续编辑，不重新生成它的目录，重启后也不会恢复', async () => {
    let app = await startApp();
    app.projects.getState().deleteProject(P2);
    await settle();
    await renameAll(app, P1, '改过');
    // 共享开启时，已删项目的内容在重新读取前还显示在列表里
    if (app.characters.getState().getCharacterById(`c-${P2}`)) await renameAll(app, P2, '已删项目的内容');
    expect(namesOf(`_p/${P1}/characters`)).toEqual(['改过']);
    const directoryExists = fs.existsSync(path.join(dataDir, '_p', P2));

    app = await startApp();
    expect({ directoryExists, projects: app.projects.getState().projects.map((p) => p.name) })
      .toEqual({ directoryExists: false, projects: [P1] });
  });

  it('从旧版升级后删除的项目，不会被迁移前的旧文件带回来', async () => {
    const boot = async () => { // 与 App.tsx 的启动顺序相同
      const app = await startApp();
      const { migrateToProjectStorage, recoverFromLegacy } = await import('@/lib/storage-migration');
      await migrateToProjectStorage();
      await recoverFromLegacy();
      await settle();
      return app;
    };
    const legacy = { rawScript: '迁移前的旧剧本，超过十个字' };
    write('_p/_migrated', '{}');
    put('moyin-script-store', { activeProjectId: P1, projects: { [P1]: legacy, [P2]: legacy, [P3]: legacy } });
    putProjects([P1, P2, P3]);
    put(`_p/${P3}/script`, { activeProjectId: P3, projectData: { rawScript: '' } });

    let app = await boot();
    app.projects.getState().deleteProject(P2);
    await settle();
    await boot();
    app = await boot();
    expect(app.projects.getState().projects.map((p) => p.name)).toEqual([P1, P3]);
    // 列表里的项目仍能从旧文件恢复
    expect(onDisk(P3).script).toBe(legacy.rawScript);
  });

  it('磁盘上有、列表里没有的项目仍会找回，并能正常打开', async () => {
    putProjects([P1]);
    const app = await startApp();
    expect(app.projects.getState().projects.map((p) => p.id)).toEqual([P1, P2]);
    await app.open(P2);
    await renameAll(app, P2, '改过');
    expect(onDisk(P2).script).toBe(`剧本 ${P2}`);
    for (const store of SPLIT) expect(namesOf(`_p/${P2}/${store}`)).toEqual(['改过']);
  });

  it('其他项目的文件损坏时，当前项目照常使用，损坏的文件保持原样', async () => {
    for (const store of SPLIT) write(`_p/${P2}/${store}`, '{"state":{"cha');
    const app = await startApp();
    await app.open(P1);
    await renameAll(app, P1, '改过');
    expect(app.loadFailures()).toEqual([]);
    for (const store of SPLIT) {
      expect(namesOf(`_p/${P1}/${store}`)).toEqual(['改过']);
      expect(read(`_p/${P2}/${store}`)).toBe('{"state":{"cha');
    }
  });
});

it('关闭再开启跨项目共享，内容不丢', async () => {
  putProjects([P1, P2]);
  for (const pid of [P1, P2]) putItems(`_p/${pid}`, pid, { projectId: pid });
  putItems('_shared', 'shared', {});
  let app = await startApp();
  const toggle = async (share: boolean) => { // 与设置面板的开关相同
    app.settings.getState().setResourceSharing({ shareCharacters: share, shareScenes: share, shareMedia: share });
    for (const store of [app.characters, app.scenes, app.media]) {
      if (!share) store.getState().assignProjectToUnscoped(P1);
      await store.persist.rehydrate();
    }
    await settle();
  };
  await toggle(false);
  for (const store of SPLIT) expect(namesOf(`_p/${P1}/${store}`).sort()).toEqual([`${store[0]} ${P1}`, `${store[0]} shared`]);
  app = await startApp();
  await toggle(true);
  await renameAll(app, 'shared', '改过');
  for (const store of SPLIT) expect(namesOf(`_p/${P1}/${store}`).sort()).toEqual([`${store[0]} ${P1}`, '改过']);
  for (const store of SPLIT) expect(namesOf(`_p/${P2}/${store}`)).toEqual([`${store[0]} ${P2}`]);
});
