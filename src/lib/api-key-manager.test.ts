// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { PROVIDER_A, bindTwoProviders } from '@/test-utils/provider-fixtures';
import { describe, it, expect, beforeEach } from 'vitest';
import { useAPIConfigStore, type IProvider } from '@/stores/api-config-store';
import { getFeatureConfig, type FeatureConfig } from '@/lib/ai/feature-router';

/** 走设置页保存时的真实路径（updateProvider） */
const editProvider = (changes: Partial<IProvider>) =>
  useAPIConfigStore.getState().updateProvider({ ...PROVIDER_A, ...changes });

const getConfig = (): FeatureConfig => {
  const config = getFeatureConfig('video_generation');
  if (!config) throw new Error('测试供应商未配置');
  return config;
};

const currentKey = () => getConfig().keyManager.getCurrentKey();

describe('在设置中编辑供应商后的 Key 管理', () => {
  beforeEach(() => {
    bindTwoProviders('video_generation');
    useAPIConfigStore.setState({ providers: [PROVIDER_A] });
  });

  it('地址和 Key 一起改掉后，新地址只搭配新 Key', () => {
    expect(currentKey()).toMatch(/^fake-a-/);
    editProvider({ baseUrl: 'https://c.example.test', apiKey: 'fake-c-1,fake-c-2' });

    const config = getConfig();
    expect(config.baseUrl).toBe('https://c.example.test');
    expect(config.apiKey).toMatch(/^fake-c-/);
    expect(config.keyManager.getCurrentKey()).toBe(config.apiKey);
    config.keyManager.handleError(401);
    expect(config.keyManager.getCurrentKey()).toMatch(/^fake-c-/);
  });

  it('编辑前已取得的配置（进行中的请求）仍使用旧地址和旧 Key', () => {
    const inFlight = getConfig();
    editProvider({ baseUrl: 'https://c.example.test', apiKey: 'fake-c-1,fake-c-2' });
    getConfig();

    expect(inFlight.baseUrl).toBe(PROVIDER_A.baseUrl);
    expect(inFlight.keyManager.getCurrentKey()).toMatch(/^fake-a-/);
    inFlight.keyManager.handleError(429);
    expect(inFlight.keyManager.getCurrentKey()).toMatch(/^fake-a-/);
  });

  it('只换 Key：立即改用新 Key，并照常轮换', () => {
    getConfig();
    editProvider({ apiKey: 'fake-new-1,fake-new-2' });

    const first = currentKey();
    getConfig().keyManager.handleError(429);
    const second = currentKey();
    expect([first, second].sort()).toEqual(['fake-new-1', 'fake-new-2']);
  });

  it('增加 Key：当前 Key 不跳变，冷却中的 Key 继续冷却，新 Key 参与轮换', () => {
    const failed = currentKey();
    getConfig().keyManager.handleError(429);
    const current = currentKey();
    expect(current).not.toBe(failed);

    editProvider({ apiKey: `fake-a-3,${PROVIDER_A.apiKey}` });
    expect(currentKey()).toBe(current);
    expect(getConfig().keyManager.getTotalKeyCount()).toBe(3);
    expect(getConfig().keyManager.getAvailableKeyCount()).toBe(2);
    getConfig().keyManager.handleError(429);
    expect(currentKey()).toBe('fake-a-3');
  });

  it('删除 Key：不再使用已删除的 Key', () => {
    const removed = currentKey();
    const kept = removed === 'fake-a-1' ? 'fake-a-2' : 'fake-a-1';
    editProvider({ apiKey: kept });

    expect(currentKey()).toBe(kept);
    expect(getConfig().keyManager.getTotalKeyCount()).toBe(1);
  });

  it('Key 没变（如同步模型列表）：沿用同一个管理器和轮换状态', () => {
    const { keyManager } = getConfig();
    keyManager.handleError(429);
    const current = currentKey();
    editProvider({ model: ['model-a', 'model-a2'] });

    expect(getConfig().keyManager).toBe(keyManager);
    expect(currentKey()).toBe(current);
  });
});
