// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import {
  bindTwoProviders,
  findMismatched,
  jsonResponse,
  mockProviderFetch,
} from '@/test-utils/provider-fixtures';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSClassGeneration } from './use-sclass-generation';
import { useSClassStore, type ShotGroup } from '@/stores/sclass-store';
import { useDirectorStore, type SplitScene } from '@/stores/director-store';

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

const PROJECT_ID = 'test-project';
const SCENE = {
  id: 0,
  imageHttpUrl: 'https://img.example.test/first.png',
  imageDataUrl: 'https://img.example.test/first.png',
  videoPrompt: 'test',
  duration: 5,
  characterIds: [],
} as unknown as SplitScene;
const GROUP: ShotGroup = {
  id: 'g1',
  name: '第1组',
  sceneIds: [0],
  totalDuration: 5,
  imageRefs: [],
  videoRefs: [],
  audioRefs: [],
  mergedPrompt: 'test',
  videoUrl: null,
  videoMediaId: null,
  videoStatus: 'idle',
  videoProgress: 0,
  videoError: null,
  history: [],
  sortIndex: 0,
  gridImageUrl: null,
  lastPrompt: null,
};

type Hook = ReturnType<typeof useSClassGeneration>;

describe('S级：多供应商绑定时请求配置同源', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    bindTwoProviders('video_generation');
    useDirectorStore.getState().setActiveProjectId(PROJECT_ID);
    useSClassStore.getState().setActiveProjectId(PROJECT_ID);
    useDirectorStore.setState(state => ({
      projects: {
        ...state.projects,
        [PROJECT_ID]: { ...state.projects[PROJECT_ID], splitScenes: [SCENE] },
      },
    }));
    useSClassStore.getState().setShotGroups([GROUP]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const run = async (generate: (hook: Hook) => Promise<unknown>) => {
    const { result } = renderHook(() => useSClassGeneration());
    let outcome: unknown;
    await act(async () => {
      const promise = generate(result.current);
      await vi.runAllTimersAsync();
      outcome = await promise;
    });
    return outcome;
  };

  const cases: Array<[string, (hook: Hook) => Promise<boolean>]> = [
    ['单镜', hook => hook.generateSingleShot(0)],
    ['镜头组', hook => hook.generateGroupVideo(GROUP).then(r => r.success)],
  ];

  it.each(cases)('%s：提交与查询都用同一供应商的地址、模型和 Key', async (_name, generate) => {
    const requests = mockProviderFetch(req => (req.method === 'POST'
      ? jsonResponse({ task_id: 't1' })
      : jsonResponse({ status: 'completed', url: 'https://cdn.example.test/out.mp4' })));

    expect(await run(generate)).toBe(true);
    expect(await run(generate)).toBe(true);

    expect(findMismatched(requests)).toEqual([]);
    expect(requests.map(r => `${r.method} ${r.host}`)).toEqual(['POST a', 'GET a', 'POST b', 'GET b']);
  });

  it.each(cases)('%s：Key 失效后只换同一供应商的 Key', async (_name, generate) => {
    const requests = mockProviderFetch((_req, seq) => (seq === 0
      ? jsonResponse({ error: { message: 'unauthorized' } }, 401)
      : jsonResponse({ url: 'https://cdn.example.test/out.mp4' })));

    expect(await run(generate)).toBe(true);

    expect(requests).toHaveLength(2);
    expect(findMismatched(requests)).toEqual([]);
    expect(requests[1].host).toBe(requests[0].host);
    expect(requests[1].key).not.toBe(requests[0].key);
  });
});
