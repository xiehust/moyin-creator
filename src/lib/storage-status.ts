// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * Web 版存储状态：哪些数据没有读到、哪些修改没有存上。
 * 由 web-storage 更新，由 StorageGuard 展示。桌面版不使用。
 */
import { create } from 'zustand';
import { AuthError } from './api-fetch';

interface StorageStatus {
  /** store 名 → 原因。读取失败的数据在重新读到之前禁止写入。 */
  loadFailures: Record<string, string>;
  /** 存储 key → 原因。修改仍保留在内存中，等待重试。 */
  saveFailures: Record<string, string>;
  authExpired: boolean;
  /** 用户选择先返回项目列表；出现新的读取失败时重新提示。 */
  dismissed: boolean;
}

export const useStorageStatus = create<StorageStatus>(() => ({
  loadFailures: {},
  saveFailures: {},
  authExpired: false,
  dismissed: false,
}));

const omit = (map: Record<string, string>, key: string) =>
  Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function reportLoadFailure(name: string, error: unknown): void {
  useStorageStatus.setState((s) => ({
    loadFailures: { ...s.loadFailures, [name]: reason(error) },
    authExpired: s.authExpired || error instanceof AuthError,
    dismissed: false,
  }));
}

export function clearLoadFailure(name: string): void {
  if (!(name in useStorageStatus.getState().loadFailures)) return;
  useStorageStatus.setState((s) => ({ loadFailures: omit(s.loadFailures, name) }));
}

export function reportSaveFailure(key: string, error: unknown): void {
  useStorageStatus.setState((s) => ({
    saveFailures: { ...s.saveFailures, [key]: reason(error) },
    authExpired: s.authExpired || error instanceof AuthError,
  }));
}

export function clearSaveFailure(key: string): void {
  if (!(key in useStorageStatus.getState().saveFailures)) return;
  useStorageStatus.setState((s) => ({ saveFailures: omit(s.saveFailures, key) }));
}
