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
});
