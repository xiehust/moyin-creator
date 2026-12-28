// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * 多供应商测试夹具：两个假供应商（各两个假 Key）+ 模拟 fetch。
 * 只使用 .test 保留域名和假 Key，不会访问任何真实厂商接口。
 * 测试文件需先导入本文件，再导入被测代码（见 memory-local-storage）。
 */
import './memory-local-storage';
import { vi } from 'vitest';
import { useAPIConfigStore, type AIFeature, type IProvider } from '@/stores/api-config-store';
import { resetFeatureRoundRobin } from '@/lib/ai/feature-router';
import { clearAllManagers } from '@/lib/api-key-manager';

export const PROVIDER_A: IProvider = {
  id: 'provider-a',
  platform: 'custom',
  name: '供应商A',
  baseUrl: 'https://a.example.test',
  apiKey: 'fake-a-1,fake-a-2',
  model: ['model-a'],
};

export const PROVIDER_B: IProvider = {
  id: 'provider-b',
  platform: 'custom',
  name: '供应商B',
  baseUrl: 'https://b.example.test',
  apiKey: 'fake-b-1,fake-b-2',
  model: ['model-b'],
};

/** 把功能同时绑定到 A、B 两个供应商，并清空轮询与 Key 状态 */
export function bindTwoProviders(...features: AIFeature[]): void {
  clearAllManagers();
  resetFeatureRoundRobin();
  const bindings = [PROVIDER_A, PROVIDER_B].map(p => `${p.id}:${p.model[0]}`);
  useAPIConfigStore.setState(state => ({
    providers: [PROVIDER_A, PROVIDER_B],
    featureBindings: {
      ...state.featureBindings,
      ...Object.fromEntries(features.map(f => [f, bindings])),
    },
    modelEndpointTypes: {},
  }));
}

export interface ProviderRequest {
  method: string;
  url: string;
  /** 请求地址所属的供应商 */
  host: 'a' | 'b';
  /** 请求携带的假 Key */
  key: string;
  /** 请求体里的模型（GET 请求为 undefined） */
  model?: string;
}

/**
 * 模拟 fetch，只记录发往 A / B 供应商的请求；其他地址（如首帧图片）一律返回 404。
 * @param respond 按请求返回响应，seq 为该请求在所有供应商请求中的序号（从 0 开始）
 */
export function mockProviderFetch(
  respond: (request: ProviderRequest, seq: number) => Response,
): ProviderRequest[] {
  const requests: ProviderRequest[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const host = /^https:\/\/([ab])\.example\.test\//.exec(url)?.[1] as 'a' | 'b' | undefined;
    if (!host) return new Response('not found', { status: 404 });
    const request: ProviderRequest = {
      method: init?.method || 'GET',
      url,
      host,
      key: (new Headers(init?.headers).get('Authorization') || '').replace(/^Bearer /, ''),
      model: typeof init?.body === 'string' ? JSON.parse(init.body).model : undefined,
    };
    requests.push(request);
    return respond(request, requests.length - 1);
  }));
  return requests;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** 返回 Key 或模型与请求地址不属于同一供应商的请求（正确时为空数组） */
export function findMismatched(requests: ProviderRequest[]): ProviderRequest[] {
  return requests.filter(r =>
    !r.key.startsWith(`fake-${r.host}-`) || (r.model !== undefined && r.model !== `model-${r.host}`));
}
