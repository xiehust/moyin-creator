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
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { SplitScenes } from './director/split-scenes';
import { SClassScenes } from './sclass/sclass-scenes';
import { useDirectorStore, type SplitScene } from '@/stores/director-store';
import { useSClassStore } from '@/stores/sclass-store';

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

// 分镜卡片只保留生成按钮，点击后走面板里真实的生成流程
function StubSceneCard(props: {
  scene: { id: number };
  onGenerateVideo: (id: number) => void;
  onGenerateImage: (id: number) => void;
  onGenerateEndFrame: (id: number) => void;
}) {
  return (
    <div>
      <button onClick={() => props.onGenerateVideo(props.scene.id)}>test-video</button>
      <button onClick={() => props.onGenerateImage(props.scene.id)}>test-image</button>
      <button onClick={() => props.onGenerateEndFrame(props.scene.id)}>test-end-frame</button>
    </div>
  );
}
vi.mock('./director/split-scene-card', () => ({ SplitSceneCard: StubSceneCard }));
vi.mock('./sclass/sclass-scene-card', () => ({ SClassSceneCard: StubSceneCard }));

const PROJECT_ID = 'test-project';
const SCENE = {
  id: 0,
  imageDataUrl: 'https://img.example.test/first.png',
  imageHttpUrl: 'https://img.example.test/first.png',
  imagePromptZh: 'test',
  videoPrompt: 'test',
  videoPromptZh: 'test',
  endFramePromptZh: 'test',
  duration: 5,
  characterIds: [],
  emotionTags: [],
  imageStatus: 'completed',
  videoStatus: 'idle',
  endFrameStatus: 'idle',
} as unknown as SplitScene;

const panels: Array<[string, ComponentType]> = [
  ['导演', SplitScenes],
  ['S级', SClassScenes],
];

describe.each(panels)('%s分镜面板：多供应商绑定时请求配置同源', (_panel, Panel) => {
  beforeEach(() => {
    vi.useFakeTimers();
    bindTwoProviders('video_generation', 'character_generation');
    useDirectorStore.getState().setActiveProjectId(PROJECT_ID);
    useSClassStore.getState().setActiveProjectId(PROJECT_ID);
    useSClassStore.getState().setGenerationMode('single');
    useDirectorStore.setState(state => ({
      projects: {
        ...state.projects,
        [PROJECT_ID]: { ...state.projects[PROJECT_ID], splitScenes: [SCENE] },
      },
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const click = async (label: string) => {
    await act(async () => {
      fireEvent.click(screen.getByText(label));
      // 覆盖提交、任务查询和重试等待
      await vi.advanceTimersByTimeAsync(30_000);
    });
  };

  it('视频：提交与查询都用同一供应商的地址、模型和 Key，并保持轮询', async () => {
    const requests = mockProviderFetch(req => (req.method === 'POST'
      ? jsonResponse({ task_id: 't1' })
      : jsonResponse({ status: 'completed', url: 'https://cdn.example.test/out.mp4' })));
    render(<Panel />);
    await click('test-video');
    await click('test-video');

    expect(findMismatched(requests)).toEqual([]);
    expect(requests.map(r => `${r.method} ${r.host}`)).toEqual(['POST a', 'GET a', 'POST b', 'GET b']);
  });

  it('视频：失败重试留在同一供应商，并换用该供应商的另一个 Key', async () => {
    const requests = mockProviderFetch((_req, seq) => (seq === 0
      ? jsonResponse({ error: { message: 'busy' } }, 503)
      : jsonResponse({ url: 'https://cdn.example.test/out.mp4' })));
    render(<Panel />);
    await click('test-video');

    expect(requests).toHaveLength(2);
    expect(findMismatched(requests)).toEqual([]);
    expect(requests[1].host).toBe(requests[0].host);
    expect(requests[1].key).not.toBe(requests[0].key);
  });

  it.each(['test-image', 'test-end-frame'])('图片（%s）：每次请求的地址、模型和 Key 同源', async (label) => {
    const requests = mockProviderFetch((_req, seq) => (seq === 0
      ? jsonResponse({ error: { message: 'busy' } }, 503)
      : jsonResponse({ data: [{ url: 'https://cdn.example.test/out.png' }] })));
    render(<Panel />);
    await click(label);
    await click(label);

    expect(findMismatched(requests)).toEqual([]);
    expect(requests.map(r => r.host)).toEqual(['a', 'a', 'b']);
  });
});
