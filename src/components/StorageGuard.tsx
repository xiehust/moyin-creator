// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * 存储故障提示。登录失效只在 Web 版出现。
 * - 读取失败：遮住界面，避免用户在空数据上继续编辑，提供重试。
 *   桌面版的项目列表损坏且重试无效时，可以从磁盘找回项目。
 * - 登录失效：原地重新登录，内存里未保存的修改不会丢。
 * - 保存失败：保留修改，提示并提供重试。
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { LoginForm } from '@/components/AuthGate';
import { Button } from '@/components/ui/button';
import { retryStorage } from '@/lib/project-switcher';
import { detectMode } from '@/lib/runtime-mode';
import { useStorageStatus } from '@/lib/storage-status';
import { hasUnsavedChanges } from '@/lib/web-storage';
import { useMediaPanelStore } from '@/stores/media-panel-store';
import { rebuildProjectList } from '@/stores/project-store';

const LABELS: Record<string, string> = {
  'moyin-project-store': '项目列表',
  'moyin-app-settings': '应用设置',
  'moyin-script-store': '剧本',
  'moyin-director-store': '导演',
  'moyin-sclass-store': 'S级',
  'moyin-timeline-store': '时间线',
  'moyin-character-library': '角色库',
  'moyin-scene-store': '场景库',
  'moyin-media-store': '素材库',
};

const SAVE_TOAST = 'storage-save-failed';

export function StorageGuard() {
  const { loadFailures, saveFailures, authExpired, dismissed } = useStorageStatus();
  const [retrying, setRetrying] = useState(false);
  const [confirmingRebuild, setConfirmingRebuild] = useState(false);
  const [rebuildError, setRebuildError] = useState<string | null>(null);

  const failed = Object.keys(loadFailures);
  const saveFailed = Object.keys(saveFailures).length > 0;

  const retry = async () => {
    setRetrying(true);
    try { await retryStorage(); } finally { setRetrying(false); }
  };

  const rebuild = async () => {
    setRetrying(true);
    setRebuildError(null);
    try {
      const backup = await rebuildProjectList();
      if (backup) toast.success('已找回项目', { description: `损坏的列表文件已另存为 ${backup}`, duration: 10_000 });
    } catch (error) {
      setRebuildError(error instanceof Error ? error.message : String(error));
    } finally {
      setConfirmingRebuild(false);
      setRetrying(false);
    }
  };

  useEffect(() => {
    if (!saveFailed || authExpired) {
      toast.dismiss(SAVE_TOAST);
      return;
    }
    toast.error('有修改没有保存', {
      id: SAVE_TOAST,
      description: '修改还在当前页面里，请不要关闭或刷新。',
      duration: Infinity,
      action: { label: '重试', onClick: (e) => { e.preventDefault(); void retryStorage(); } },
    });
  }, [saveFailed, authExpired]);

  useEffect(() => {
    if (detectMode() !== 'web') return; // Electron 没有离开确认框，拦截会导致窗口关不掉
    const warn = (e: BeforeUnloadEvent) => { if (hasUnsavedChanges()) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  if (authExpired) {
    return (
      <div className="fixed inset-0 z-[100] bg-background/80">
        <LoginForm notice="登录已失效，请重新登录。未保存的修改会在登录后继续保存。" onSuccess={retry} />
      </div>
    );
  }

  if (failed.length === 0 || dismissed) return null;

  // 项目列表或设置没读到时，返回列表也无法使用
  const canLeave = !failed.includes('moyin-project-store') && !failed.includes('moyin-app-settings');
  const canRebuild = detectMode() === 'electron' && failed.includes('moyin-project-store');

  if (canRebuild && confirmingRebuild) {
    return (
      <div role="alertdialog" aria-label="找回项目" className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80">
        <div className="w-96 space-y-4 rounded-lg border bg-background p-6">
          <h1 className="text-lg font-semibold">从磁盘找回项目？</h1>
          <p className="text-sm">
            会先把损坏的列表文件原样另存，再根据磁盘上的项目重建列表。
            项目内容不变，但部分项目的名称可能变成“恢复的项目”。
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={retrying} onClick={() => setConfirmingRebuild(false)}>取消</Button>
            <Button onClick={rebuild} disabled={retrying}>{retrying ? '正在找回…' : '另存并找回'}</Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div role="alertdialog" aria-label="数据读取失败" className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80">
      <div className="w-96 space-y-4 rounded-lg border bg-background p-6">
        <h1 className="text-lg font-semibold">数据读取失败</h1>
        <p className="text-sm">
          没有读到：{failed.map((name) => LABELS[name] ?? name).join('、')}。
          为避免空数据覆盖原有内容，已暂停保存这些数据。
        </p>
        <p className="break-all text-xs text-muted-foreground">{[...new Set(Object.values(loadFailures))].join('；')}</p>
        {canRebuild && <p className="text-sm">如果重试一直失败，可以从磁盘找回项目。</p>}
        {rebuildError && <p className="break-all text-sm text-red-600">{rebuildError}</p>}
        <div className="flex justify-end gap-2">
          {canRebuild && (
            <Button variant="outline" disabled={retrying} onClick={() => setConfirmingRebuild(true)}>找回项目…</Button>
          )}
          {canLeave && (
            <Button
              variant="outline"
              onClick={() => {
                useMediaPanelStore.getState().setInProject(false);
                useStorageStatus.setState({ dismissed: true });
              }}
            >
              返回项目列表
            </Button>
          )}
          <Button onClick={retry} disabled={retrying}>{retrying ? '重试中…' : '重试'}</Button>
        </div>
      </div>
    </div>
  );
}
