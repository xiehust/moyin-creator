# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

魔因漫创 (Moyin Creator) is an Electron desktop app (React 18 + TypeScript) for AI-driven 动漫/短剧 storyboard creation. It orchestrates a multi-stage pipeline — **剧本 → 角色 → 场景 → 导演 → S级** — where each stage's output feeds the next, and calls multiple AI image/video providers via OpenAI-compatible APIs. Source comments, UI text, and most variable-level docs are in Chinese; public APIs are English.

## Commands

```bash
npm run dev           # electron-vite dev server (main + preload + renderer HMR)
npx electron-vite build   # compile only (main/preload/renderer → out/)
npm run build         # full desktop package for current host OS (includes Windows-only prebuild)
npm run build:mac     # package for macOS (add :x64 / :arm64 / :universal for specific archs)
npm run build:win     # package for Windows
npm run build:linux   # package for Linux
npm run lint          # eslint . --ext ts,tsx --max-warnings 0
npm run preview       # electron-vite preview
```

- `npm run build` invokes `scripts/build-desktop.mjs`, which runs `electron-vite build` then `electron-builder` with cache dirs redirected into `.cache/` and staging output into `release/build-staging-*` to dodge Windows file-lock issues.
- `scripts/prebuild-cleanup.ps1` is Windows-only and runs automatically before `build` via the `prebuild` npm hook — it is a no-op on macOS/Linux builds invoked directly through `build:mac` / `build:linux`.
- No test runner is configured. Do not invent `npm test`.
- Node ≥ 18, npm ≥ 9.

## Architecture

### Three-process Electron layout (via `electron-vite`)

- `electron/main.ts` — main process. Owns all filesystem and network privileged operations: per-project JSON storage under `{userData}/projects/_p/{projectId}/*.json`, media files under `{userData}/media/`, the custom `local-image://` protocol handler, image-host upload proxying, update-manifest fetching (URL in `package.json#updateConfig.manifestUrl`), demo-data seeding on first run from `demo-data/` (bundled via `electron-builder.yml#extraResources`), and storage-path move/link/export/import with tmpdir-based backup rollback.
- `electron/preload.ts` — contextBridge exposes `window.ipcRenderer`, `window.imageStorage`, `window.fileStorage`, `window.appUpdater`. Renderer never touches `fs` or `ipcRenderer` directly — always go through these APIs.
- `src/` — React renderer. Entry: `src/main.tsx` → `src/App.tsx`.

### Storage model (critical)

State is split across ~20 Zustand stores in `src/stores/`. Persistence goes through `src/lib/indexed-db-storage.ts`, which routes to `window.fileStorage` (main-process JSON files) when running in Electron and falls back to `localStorage` in the browser. Stores are **per-project scoped**: the adapter rewrites storage keys to `_p/{activeProjectId}/{storeKey}` based on `useProjectStore.getState().activeProjectId`, so reading/writing a store implicitly targets the active project.

Two consequences:

1. **Never call `useProjectStore.setActiveProject()` directly** to change projects — use `switchProject(newProjectId)` in `src/lib/project-switcher.ts`. The switch sequence (update activeProjectId → rehydrate all project-scoped stores → sync internal IDs) is load-bearing; reordering it has previously caused persist writes to overwrite per-project files with empty defaults (see comments in `project-switcher.ts`).
2. On first run after upgrading from a legacy monolithic-file layout, `src/lib/storage-migration.ts#migrateToProjectStorage()` splits old stores into `_p/{projectId}/*.json`. It runs from `App.tsx` before stores rehydrate and is guarded by an `_p/_migrated` flag. `recoverFromLegacy()` runs after and rescues data if migration left something behind.

### AI core (`src/packages/ai-core/`)

Internal package aliased as `@opencut/ai-core` (see `tsconfig.json#paths` and the four explicit subpath aliases in `electron.vite.config.ts#resolve.alias`). It provides:

- `services/prompt-compiler.ts` — builds image/video prompts with three-layer fusion (action + cinematography + dialogue lip-sync).
- `services/character-bible.ts` — Character Bible manager for the 6-layer identity anchor system that keeps a character visually consistent across shots.
- `protocol/index.ts` — typed Worker↔main-thread command/event protocol (`WorkerCommand` / `WorkerEvent`).
- `api/task-poller.ts`, `api/task-queue.ts` — polling and queue primitives for long-running generation jobs.

Providers are **not** hardcoded per-vendor. `src/packages/ai-core/providers/` only exports types — every provider is configured at runtime through `src/stores/api-config-store.ts` and assumed to be OpenAI-compatible. Feature-to-provider binding is done via `AIFeature` (script_analysis, character_generation, scene_generation, video_generation, image_understanding, chat, freedom_image, freedom_video) in that store. Multi-key round-robin and load balancing are in `src/lib/api-key-manager.ts`.

Heavy generation runs off the main thread in `src/workers/ai-worker.ts` and talks to the renderer via the `@opencut/ai-core/protocol` command/event types. `src/lib/ai/worker-bridge.ts` mediates.

### CORS proxy (dev only)

`electron.vite.config.ts` registers an `apiCorsProxyPlugin` under `/__api_proxy` in the Vite dev server. Browser code forwards external API calls through it to bypass CORS when running `npm run dev` inside a browser tab (the packaged Electron app does not need this — it uses `net.fetch` / node-level requests). Target URL is passed as `?url=`; original headers are forwarded via the `x-proxy-headers` header as a JSON blob.

### UI shell

`src/components/Layout.tsx` is the entry router. It reads `activeTab` from `useMediaPanelStore` and selects between Dashboard mode (no project open), full-screen tab mode (script, characters, scenes, freedom, overview, assets, export, settings — each renders its own panel in `src/components/panels/<tab>/`), or the three-pane resizable mode (director, sclass, media) with timeline. Don't add new tabs without updating both the `fullScreenTabs` list and the `renderLeftPanel` switch.

### Path aliases

- `@/*` → `./src/*`
- `@opencut/ai-core` and `@opencut/ai-core/*` → `./src/packages/ai-core/*` (both `tsconfig.json` and the Vite renderer config must stay in sync — four specific subpaths are aliased in `electron.vite.config.ts` in addition to the root).

## Conventions

- TypeScript strict mode is on, but `noImplicitAny`, `noUnusedLocals`, `noUnusedParameters` are **off**. Don't lean on them.
- ESLint runs with `--max-warnings 0`, so warnings fail lint.
- Every source file starts with the AGPL-3.0 copyright header (`Copyright (c) 2025 hotflow2024`). New files should follow suit.
- License is dual: AGPL-3.0-or-later open source + separate `COMMERCIAL_LICENSE.md`. Don't strip or rewrite license headers.
- Commit style: Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`, etc.) per `CONTRIBUTING.md`.
