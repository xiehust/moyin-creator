// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/** 桌面版从旧版（所有项目存在一个文件里）升级，以及项目列表文件损坏时的测试，断言磁盘内容。 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const P1 = 'aaaa-project-1';
const P2 = 'bbbb-project-2';
const LIST = 'moyin-project-store';
const FLAG = '_p/_migrated';
let dataDir: string;
/** 主进程读取、写入、另存这些 key 时出错。 */
const unreadable = new Set<string>();
const unwritable = new Set<string>();

const fileOf = (key: string) => path.join(dataDir, `${key}.json`);
const read = (key: string) => (fs.existsSync(fileOf(key)) ? fs.readFileSync(fileOf(key), 'utf-8') : null);
const write = (key: string, value: string) => {
  fs.mkdirSync(path.dirname(fileOf(key)), { recursive: true });
  fs.writeFileSync(fileOf(key), value);
};
const put = (key: string, state: unknown) => write(key, JSON.stringify({ state, version: 0 }));
const get = (key: string) => JSON.parse(read(key) ?? 'null')?.state;
const settle = () => new Promise((r) => setTimeout(r, 150));

const project = (id: string, name: string) => ({ id, name, createdAt: 1, updatedAt: 1 });
const listedNames = () => get(LIST).projects.map((p: { name: string }) => p.name);
const FLAT = { characters: 'characters', scenes: 'scenes', media: 'mediaFiles' } as const;
const STORES = ['script', 'director', 'sclass', ...Object.keys(FLAT)];
const LEGACY = {
  script: 'moyin-script-store', director: 'moyin-director-store', sclass: 'moyin-sclass-store', timeline: 'moyin-timeline-store',
  characters: 'moyin-character-library', scenes: 'moyin-scene-store', media: 'moyin-media-store',
};

/** 旧版的整份文件：两个项目加共享内容。`tag` 用来分辨内容来自哪里。 */
function putLegacy(tag = '旧') {
  const both = (make: (pid: string) => unknown) => ({ [P1]: make(P1), [P2]: make(P2) });
  const items = (kind: string, extra: object = {}) => [
    ...[P1, P2].map((pid) => ({ id: `${kind}-${pid}`, name: `${tag} ${kind} ${pid}`, projectId: pid, ...extra })),
    { id: `${kind}-shared`, name: `${tag} ${kind} 共享`, ...extra },
  ];
  put(LEGACY.script, { activeProjectId: P1, projects: both((pid) => ({ rawScript: `${tag}剧本正文，超过十个字 ${pid}` })) });
  put(LEGACY.director, {
    activeProjectId: P1, config: { fromLegacy: true },
    projects: both((pid) => ({ storyboardImage: `${tag}图 ${pid}`, splitScenes: [], trailerScenes: [] })),
  });
  put(LEGACY.sclass, { activeProjectId: P1, projects: both((pid) => ({ lastGridImageUrl: `${tag}宫格 ${pid}`, shotGroups: [] })) });
  put(LEGACY.timeline, { clips: [{ id: `${tag}片段`, startTime: 0, duration: 1 }], totalDuration: 1 });
  put(LEGACY.characters, { folders: [], characters: items('角色', { views: [], variations: [] }), currentFolderId: null });
  put(LEGACY.scenes, { folders: [], scenes: items('场景') });
  put(LEGACY.media, {
    folders: [{ id: 'sys', name: 'AI图片', isSystem: true, category: 'ai-image', parentId: null }],
    mediaFiles: items('素材', { type: 'image' }),
  });
}

/** 新版的项目文件。 */
function putProject(pid: string, tag = '新') {
  put(`_p/${pid}/script`, { activeProjectId: pid, projectData: { rawScript: `${tag}剧本正文，超过十个字 ${pid}` } });
  put(`_p/${pid}/director`, { activeProjectId: pid, projectData: { storyboardImage: `${tag}图 ${pid}`, splitScenes: [], trailerScenes: [] } });
  put(`_p/${pid}/sclass`, { activeProjectId: pid, projectData: { lastGridImageUrl: `${tag}宫格 ${pid}`, shotGroups: [] } });
  put(`_p/${pid}/timeline`, { clips: [{ id: `${tag}片段`, startTime: 0, duration: 1 }], totalDuration: 1 });
  put(`_p/${pid}/characters`, { folders: [], characters: [{ id: `角色-${pid}`, name: `${tag} 角色 ${pid}`, projectId: pid, views: [], variations: [] }], currentFolderId: null });
  put(`_p/${pid}/scenes`, { folders: [], scenes: [{ id: `场景-${pid}`, name: `${tag} 场景 ${pid}`, projectId: pid }] });
  put(`_p/${pid}/media`, { folders: [], mediaFiles: [{ id: `素材-${pid}`, name: `${tag} 素材 ${pid}`, type: 'image', projectId: pid }] });
}

const names = (key: string) => {
  const store = key.split('/').pop() as keyof typeof FLAT;
  return (get(key)?.[FLAT[store]] ?? []).map((item: { name: string }) => item.name);
};
const onDisk = (pid: string) => ({
  script: get(`_p/${pid}/script`)?.projectData?.rawScript,
  director: get(`_p/${pid}/director`)?.projectData?.storyboardImage,
  characters: names(`_p/${pid}/characters`), scenes: names(`_p/${pid}/scenes`), media: names(`_p/${pid}/media`),
});
const expected = (pid: string, tag: string) => ({
  script: `${tag}剧本正文，超过十个字 ${pid}`, director: `${tag}图 ${pid}`,
  characters: [`${tag} 角色 ${pid}`], scenes: [`${tag} 场景 ${pid}`], media: [`${tag} 素材 ${pid}`],
});
const snapshot = (keys: string[]) => Object.fromEntries(keys.map((key) => [key, read(key)]));
const legacyFiles = () => snapshot(Object.values(LEGACY));

/** 启动应用（与 App.tsx 的顺序相同，不渲染界面）；再次调用相当于重启。 */
async function boot() {
  vi.resetModules();
  const { useAppSettingsStore } = await import('@/stores/app-settings-store');
  await useAppSettingsStore.persist.rehydrate();
  const { useProjectStore, whenProjectsLoaded } = await import('@/stores/project-store');
  const { useScriptStore } = await import('@/stores/script-store');
  const { useDirectorStore } = await import('@/stores/director-store');
  const { useSClassStore } = await import('@/stores/sclass-store');
  const { useCharacterLibraryStore } = await import('@/stores/character-library-store');
  const { switchProject } = await import('@/lib/project-switcher');
  const { migrateToProjectStorage, recoverFromLegacy } = await import('@/lib/storage-migration');
  const { useStorageStatus } = await import('@/lib/storage-status');
  await whenProjectsLoaded();
  await migrateToProjectStorage();
  await recoverFromLegacy();
  await settle();
  return {
    projects: useProjectStore, script: useScriptStore, director: useDirectorStore, sclass: useSClassStore,
    characters: useCharacterLibraryStore,
    loadFailures: () => Object.keys(useStorageStatus.getState().loadFailures),
    /** 点开项目，再依次打开剧本、导演、S级面板。 */
    open: async (id: string) => {
      await switchProject(id);
      for (const store of [useScriptStore, useDirectorStore, useSClassStore]) {
        store.getState().setActiveProjectId(id);
        store.getState().ensureProject(id);
      }
      await settle();
    },
  };
}

/** 渲染真实界面，等它显示出项目列表或故障提示。 */
async function openApp() {
  cleanup();
  vi.resetModules();
  const { default: App } = await import('@/App');
  await act(async () => { render(createElement(App)); });
  await waitFor(() => expect(
    screen.queryAllByText(/新建项目/).length + screen.queryAllByRole('alertdialog').length,
  ).toBeGreaterThan(0), { timeout: 10_000 });
  await act(settle);
  return (await import('@/stores/project-store')).useProjectStore;
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyin-migration-'));
  unreadable.clear();
  unwritable.clear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  // 与 electron/main.ts 的 file-storage-* 行为一致：出错时读取返回 null，写入返回 false
  (window as unknown as { fileStorage: unknown }).fileStorage = {
    getItem: async (key: string) => (unreadable.has(key) ? null : read(key)),
    setItem: async (key: string, value: string) => { if (unwritable.has(key)) return false; write(key, value); unreadable.delete(key); return true; },
    removeItem: async (key: string) => { fs.rmSync(fileOf(key), { force: true }); return true; },
    exists: async (key: string) => fs.existsSync(fileOf(key)),
    listKeys: async () => [],
    listDirs: async () => (fs.existsSync(path.join(dataDir, '_p'))
      ? fs.readdirSync(path.join(dataDir, '_p'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []),
    removeDir: async (prefix: string) => { fs.rmSync(path.join(dataDir, prefix), { recursive: true, force: true }); return true; },
    backup: async (key: string) => {
      if (unwritable.has(key)) return null;
      const { backupFile } = await import('../../electron/safe-file');
      return backupFile(fileOf(key));
    },
  };
  put(LIST, { projects: [project(P1, '甲'), project(P2, '乙')], activeProjectId: P1 });
});

afterEach(async () => {
  await act(settle);
  cleanup();
  Reflect.deleteProperty(window, 'fileStorage');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('首次升级', () => {
  it('旧版数据完整迁移，旧文件保持原样，之后能正常编辑', async () => {
    putLegacy();
    const before = legacyFiles();
    await boot();
    for (const pid of [P1, P2]) expect(onDisk(pid)).toEqual(expected(pid, '旧'));
    for (const [store, kind] of [['characters', '角色'], ['scenes', '场景'], ['media', '素材']]) {
      expect(names(`_shared/${store}`)).toEqual([`旧 ${kind} 共享`]);
    }
    expect(get(`_p/${P1}/timeline`).clips).toHaveLength(1);
    expect(read(FLAG)).not.toBeNull();

    const app = await boot();
    for (const pid of [P2, P1]) {
      await app.open(pid);
      expect(app.script.getState().projects[pid].rawScript).toBe(`旧剧本正文，超过十个字 ${pid}`);
      expect(app.director.getState().projects[pid].storyboardImage).toBe(`旧图 ${pid}`);
      expect(app.sclass.getState().projects[pid].lastGridImageUrl).toBe(`旧宫格 ${pid}`);
    }
    app.script.getState().setRawScript(P1, '升级后写的新剧本');
    await settle();
    expect(onDisk(P1).script).toBe('升级后写的新剧本');
    expect(onDisk(P2)).toEqual(expected(P2, '旧'));
    expect(legacyFiles()).toEqual(before);
  });

  it('全新安装能启动，新建的项目能保存', async () => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    const app = await boot();
    const created = app.projects.getState().createProject('第一个项目');
    await app.open(created.id);
    app.script.getState().setRawScript(created.id, '正文');
    await settle();
    expect(app.loadFailures()).toEqual([]);
    expect(listedNames()).toContain('第一个项目');
    expect(onDisk(created.id).script).toBe('正文');
  });

  it('上次迁移中断过：已有的新数据不被覆盖，缺的补上', async () => {
    putLegacy();
    putProject(P1);
    put('_shared/characters', { folders: [], characters: [{ id: 'x', name: '新的共享角色', views: [], variations: [] }], currentFolderId: null });
    const keys = [...STORES, 'timeline'].map((store) => `_p/${P1}/${store}`);
    const before = snapshot([...keys, '_shared/characters']);
    await boot();
    expect(snapshot([...keys, '_shared/characters'])).toEqual(before);
    expect(onDisk(P2)).toEqual(expected(P2, '旧'));
    expect(read(FLAG)).not.toBeNull();
  });

  it.each([
    ['写入失败', () => { for (const store of STORES) unwritable.add(`_p/${P2}/${store}`); }, () => unwritable.clear()],
    ['旧文件读取失败', () => { for (const key of Object.values(LEGACY)) unreadable.add(key); }, () => unreadable.clear()],
  ])('迁移中途%s：不标记完成，重启后重来，期间的新修改保留', async (_reason, fail, recover) => {
    putLegacy();
    fail();
    await boot();
    expect(read(FLAG)).toBeNull();

    recover();
    put(`_p/${P1}/script`, { activeProjectId: P1, projectData: { rawScript: '期间写的新剧本' } });
    await boot();
    expect(onDisk(P1)).toEqual({ ...expected(P1, '旧'), script: '期间写的新剧本' });
    expect(onDisk(P2)).toEqual(expected(P2, '旧'));
    expect(read(FLAG)).not.toBeNull();
  });
});

describe('已升级的用户', () => {
  beforeEach(() => {
    putLegacy();
    for (const pid of [P1, P2]) putProject(pid);
    write(FLAG, '{}');
  });

  describe.each(['script', 'director'])('启动时 %s 文件', (store) => {
    it.each([
      ['读取失败', (key: string) => { unreadable.add(key); }],
      ['内容损坏', (key: string) => { write(key, read(key)!.slice(0, -5)); }],
    ])('%s：不被旧数据覆盖', async (_reason, breakFile) => {
      const keys = [P1, P2].map((pid) => `_p/${pid}/${store}`);
      keys.forEach(breakFile);
      const before = snapshot(keys);
      await boot();
      expect(snapshot(keys)).toEqual(before);
    });
  });

  it.each([
    ['script', { rawScript: '', inputDraft: { mode: 'create', idea: '新写的创意', updatedAt: 5 } }],
    ['script', { rawScript: '短剧本' }],
    ['director', { storyboardImage: null, splitScenes: [], screenplayDraft: { prompt: '新写的提示', selectedCharacterIds: [], updatedAt: 5 } }],
  ])('%s 只有少量新内容时，不被旧数据覆盖', async (store, projectData) => {
    put(`_p/${P1}/${store}`, { activeProjectId: P1, projectData });
    const before = read(`_p/${P1}/${store}`);
    await boot();
    expect(read(`_p/${P1}/${store}`)).toBe(before);
  });

  it.each(['script', 'director'])('%s 是从没写过内容的空文件时，仍从旧数据恢复', async (store) => {
    const app = await boot();
    const created = app.projects.getState().createProject('空项目');
    await app.open(created.id);
    const blank = get(`_p/${created.id}/${store}`).projectData;
    put(`_p/${P1}/${store}`, { activeProjectId: P1, projectData: { ...blank, updatedAt: 123 } });
    await boot();
    expect(onDisk(P1)[store as 'script']).toBe(expected(P1, '旧')[store as 'script']);
  });

  it('新建项目不会把旧数据写回原项目，也不带入旧数据', async () => {
    // 旧剧本缺角色，读取时会自动从剧集信息补全并保存
    put(LEGACY.script, {
      activeProjectId: P1,
      projects: { [P1]: {
        rawScript: '旧剧本正文，超过十个字',
        scriptData: { title: '旧', characters: [], scenes: [], episodes: [] },
        seriesMeta: { characters: [{ id: 'old', name: '张三' }] },
      } },
    });
    const keys = [P1, P2].flatMap((pid) => STORES.map((store) => `_p/${pid}/${store}`));
    const before = snapshot(keys);
    const app = await boot();
    const created = app.projects.getState().createProject('新项目');
    await app.open(created.id);
    expect(snapshot(keys)).toEqual(before);
    expect(onDisk(created.id).script).toBe('');
    expect(get(`_p/${created.id}/sclass`).projectData.lastGridImageUrl).toBeNull();
  });

  it('旧文件损坏时，新项目照常可用', async () => {
    for (const key of Object.values(LEGACY)) write(key, '{"state":{');
    const before = legacyFiles();
    const app = await boot();
    const created = app.projects.getState().createProject('新项目');
    await app.open(created.id);
    app.script.getState().setRawScript(created.id, '正文');
    await settle();
    expect(app.loadFailures()).toEqual([]);
    expect(onDisk(created.id).script).toBe('正文');
    expect(legacyFiles()).toEqual(before);
  });

  it('没有任何项目时启动，不改写旧文件', async () => {
    fs.rmSync(path.join(dataDir, '_p'), { recursive: true });
    write(FLAG, '{}');
    put(LIST, { projects: [], activeProjectId: null });
    const before = legacyFiles();
    const app = await boot();
    app.script.getState().setActiveProjectId(null);
    app.director.getState().setActiveProjectId(null);
    app.sclass.getState().setActiveProjectId(null);
    await settle();
    expect(legacyFiles()).toEqual(before);
  });

  it('浏览器缓存里的旧数据不覆盖读取失败或已有的文件', async () => {
    const stale = JSON.stringify({ state: { projects: [project('x', '缓存甲'), project('y', '缓存乙')], activeProjectId: 'x' }, version: 0 });
    vi.stubGlobal('localStorage', { getItem: (key: string) => (key === LIST ? stale : null), setItem() {}, removeItem() {} });
    put(LIST, { projects: [project(P1, '甲')], activeProjectId: P1 });
    await boot();
    expect(listedNames()).toEqual(['甲', expect.stringContaining('恢复的项目')]);
  });
});

describe('主进程的文件写入', () => {
  it('替换文件后不留临时文件；临时文件写不进去时原文件不变', async () => {
    const { writeFileAtomic } = await import('../../electron/safe-file');
    const file = path.join(dataDir, 'a.json');
    writeFileAtomic(file, '一');
    writeFileAtomic(file, '二');
    expect(fs.readFileSync(file, 'utf-8')).toBe('二');
    fs.mkdirSync(`${file}.tmp`); // 临时文件写不进去
    expect(() => writeFileAtomic(file, '三')).toThrow();
    expect(fs.readFileSync(file, 'utf-8')).toBe('二');
  });

  it('另存时逐字节保留内容；文件不存在时返回 null', async () => {
    const { backupFile } = await import('../../electron/safe-file');
    const bytes = Buffer.from([0x7b, 0xff, 0x00, 0xe4, 0xb8]);
    fs.writeFileSync(path.join(dataDir, 'b.json'), bytes);
    const name = backupFile(path.join(dataDir, 'b.json'))!;
    expect(name).toMatch(/^b\.corrupt-\d{8}-\d{6}\.json$/);
    expect(fs.readFileSync(path.join(dataDir, name))).toEqual(bytes);
    expect(fs.readFileSync(path.join(dataDir, 'b.json'))).toEqual(bytes);
    expect(backupFile(path.join(dataDir, 'missing.json'))).toBeNull();
  });
});

describe('项目列表文件', () => {
  const BROKEN: [string, () => void][] = [
    ['读取失败', () => { unreadable.add(LIST); }],
    ['内容被截断', () => { write(LIST, read(LIST)!.slice(0, -40)); }],
    ['是空文件', () => { write(LIST, ''); }],
    ['缺少项目数据', () => { write(LIST, '{"state":{},"version":0}'); }],
  ];
  beforeEach(() => {
    for (const pid of [P1, P2]) putProject(pid);
    write(FLAG, '{}');
  });

  it.each(BROKEN)('%s：禁止写入并提示，恢复后重试读到原来的列表', async (_reason, breakFile) => {
    const good = read(LIST)!;
    breakFile();
    const before = read(LIST);
    const projects = await openApp();
    expect(screen.getByRole('alertdialog').textContent).toContain('项目列表');
    act(() => { projects.getState().createProject('不应写入'); });
    await act(settle);
    expect(read(LIST)).toBe(before);

    unreadable.clear();
    write(LIST, good);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await act(settle);
    expect(listedNames()).toEqual(['甲', '乙']);
  }, 20_000);

  async function rebuild() {
    fireEvent.click(screen.getByRole('button', { name: '找回项目…' }));
    fireEvent.click(await screen.findByRole('button', { name: '另存并找回' }));
    await act(settle);
  }
  const backups = () => fs.readdirSync(dataDir).filter((name) => name.includes('.corrupt-'));

  it.each(BROKEN)('%s：确认后另存原文件，再从磁盘找回项目', async (reason, breakFile) => {
    const files = [P1, P2].flatMap((pid) => STORES.map((store) => `_p/${pid}/${store}`));
    const contents = snapshot(files);
    breakFile();
    const broken = fs.readFileSync(fileOf(LIST));
    await openApp();

    fireEvent.click(screen.getByRole('button', { name: '找回项目…' }));
    fireEvent.click(await screen.findByRole('button', { name: '取消' }));
    expect(backups()).toEqual([]);
    expect(fs.readFileSync(fileOf(LIST))).toEqual(broken);

    await rebuild();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(backups()).toHaveLength(1);
    expect(fs.readFileSync(path.join(dataDir, backups()[0]))).toEqual(broken);
    unreadable.clear();
    expect(get(LIST).projects.map((p: { id: string }) => p.id).sort()).toEqual([P1, P2]);
    if (reason === '内容被截断') expect(listedNames()).toContain('甲'); // 能认出的名称保留
    expect(snapshot(files)).toEqual(contents);

    const app = await boot();
    await app.open(P2);
    expect(app.script.getState().projects[P2].rawScript).toBe(expected(P2, '新').script);
  }, 20_000);

  it('另存失败时不做任何改动，并告诉用户', async () => {
    write(LIST, '{"state":');
    unwritable.add(LIST);
    await openApp();
    await rebuild();
    expect(within(screen.getByRole('alertdialog')).getByText(/没有做任何改动/)).toBeTruthy();
    expect(read(LIST)).toBe('{"state":');
    expect(backups()).toEqual([]);
  }, 20_000);

  it('确认前文件已恢复正常时，直接读取，不重建', async () => {
    const good = read(LIST)!;
    unreadable.add(LIST);
    await openApp();
    unreadable.clear();
    await rebuild();
    expect(backups()).toEqual([]);
    expect(read(LIST)).toBe(good);
  }, 20_000);

  it('还没迁移过的旧数据也能找回', async () => {
    fs.rmSync(path.join(dataDir, '_p'), { recursive: true });
    putLegacy();
    write(LIST, '{"state":');
    await openApp();
    await rebuild();
    await act(settle);
    await boot();
    for (const pid of [P1, P2]) expect(onDisk(pid)).toEqual(expected(pid, '旧'));
    expect(get(LIST).projects).toHaveLength(2);
  }, 20_000);
});
