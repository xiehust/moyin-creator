// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Web 版丢数据回归测试。
 *
 * 前端 store 直接对接真实的 server 应用（app.inject，不监听端口）。
 * 每次 openBrowser() 都重新加载全部模块，相当于一个独立的浏览器会话。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { buildApp } from '../../server/src/app';

const PASSWORD = 'pw';
const P1 = 'project-1';
const P2 = 'project-2';

let root: string;
let dataDir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
/** 返回 true 的请求会得到 502，模拟网关或网络故障。 */
let shouldFail: (method: string, key: string) => boolean;
let requests: { method: string; key: string }[];

function writeFile(key: string, state: unknown) {
  const file = path.join(dataDir, `${key}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ state, version: 0 }));
}

function readFile(key: string) {
  const file = path.join(dataDir, `${key}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')).state : null;
}

const project = (id: string, name: string) => ({ id, name, createdAt: 1, updatedAt: 1 });
const character = (id: string, projectId?: string) => ({ id, name: id, projectId, views: [], variations: [] });
const projectNames = () => readFile('moyin-project-store').projects.map((p: { name: string }) => p.name).sort();
const characterIds = (key: string) => readFile(key).characters.map((c: { id: string }) => c.id).sort();
const writes = () => requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.key}`);
const settle = () => new Promise((r) => setTimeout(r, 150));

async function openBrowser() {
  vi.resetModules();
  const [projectStore, scriptStore, characterStore, mediaStore, switcher] = await Promise.all([
    import('@/stores/project-store'),
    import('@/stores/script-store'),
    import('@/stores/character-library-store'),
    import('@/stores/media-store'),
    import('@/lib/project-switcher'),
  ]);
  await settle();
  return { ...projectStore, ...scriptStore, ...characterStore, ...mediaStore, ...switcher };
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'moyin-web-'));
  dataDir = path.join(root, 'data');
  app = await buildApp({ password: PASSWORD, port: 0, dataDir, mediaDir: path.join(root, 'media') });
  shouldFail = () => false;
  requests = [];

  Reflect.deleteProperty(window, 'fileStorage');
  // 新版 Node 自带的 localStorage 默认不可用，会盖掉 jsdom 的实现
  const local = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, v); },
    removeItem: (k: string) => { local.delete(k); },
  });
  sessionStorage.clear();
  sessionStorage.setItem('moyin.auth', PASSWORD);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubEnv('VITE_STORAGE_BACKEND', 'web');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    if (url.includes('/api/storage/')) {
      const key = decodeURIComponent(url.replace(/^.*\/api\/storage\//, ''));
      requests.push({ method, key });
      if (shouldFail(method, key)) return new Response('bad gateway', { status: 502 });
    }
    const res = await app.inject({
      method: method as 'GET',
      url,
      headers: Object.fromEntries(new Headers(init.headers)),
      payload: init.body as string | undefined,
    });
    return new Response(res.body, { status: res.statusCode });
  });

  writeFile('moyin-project-store', {
    projects: [project(P1, '甲'), project(P2, '乙')],
    activeProjectId: P1,
  });
});

afterEach(async () => {
  await settle();
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('情况一：读取失败一次后再写入', () => {
  it('项目列表读取失败后新建项目，不覆盖服务器上的列表', async () => {
    shouldFail = (method, key) => method === 'GET' && key === 'moyin-project-store';
    const browser = await openBrowser();
    shouldFail = () => false;

    browser.useProjectStore.getState().createProject('丙');
    await settle();

    expect(projectNames()).toEqual(expect.arrayContaining(['乙', '甲']));
  });

  it('打开项目时剧本读取失败，不覆盖服务器上的剧本', async () => {
    writeFile(`_p/${P2}/script`, { activeProjectId: P2, projectData: { rawScript: '第一场 雨夜' } });
    const browser = await openBrowser();

    shouldFail = (method, key) => method === 'GET' && key === `_p/${P2}/script`;
    await browser.switchProject(P2);
    shouldFail = () => false;
    browser.useScriptStore.getState().setRawScript(P2, '');
    await settle();

    expect(readFile(`_p/${P2}/script`).projectData?.rawScript).toBe('第一场 雨夜');
  });
});

describe('读取失败后的提示与重试', () => {
  it('失败时登记故障并拒绝写入，重试成功后恢复正常保存', async () => {
    shouldFail = (method, key) => method === 'GET' && key === 'moyin-project-store';
    const browser = await openBrowser();
    const { useStorageStatus } = await import('@/lib/storage-status');
    expect(Object.keys(useStorageStatus.getState().loadFailures)).toEqual(['moyin-project-store']);
    browser.useProjectStore.getState().createProject('不应写入');
    await settle();
    expect(writes()).toEqual([]);

    shouldFail = () => false;
    await browser.retryStorage();
    expect(useStorageStatus.getState().loadFailures).toEqual({});
    browser.useProjectStore.getState().createProject('丙');
    await settle();
    expect(projectNames()).toEqual(['丙', '乙', '甲']);
  });

  it('项目数据读取失败后重试，读到服务器上的内容', async () => {
    writeFile(`_p/${P2}/script`, { activeProjectId: P2, projectData: { rawScript: '第一场 雨夜' } });
    const browser = await openBrowser();
    shouldFail = (method, key) => method === 'GET' && key === `_p/${P2}/script`;
    await browser.switchProject(P2);
    shouldFail = () => false;

    await browser.retryStorage();
    expect(browser.useScriptStore.getState().projects[P2].rawScript).toBe('第一场 雨夜');
    browser.useScriptStore.getState().setRawScript(P2, '第二场');
    await settle();
    expect(readFile(`_p/${P2}/script`).projectData.rawScript).toBe('第二场');
  });

  it('界面显示哪些数据没读到，点重试后消失', async () => {
    shouldFail = (method, key) => method === 'GET' && key === 'moyin-project-store';
    vi.resetModules();
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => { await import('@/main'); });
    const dialog = await screen.findByRole('alertdialog', {}, { timeout: 10_000 });
    expect(dialog.textContent).toContain('项目列表');

    shouldFail = () => false;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(screen.queryAllByText('乙').length).toBeGreaterThan(0));
  }, 30_000);

  it('旧文件（迁移前的整份数据）读取失败时，不写入空的项目文件', async () => {
    writeFile('moyin-script-store', { activeProjectId: P1, projects: { [P2]: { rawScript: '旧剧本' } } });
    const browser = await openBrowser();
    shouldFail = (method, key) => method === 'GET' && key === 'moyin-script-store';
    await browser.switchProject(P2);
    browser.useScriptStore.getState().setRawScript(P2, '');
    await settle();
    expect(readFile(`_p/${P2}/script`)).toBeNull();
  });
});

describe('情况二：登录前读取全部 401', () => {
  it('登录后新建项目，不覆盖原列表', async () => {
    sessionStorage.clear();
    vi.resetModules();
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => { await import('@/main'); });

    fireEvent.change(await screen.findByLabelText(/密码/), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: /登录/ }));
    await waitFor(() => expect(screen.queryByLabelText(/密码/)).toBeNull());
    await waitFor(() => expect(screen.queryAllByText(/新建项目/).length).toBeGreaterThan(0), { timeout: 10_000 });
    await act(settle);

    const { useProjectStore } = await import('@/stores/project-store');
    act(() => { useProjectStore.getState().createProject('丙'); });
    await act(settle);

    expect(projectNames()).toEqual(['丙', '乙', '甲']);
  }, 30_000);
});

describe('情况三：两个浏览器先后修改项目列表', () => {
  it('先后新建项目，两个都保留', async () => {
    const a = await openBrowser();
    const b = await openBrowser();

    a.useProjectStore.getState().createProject('A 新建');
    await settle();
    b.useProjectStore.getState().createProject('B 新建');
    await settle();

    expect(projectNames()).toEqual(['A 新建', 'B 新建', '乙', '甲']);
  });

  it('改名和删除只影响对应的那一条', async () => {
    const a = await openBrowser();
    const b = await openBrowser();

    a.useProjectStore.getState().createProject('A 新建');
    a.useProjectStore.getState().renameProject(P1, '甲改名');
    await settle();
    b.useProjectStore.getState().deleteProject(P2);
    await settle();

    expect(projectNames()).toEqual(['A 新建', '甲改名']);
  });
});

describe('情况四：跨项目共享的角色、场景、素材', () => {
  it('只改项目 1，不把旧数据写回项目 2 和共享数据', async () => {
    writeFile(`_p/${P1}/characters`, { folders: [], characters: [character('c1', P1)], currentFolderId: null });
    writeFile(`_p/${P2}/characters`, { folders: [], characters: [character('c2', P2)], currentFolderId: null });
    writeFile('_shared/characters', { folders: [], characters: [character('s1')], currentFolderId: null });
    const a = await openBrowser();
    // 另一个人随后在项目 2 和共享库里各加了一个角色
    writeFile(`_p/${P2}/characters`, {
      folders: [], characters: [character('c2', P2), character('c2-new', P2)], currentFolderId: null,
    });
    writeFile('_shared/characters', {
      folders: [], characters: [character('s1'), character('s1-new')], currentFolderId: null,
    });

    a.useCharacterLibraryStore.getState().updateCharacter('c1', { name: '改过' });
    await settle();

    expect(readFile(`_p/${P1}/characters`).characters[0].name).toBe('改过');
    expect(characterIds(`_p/${P2}/characters`)).toEqual(['c2', 'c2-new']);
    expect(characterIds('_shared/characters')).toEqual(['s1', 's1-new']);
  });

  it('场景和素材同样不写回项目 2 和共享数据', async () => {
    for (const pid of [P1, P2]) {
      writeFile(`_p/${pid}/scenes`, { scenes: [{ id: `scene-${pid}`, name: 'x', projectId: pid }], folders: [] });
      writeFile(`_p/${pid}/media`, { mediaFiles: [{ id: `media-${pid}`, name: 'x', type: 'image', projectId: pid }], folders: [] });
    }
    writeFile('_shared/scenes', { scenes: [], folders: [] });
    writeFile('_shared/media', {
      mediaFiles: [],
      folders: ['ai-image', 'ai-video', 'upload'].map((category) => ({ id: category, name: category, parentId: null, isSystem: true, category })),
    });
    const a = await openBrowser();
    const { useSceneStore } = await import('@/stores/scene-store');
    expect(useSceneStore.getState().scenes).toHaveLength(2);
    expect(a.useMediaStore.getState().mediaFiles).toHaveLength(2);
    requests = [];

    useSceneStore.getState().updateScene(`scene-${P1}`, { name: '改过' });
    a.useMediaStore.getState().renameMediaFile(`media-${P1}`, '改过');
    await settle();

    expect(writes().sort()).toEqual([`PATCH _p/${P1}/media`, `PATCH _p/${P1}/scenes`]);
  });

  it('改动其他项目的角色时，只更新那一个条目', async () => {
    writeFile(`_p/${P2}/characters`, { folders: [], characters: [character('c2', P2)], currentFolderId: 'folder-2' });
    const a = await openBrowser();
    writeFile(`_p/${P2}/characters`, {
      folders: [], characters: [character('c2', P2), character('c2-new', P2)], currentFolderId: 'folder-2',
    });
    a.useCharacterLibraryStore.getState().updateCharacter('c2', { name: '改过' });
    await settle();

    const saved = readFile(`_p/${P2}/characters`);
    expect(saved.characters.map((c: { name: string }) => c.name)).toEqual(['改过', 'c2-new']);
    expect(saved.currentFolderId).toBe('folder-2');
  });

  it('当前项目还没有角色文件时，仍能看到共享数据，新增后也不清空它', async () => {
    writeFile('_shared/characters', { folders: [], characters: [character('s1')], currentFolderId: null });
    const a = await openBrowser();
    expect(a.useCharacterLibraryStore.getState().characters.map((c) => c.id)).toEqual(['s1']);
    a.useCharacterLibraryStore.getState().addCharacter({ ...character('x', P1), description: '', visualTraits: '' } as never);
    await settle();
    expect(readFile(`_p/${P1}/characters`).characters).toHaveLength(1);
    expect(characterIds('_shared/characters')).toEqual(['s1']);
  });

  it('关闭跨项目共享时，不清空共享数据', async () => {
    writeFile('moyin-app-settings', { resourceSharing: { shareCharacters: false, shareScenes: false, shareMedia: false } });
    writeFile(`_p/${P1}/characters`, { folders: [], characters: [character('c1', P1)], currentFolderId: null });
    writeFile(`_p/${P2}/characters`, { folders: [], characters: [character('c2', P2)], currentFolderId: null });
    writeFile('_shared/characters', { folders: [], characters: [character('s1')], currentFolderId: null });
    const a = await openBrowser();
    await a.switchProject(P2);
    await a.switchProject(P1);
    a.useCharacterLibraryStore.getState().updateCharacter('c1', { name: '改过' });
    await settle();
    expect(characterIds('_shared/characters')).toEqual(['s1']);
    expect(characterIds(`_p/${P2}/characters`)).toEqual(['c2']);
  });

  it('旧格式的整份数据能照常打开，首次修改时完整写入该项目', async () => {
    writeFile('moyin-character-library', {
      folders: [], characters: [character('c1', P1), character('c1b', P1), character('c2', P2)], currentFolderId: null,
    });
    const a = await openBrowser();
    expect(a.useCharacterLibraryStore.getState().characters).toHaveLength(3);
    a.useCharacterLibraryStore.getState().updateCharacter('c1', { name: '改过' });
    await settle();
    expect(characterIds(`_p/${P1}/characters`)).toEqual(['c1', 'c1b']);
    expect(readFile(`_p/${P2}/characters`)).toBeNull();

    const b = await openBrowser();
    expect(b.useCharacterLibraryStore.getState().characters.map((c) => c.id).sort()).toEqual(['c1', 'c1b', 'c2']);
  });
});

describe('只写用户改动过的内容', () => {
  beforeEach(() => {
    for (const pid of [P1, P2]) {
      writeFile(`_p/${pid}/script`, { activeProjectId: pid, projectData: { rawScript: `剧本 ${pid}` } });
    }
  });

  it('打开项目、切换面板不会把旧剧本写回去', async () => {
    const a = await openBrowser();
    await a.switchProject(P2);
    await settle();
    writeFile(`_p/${P2}/script`, { activeProjectId: P2, projectData: { rawScript: '别人的新剧本' } });
    a.useScriptStore.getState().setActiveProjectId(P2); // 剧本面板每次打开都会调用
    await settle();
    expect(readFile(`_p/${P2}/script`).projectData.rawScript).toBe('别人的新剧本');
  });

  it('删除当前项目后打开自动选中的下一个项目，会先读取它的数据', async () => {
    const a = await openBrowser();
    a.useProjectStore.getState().deleteProject(P1);
    await a.switchProject(P2);
    await settle();
    expect(a.useScriptStore.getState().projects[P2].rawScript).toBe(`剧本 ${P2}`);
    expect(readFile(`_p/${P2}/script`).projectData.rawScript).toBe(`剧本 ${P2}`);
  });

  it('连续修改按顺序保存，最终是最后一次的内容', async () => {
    const a = await openBrowser();
    await a.switchProject(P2);
    for (let i = 0; i < 20; i++) a.useScriptStore.getState().setRawScript(P2, `第 ${i} 版`);
    await settle();
    expect(readFile(`_p/${P2}/script`).projectData.rawScript).toBe('第 19 版');
  });

  it('保存失败后修改不丢，切换项目前会先补存', async () => {
    const a = await openBrowser();
    const { useStorageStatus } = await import('@/lib/storage-status');
    await a.switchProject(P2);
    await settle();
    shouldFail = (method) => method !== 'GET';
    a.useScriptStore.getState().setRawScript(P2, '没存上的修改');
    await settle();
    expect(Object.keys(useStorageStatus.getState().saveFailures)).toEqual([`_p/${P2}/script`]);

    shouldFail = () => false;
    await a.retryStorage();
    expect(useStorageStatus.getState().saveFailures).toEqual({});
    expect(readFile(`_p/${P2}/script`).projectData.rawScript).toBe('没存上的修改');
  });
});
