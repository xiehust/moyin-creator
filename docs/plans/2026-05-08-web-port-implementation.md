# 魔因漫创 Web 版改造实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port 魔因漫创 Electron desktop app to a privately-deployed web application backed by a Fastify server, while keeping the Electron build fully functional from the same codebase.

**Architecture:** Add a new Fastify backend (`server/` workspace) that re-exposes the current Electron main-process IPC handlers as HTTP routes. Frontend stays in `src/` and gains a runtime mode switch that routes storage/media/proxy calls either through `window.*` IPC bridges (Electron) or through the Fastify HTTP API (web). Shared zod schemas in `shared-types/` keep the contract honest. Production deploy is a single Node process that serves `/api/*`, `/media/*`, and the bundled frontend from one port.

**Tech Stack:** Node.js 20, TypeScript, Fastify 4, zod, vitest, npm workspaces, Vite (existing), React 18 (existing), Zustand (existing).

---

## Pre-Implementation Reference

### Design Doc
See `docs/plans/2026-05-08-web-port-design.md` for decisions and rationale.

### Key Simplification vs Design

The design doc §3.1 proposed a one-time migration script that rewrites all `local-image://...` strings in stored JSON to `/media/...`. **We do NOT do this.** Instead:

- `local-image://category/filename` **remains the canonical format** in stored data (projects, stores, JSON dumps)
- Rewriting happens **only at the edges** — three call sites:
  1. Display: `src/hooks/use-resolved-image-url.ts` + `src/components/ui/local-image.tsx`
  2. Base64 read: `window.imageStorage.readAsBase64(url)` (adapter swap)
  3. Save: `window.imageStorage.saveImage(...)` returns `local-image://...` in both modes

Benefits: (a) stored data stays portable between Electron and web; (b) no destructive migration on server startup; (c) the `local-image://` branches in the 29 existing files keep working with zero edits.

### Scope Boundary

This plan produces a working single-server web deployment. Not in scope:
- Data migration script (Electron → web) — included but as a standalone CLI, not automated
- HTTPS setup (handled by reverse proxy, documented in README)
- Monitoring/logging infrastructure
- Multi-user support (explicitly YAGNI per design)

### Project-Local Conventions

- Every new TS source file must start with the AGPL-3.0 copyright header (3 lines, same as existing files)
- Commit style: Conventional Commits (`feat:`, `fix:`, `test:`, `chore:`, etc.)
- Do NOT fix pre-existing lint errors as part of this work — there are 743 of them on `main`, out of scope

---

## Phase Overview

| Phase | Tasks | Result |
|---|---|---|
| 0 | Foundation: workspaces, shared-types, server skeleton | `npm test` runs in server package |
| 1 | Server: auth + storage routes | JSON storage accessible over HTTP |
| 2 | Server: media routes | Media save/serve/delete/read-base64 over HTTP |
| 3 | Server: external APIs (proxy, image-host) | External calls go through backend |
| 4 | Server: entry + static serve | Single-process prod deploy |
| 5 | Frontend: adapters (storage, media, fetch) | Frontend can talk to backend |
| 6 | Frontend: auth gate | Login page + session-scoped auth |
| 7 | Build: Vite web config + scripts | `npm run dev:web` + `npm run build:web` work |
| 8 | Deployment: Dockerfile + docs + import script | Deployable artifact |
| 9 | Smoke test | End-to-end verification |

---

## Phase 0 — Foundation

### Task 0.1: Enable npm workspaces

**Files:**
- Modify: `package.json` (add `workspaces` field)

- [ ] **Step 1: Add workspaces field**

Edit `package.json`. Add after `"main": "out/main/index.cjs"`:

```json
  "workspaces": [
    "server",
    "shared-types"
  ],
```

- [ ] **Step 2: Verify root install still works**

Run: `npm install`
Expected: Completes successfully, no new errors (workspaces not yet created but npm tolerates missing workspace dirs with a warning).

- [ ] **Step 3: Commit**

```bash
git add package.json
git commit -m "chore: enable npm workspaces for server and shared-types"
```

---

### Task 0.2: Create `shared-types` package with zod

**Files:**
- Create: `shared-types/package.json`
- Create: `shared-types/tsconfig.json`
- Create: `shared-types/src/index.ts`
- Create: `shared-types/src/storage.ts`
- Create: `shared-types/src/media.ts`
- Create: `shared-types/src/proxy.ts`
- Create: `shared-types/src/image-host.ts`

- [ ] **Step 1: Create `shared-types/package.json`**

```json
{
  "name": "@moyin/shared-types",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": "./src/index.ts"
  },
  "dependencies": {
    "zod": "^3.23.0"
  }
}
```

- [ ] **Step 2: Create `shared-types/tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": true,
    "outDir": "./dist"
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create `shared-types/src/storage.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { z } from 'zod';

/**
 * Storage keys use path-like format: "foo" or "_p/{projectId}/script".
 * Server must reject keys containing ".." or absolute paths.
 */
export const storageKeySchema = z.string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_\-/]+$/, 'key must match [A-Za-z0-9_\\-/]+')
  .refine((k) => !k.includes('..'), 'key must not contain ".."')
  .refine((k) => !k.startsWith('/'), 'key must not start with /')
  .refine((k) => !k.endsWith('/'), 'key must not end with /');

export const storageListResponseSchema = z.object({
  keys: z.array(z.string()),
});

export const storageListDirsResponseSchema = z.object({
  dirs: z.array(z.string()),
});
```

- [ ] **Step 4: Create `shared-types/src/media.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { z } from 'zod';

export const mediaCategorySchema = z.string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_\-]+$/, 'category must match [A-Za-z0-9_\\-]+');

export const mediaFilenameSchema = z.string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_\-.]+$/, 'filename must match [A-Za-z0-9_\\-.]+');

export const saveMediaRequestSchema = z.object({
  url: z.string().min(1),
  filename: z.string().min(1),
});

export const saveMediaResponseSchema = z.object({
  success: z.boolean(),
  localPath: z.string().optional(),
  error: z.string().optional(),
});

export const readBase64RequestSchema = z.object({
  localPath: z.string().min(1),
});

export const readBase64ResponseSchema = z.object({
  success: z.boolean(),
  base64: z.string().optional(),
  mimeType: z.string().optional(),
  size: z.number().optional(),
  error: z.string().optional(),
});
```

- [ ] **Step 5: Create `shared-types/src/proxy.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { z } from 'zod';

export const proxyRequestSchema = z.object({
  url: z.string().url(),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']).default('GET'),
  headers: z.record(z.string()).optional(),
  body: z.string().optional(), // base64 or JSON string
  bodyEncoding: z.enum(['utf8', 'base64']).default('utf8'),
});
```

- [ ] **Step 6: Create `shared-types/src/image-host.ts`**

Copy the `ImageHostUploadProvider` and related types from `electron/main.ts` lines 468–502 verbatim, as zod schemas:

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { z } from 'zod';

export const imageHostProviderSchema = z.object({
  name: z.string(),
  platform: z.string(),
  baseUrl: z.string().optional(),
  uploadPath: z.string().optional(),
  apiKeyParam: z.string().optional(),
  apiKeyHeader: z.string().optional(),
  apiKeyFormField: z.string().optional(),
  expirationParam: z.string().optional(),
  imageField: z.string().optional(),
  imagePayloadType: z.enum(['base64', 'file']).optional(),
  nameField: z.string().optional(),
  staticFormFields: z.record(z.string()).optional(),
  responseUrlField: z.string().optional(),
  responseDeleteUrlField: z.string().optional(),
});

export const imageHostUploadRequestSchema = z.object({
  provider: imageHostProviderSchema,
  apiKey: z.string(),
  imageData: z.string(),
  options: z.object({
    name: z.string().optional(),
    expiration: z.number().optional(),
  }).optional(),
});

export const imageHostUploadResponseSchema = z.object({
  success: z.boolean(),
  url: z.string().optional(),
  deleteUrl: z.string().optional(),
  error: z.string().optional(),
});
```

- [ ] **Step 7: Create `shared-types/src/index.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
export * from './storage';
export * from './media';
export * from './proxy';
export * from './image-host';
```

- [ ] **Step 8: Install workspace deps**

Run: `npm install`
Expected: Installs zod into `shared-types/node_modules` (or hoists).

- [ ] **Step 9: Commit**

```bash
git add shared-types/ package.json package-lock.json
git commit -m "feat(shared-types): add zod schemas for server API contracts"
```

---

### Task 0.3: Create `server` package skeleton

**Files:**
- Create: `server/package.json`
- Create: `server/tsconfig.json`
- Create: `server/vitest.config.ts`
- Create: `server/src/config.ts`
- Create: `server/src/config.test.ts`
- Create: `server/src/index.ts`

- [ ] **Step 1: Create `server/package.json`**

```json
{
  "name": "@moyin/server",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc",
    "start": "node dist/index.js",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@moyin/shared-types": "*",
    "fastify": "^4.28.1",
    "@fastify/static": "^7.0.4",
    "zod": "^3.23.0"
  },
  "devDependencies": {
    "@types/node": "^20.12.0",
    "tsx": "^4.19.0",
    "typescript": "^5.2.2",
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Create `server/tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "./dist",
    "rootDir": "./src",
    "declaration": false,
    "sourceMap": true,
    "resolveJsonModule": true
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create `server/vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
```

- [ ] **Step 4: Write the failing test for config loader**

Create `server/src/config.test.ts`:

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { loadConfig } from './config';

describe('loadConfig', () => {
  it('reads MOYIN_PASSWORD, MOYIN_PORT, MOYIN_DATA_DIR from env', () => {
    const cfg = loadConfig({
      MOYIN_PASSWORD: 'secret',
      MOYIN_PORT: '3000',
      MOYIN_DATA_DIR: '/data',
    });
    expect(cfg.password).toBe('secret');
    expect(cfg.port).toBe(3000);
    expect(cfg.dataDir).toBe('/data');
  });

  it('defaults MOYIN_PORT to 3000 when unset', () => {
    const cfg = loadConfig({ MOYIN_PASSWORD: 's', MOYIN_DATA_DIR: '/d' });
    expect(cfg.port).toBe(3000);
  });

  it('throws when MOYIN_PASSWORD is missing', () => {
    expect(() => loadConfig({ MOYIN_DATA_DIR: '/d' })).toThrow(/MOYIN_PASSWORD/);
  });

  it('throws when MOYIN_DATA_DIR is missing', () => {
    expect(() => loadConfig({ MOYIN_PASSWORD: 's' })).toThrow(/MOYIN_DATA_DIR/);
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `cd server && npm test`
Expected: FAIL — `config.ts` doesn't exist yet.

- [ ] **Step 6: Create `server/src/config.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
export interface ServerConfig {
  password: string;
  port: number;
  dataDir: string;
  staticDir?: string;
  allowedProxyHosts?: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const password = env.MOYIN_PASSWORD;
  if (!password) throw new Error('MOYIN_PASSWORD env var is required');

  const dataDir = env.MOYIN_DATA_DIR;
  if (!dataDir) throw new Error('MOYIN_DATA_DIR env var is required');

  const port = env.MOYIN_PORT ? Number(env.MOYIN_PORT) : 3000;
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error(`MOYIN_PORT must be a positive integer, got: ${env.MOYIN_PORT}`);
  }

  const staticDir = env.MOYIN_STATIC_DIR;

  const allowedProxyHosts = env.MOYIN_PROXY_ALLOWED_HOSTS
    ? env.MOYIN_PROXY_ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean)
    : undefined;

  return { password, port, dataDir, staticDir, allowedProxyHosts };
}
```

- [ ] **Step 7: Run test to verify it passes**

Run: `cd server && npm test`
Expected: PASS — 4 tests.

- [ ] **Step 8: Create stub `server/src/index.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig(process.env);
  console.log('Moyin server starting with config:', {
    port: config.port,
    dataDir: config.dataDir,
    hasPassword: !!config.password,
  });
  // Fastify app will be mounted in Task 4.2
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
```

- [ ] **Step 9: Install & verify**

Run: `npm install` (from repo root — installs server's deps into the workspace).
Run: `cd server && npm test`
Expected: 4 tests pass.

- [ ] **Step 10: Commit**

```bash
git add server/ package-lock.json
git commit -m "feat(server): add skeleton with config loader and vitest"
```

---

## Phase 1 — Server: Auth & Storage

### Task 1.1: Path validation utility (security-critical)

**Files:**
- Create: `server/src/lib/paths.ts`
- Create: `server/src/lib/paths.test.ts`

This prevents path traversal attacks. Every filesystem access goes through these helpers.

- [ ] **Step 1: Write the failing test**

```ts
// server/src/lib/paths.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { resolveUnder, assertSafeKey } from './paths';
import * as path from 'node:path';

describe('resolveUnder', () => {
  const root = path.resolve('/tmp/moyin-test');

  it('resolves a safe relative path', () => {
    expect(resolveUnder(root, 'foo/bar.json')).toBe(path.join(root, 'foo/bar.json'));
  });

  it('rejects paths with ".."', () => {
    expect(() => resolveUnder(root, '../etc/passwd')).toThrow(/outside/i);
  });

  it('rejects paths with embedded ".."', () => {
    expect(() => resolveUnder(root, 'foo/../../etc')).toThrow(/outside/i);
  });

  it('rejects absolute paths', () => {
    expect(() => resolveUnder(root, '/etc/passwd')).toThrow(/absolute/i);
  });
});

describe('assertSafeKey', () => {
  it('accepts nested project keys', () => {
    expect(() => assertSafeKey('_p/abc-123/script')).not.toThrow();
  });

  it('rejects ".." segments', () => {
    expect(() => assertSafeKey('_p/../secret')).toThrow();
  });

  it('rejects leading slash', () => {
    expect(() => assertSafeKey('/etc/passwd')).toThrow();
  });

  it('rejects empty string', () => {
    expect(() => assertSafeKey('')).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- paths`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `server/src/lib/paths.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import * as path from 'node:path';
import { storageKeySchema } from '@moyin/shared-types';

/**
 * Resolve `relative` under `root` and throw if the result escapes `root`.
 * Always returns an absolute, normalized path.
 */
export function resolveUnder(root: string, relative: string): string {
  if (path.isAbsolute(relative)) {
    throw new Error(`refuse to resolve absolute path: ${relative}`);
  }
  const absoluteRoot = path.resolve(root);
  const resolved = path.resolve(absoluteRoot, relative);
  const rel = path.relative(absoluteRoot, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`path escapes root (outside ${absoluteRoot}): ${relative}`);
  }
  return resolved;
}

/** Validate a storage key (used for routes). Delegates to the shared zod schema. */
export function assertSafeKey(key: string): void {
  storageKeySchema.parse(key);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npm test -- paths`
Expected: PASS — 8 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/lib/
git commit -m "feat(server): add path validation helpers with traversal tests"
```

---

### Task 1.2: Atomic file write helper

**Files:**
- Create: `server/src/lib/atomic-write.ts`
- Create: `server/src/lib/atomic-write.test.ts`

Writes a temp file then `rename`s it into place to avoid torn writes under concurrent access.

- [ ] **Step 1: Write the failing test**

```ts
// server/src/lib/atomic-write.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { atomicWriteFile } from './atomic-write';

describe('atomicWriteFile', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes content to a file', async () => {
    const target = path.join(tmpDir, 'out.json');
    await atomicWriteFile(target, '{"hello":"world"}');
    expect(fs.readFileSync(target, 'utf-8')).toBe('{"hello":"world"}');
  });

  it('creates parent directories if missing', async () => {
    const target = path.join(tmpDir, 'deep/nested/file.json');
    await atomicWriteFile(target, 'x');
    expect(fs.existsSync(target)).toBe(true);
  });

  it('overwrites existing file', async () => {
    const target = path.join(tmpDir, 'out.json');
    fs.writeFileSync(target, 'old');
    await atomicWriteFile(target, 'new');
    expect(fs.readFileSync(target, 'utf-8')).toBe('new');
  });

  it('leaves no temp files on success', async () => {
    const target = path.join(tmpDir, 'out.json');
    await atomicWriteFile(target, 'x');
    const siblings = fs.readdirSync(tmpDir);
    expect(siblings).toEqual(['out.json']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- atomic-write`
Expected: FAIL.

- [ ] **Step 3: Implement `server/src/lib/atomic-write.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Write `content` to `targetPath` atomically via temp file + rename.
 * Creates parent directories as needed.
 */
export async function atomicWriteFile(
  targetPath: string,
  content: string | Uint8Array,
): Promise<void> {
  const parent = path.dirname(targetPath);
  await fs.mkdir(parent, { recursive: true });

  const tmpName = `.${path.basename(targetPath)}.${randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(parent, tmpName);

  try {
    await fs.writeFile(tmpPath, content);
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npm test -- atomic-write`
Expected: PASS — 4 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/lib/atomic-write.ts server/src/lib/atomic-write.test.ts
git commit -m "feat(server): add atomic file write helper"
```

---

### Task 1.3: Basic Auth plugin

**Files:**
- Create: `server/src/plugins/auth.ts`
- Create: `server/src/plugins/auth.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// server/src/plugins/auth.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { basicAuthPlugin } from './auth';

describe('basicAuthPlugin', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify();
    await app.register(basicAuthPlugin, { password: 'secret' });
    app.get('/ping', async () => ({ ok: true }));
    await app.ready();
  });

  it('rejects missing Authorization header with 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/ping' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(/Basic/i);
  });

  it('rejects wrong password with 401', async () => {
    const wrong = Buffer.from(':wrong').toString('base64');
    const res = await app.inject({
      method: 'GET',
      url: '/ping',
      headers: { authorization: `Basic ${wrong}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('accepts correct password', async () => {
    const good = Buffer.from(':secret').toString('base64');
    const res = await app.inject({
      method: 'GET',
      url: '/ping',
      headers: { authorization: `Basic ${good}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('accepts any username, only password matters', async () => {
    const good = Buffer.from('anyuser:secret').toString('base64');
    const res = await app.inject({
      method: 'GET',
      url: '/ping',
      headers: { authorization: `Basic ${good}` },
    });
    expect(res.statusCode).toBe(200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- auth`
Expected: FAIL.

- [ ] **Step 3: Implement `server/src/plugins/auth.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { timingSafeEqual } from 'node:crypto';

interface Options {
  password: string;
  realm?: string;
}

function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

const plugin: FastifyPluginAsync<Options> = async (app, opts) => {
  const realm = opts.realm ?? 'moyin';

  app.addHook('onRequest', async (req, reply) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Basic ')) {
      reply.header('WWW-Authenticate', `Basic realm="${realm}"`);
      reply.code(401).send({ error: 'Unauthorized' });
      return;
    }

    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colonIdx = decoded.indexOf(':');
    const password = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;

    if (!safeEqual(password, opts.password)) {
      reply.header('WWW-Authenticate', `Basic realm="${realm}"`);
      reply.code(401).send({ error: 'Unauthorized' });
      return;
    }
  });
};

export const basicAuthPlugin = fp(plugin, { name: 'basic-auth' });
```

- [ ] **Step 4: Add `fastify-plugin` to server deps**

Run: `cd server && npm install fastify-plugin`

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && npm test -- auth`
Expected: PASS — 4 tests.

- [ ] **Step 6: Commit**

```bash
git add server/src/plugins/auth.ts server/src/plugins/auth.test.ts server/package.json ../package-lock.json
git commit -m "feat(server): add Basic Auth plugin with timing-safe comparison"
```

---

### Task 1.4: Storage routes — single-key CRUD

**Files:**
- Create: `server/src/routes/storage.ts`
- Create: `server/src/routes/storage.test.ts`

Maps `file-storage-get/set/remove/exists` IPC handlers to HTTP.

- [ ] **Step 1: Write the failing test**

```ts
// server/src/routes/storage.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { storageRoutes } from './storage';

describe('storageRoutes', () => {
  let app: FastifyInstance;
  let dataDir: string;

  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-test-'));
    app = Fastify();
    await app.register(storageRoutes, { dataDir });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('GET returns 404 for missing key', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(res.statusCode).toBe(404);
  });

  it('PUT then GET round-trips content', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/storage/foo',
      payload: '{"hello":"world"}',
      headers: { 'content-type': 'application/json' },
    });
    expect(put.statusCode).toBe(204);

    const get = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(get.statusCode).toBe(200);
    expect(get.body).toBe('{"hello":"world"}');
  });

  it('PUT creates nested directories for "_p/proj/script" keys', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/storage/_p%2Fabc%2Fscript',
      payload: 'x',
    });
    expect(put.statusCode).toBe(204);
    expect(fs.existsSync(path.join(dataDir, '_p/abc/script.json'))).toBe(true);
  });

  it('HEAD returns 200 when key exists, 404 when not', async () => {
    await app.inject({ method: 'PUT', url: '/api/storage/foo', payload: 'x' });
    const head1 = await app.inject({ method: 'HEAD', url: '/api/storage/foo' });
    expect(head1.statusCode).toBe(200);
    const head2 = await app.inject({ method: 'HEAD', url: '/api/storage/missing' });
    expect(head2.statusCode).toBe(404);
  });

  it('DELETE removes the file', async () => {
    await app.inject({ method: 'PUT', url: '/api/storage/foo', payload: 'x' });
    const del = await app.inject({ method: 'DELETE', url: '/api/storage/foo' });
    expect(del.statusCode).toBe(204);
    const get = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(get.statusCode).toBe(404);
  });

  it('DELETE is idempotent on missing key', async () => {
    const del = await app.inject({ method: 'DELETE', url: '/api/storage/missing' });
    expect(del.statusCode).toBe(204);
  });

  it('rejects traversal keys with 400', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/storage/' + encodeURIComponent('../etc'),
    });
    expect(res.statusCode).toBe(400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- storage`
Expected: FAIL.

- [ ] **Step 3: Implement `server/src/routes/storage.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { assertSafeKey, resolveUnder } from '../lib/paths.js';
import { atomicWriteFile } from '../lib/atomic-write.js';

interface Options {
  dataDir: string;
}

function keyToFile(dataDir: string, key: string): string {
  return resolveUnder(dataDir, `${key}.json`);
}

async function fileExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true; } catch { return false; }
}

export const storageRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const { dataDir } = opts;

  // Parse PUT body as raw text/JSON string
  app.addContentTypeParser(
    ['application/json', 'text/plain'],
    { parseAs: 'string' },
    (_req, body, done) => done(null, body),
  );

  app.get<{ Params: { key: string } }>('/api/storage/:key', async (req, reply) => {
    try {
      assertSafeKey(req.params.key);
    } catch (e) {
      reply.code(400).send({ error: String(e) });
      return;
    }
    const p = keyToFile(dataDir, req.params.key);
    if (!(await fileExists(p))) {
      reply.code(404).send();
      return;
    }
    const data = await fs.readFile(p, 'utf-8');
    reply.type('application/json').send(data);
  });

  app.head<{ Params: { key: string } }>('/api/storage/:key', async (req, reply) => {
    try { assertSafeKey(req.params.key); } catch { reply.code(400).send(); return; }
    const p = keyToFile(dataDir, req.params.key);
    reply.code((await fileExists(p)) ? 200 : 404).send();
  });

  app.put<{ Params: { key: string }; Body: string }>(
    '/api/storage/:key',
    async (req, reply) => {
      try { assertSafeKey(req.params.key); }
      catch (e) { reply.code(400).send({ error: String(e) }); return; }
      const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      const p = keyToFile(dataDir, req.params.key);
      await atomicWriteFile(p, body);
      reply.code(204).send();
    },
  );

  app.delete<{ Params: { key: string } }>('/api/storage/:key', async (req, reply) => {
    try { assertSafeKey(req.params.key); }
    catch (e) { reply.code(400).send({ error: String(e) }); return; }
    const p = keyToFile(dataDir, req.params.key);
    await fs.unlink(p).catch(() => {});
    reply.code(204).send();
  });
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npm test -- storage`
Expected: PASS — 7 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/
git commit -m "feat(server): add storage CRUD routes (get/head/put/delete)"
```

---

### Task 1.5: Storage list routes

**Files:**
- Modify: `server/src/routes/storage.ts` (add list, list-dirs, remove-dir)
- Modify: `server/src/routes/storage.test.ts` (add tests)

- [ ] **Step 1: Append tests to existing file**

Add to `server/src/routes/storage.test.ts` inside the same `describe` block:

```ts
  describe('list endpoints', () => {
    it('GET /_list returns keys under prefix', async () => {
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fabc%2Fscript', payload: 'x' });
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fabc%2Fdirector', payload: 'y' });
      const res = await app.inject({ method: 'GET', url: '/api/storage/_list?prefix=_p/abc' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body) as { keys: string[] };
      expect(body.keys.sort()).toEqual(['_p/abc/director', '_p/abc/script']);
    });

    it('GET /_dirs returns subdirectories under prefix', async () => {
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fproj1%2Fscript', payload: 'x' });
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fproj2%2Fscript', payload: 'x' });
      const res = await app.inject({ method: 'GET', url: '/api/storage/_dirs?prefix=_p' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body) as { dirs: string[] };
      expect(body.dirs.sort()).toEqual(['proj1', 'proj2']);
    });

    it('DELETE /_dir removes a project directory', async () => {
      await app.inject({ method: 'PUT', url: '/api/storage/_p%2Fproj1%2Fscript', payload: 'x' });
      const del = await app.inject({ method: 'DELETE', url: '/api/storage/_dir/_p%2Fproj1' });
      expect(del.statusCode).toBe(204);
      const res = await app.inject({ method: 'GET', url: '/api/storage/_dirs?prefix=_p' });
      expect(JSON.parse(res.body).dirs).toEqual([]);
    });
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- storage`
Expected: FAIL on the 3 new tests.

- [ ] **Step 3: Implement list endpoints**

Append to `server/src/routes/storage.ts` inside the plugin function (before closing `};`):

```ts
  app.get<{ Querystring: { prefix?: string } }>(
    '/api/storage/_list',
    async (req, reply) => {
      const prefix = req.query.prefix ?? '';
      if (prefix) {
        try { assertSafeKey(prefix); }
        catch (e) { reply.code(400).send({ error: String(e) }); return; }
      }
      const dir = resolveUnder(dataDir, prefix);
      const keys: string[] = [];
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isFile() && e.name.endsWith('.json')) {
            const base = e.name.slice(0, -5);
            keys.push(prefix ? `${prefix}/${base}` : base);
          }
        }
      } catch { /* dir missing — empty list */ }
      reply.send({ keys });
    },
  );

  app.get<{ Querystring: { prefix?: string } }>(
    '/api/storage/_dirs',
    async (req, reply) => {
      const prefix = req.query.prefix ?? '';
      if (prefix) {
        try { assertSafeKey(prefix); }
        catch (e) { reply.code(400).send({ error: String(e) }); return; }
      }
      const dir = resolveUnder(dataDir, prefix);
      const dirs: string[] = [];
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isDirectory() && !e.name.startsWith('.') && e.name !== '_migrated') {
            dirs.push(e.name);
          }
        }
      } catch { /* dir missing */ }
      reply.send({ dirs });
    },
  );

  app.delete<{ Params: { prefix: string } }>(
    '/api/storage/_dir/:prefix',
    async (req, reply) => {
      try { assertSafeKey(req.params.prefix); }
      catch (e) { reply.code(400).send({ error: String(e) }); return; }
      const dir = resolveUnder(dataDir, req.params.prefix);
      await fs.rm(dir, { recursive: true, force: true });
      reply.code(204).send();
    },
  );
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npm test -- storage`
Expected: PASS — 10 tests total.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/storage.ts server/src/routes/storage.test.ts
git commit -m "feat(server): add storage list/list-dirs/remove-dir routes"
```

---

## Phase 2 — Server: Media

### Task 2.1: Media save route (`POST /api/media/:category`)

**Files:**
- Create: `server/src/routes/media.ts`
- Create: `server/src/routes/media.test.ts`
- Create: `server/src/lib/download.ts`
- Create: `server/src/lib/download.test.ts`

Ports `save-image` IPC handler from `electron/main.ts:819–854`.

- [ ] **Step 1: Write the failing test for the download helper**

```ts
// server/src/lib/download.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { parseDataUrl } from './download';

describe('parseDataUrl', () => {
  it('parses standard data URL', () => {
    const r = parseDataUrl('data:image/png;base64,iVBORw0KGgo=');
    expect(r).not.toBeNull();
    expect(r!.mimeType).toBe('image/png');
    expect(r!.buffer.length).toBeGreaterThan(0);
  });

  it('returns null for non-data URL', () => {
    expect(parseDataUrl('https://example.com/a.png')).toBeNull();
  });

  it('returns null for invalid base64', () => {
    const r = parseDataUrl('data:image/png;base64,');
    expect(r).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- download`
Expected: FAIL.

- [ ] **Step 3: Implement `server/src/lib/download.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
export function parseDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string } | null {
  const m = dataUrl.match(/^data:([^;,]+)?(?:;[^,]*)?;base64,(.+)$/s);
  if (!m) return null;
  const mimeType = m[1] || 'application/octet-stream';
  const buffer = Buffer.from(m[2], 'base64');
  if (buffer.length === 0) return null;
  return { buffer, mimeType };
}

export async function downloadToBuffer(url: string, timeoutMs = 45000): Promise<Buffer> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`download failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(t);
  }
}

export function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('jpeg')) return 'jpg';
  if (m.includes('gif')) return 'gif';
  if (m.includes('webp')) return 'webp';
  if (m.includes('svg')) return 'svg';
  if (m.includes('bmp')) return 'bmp';
  if (m.includes('avif')) return 'avif';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  return 'png';
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npm test -- download`
Expected: PASS.

- [ ] **Step 5: Write the failing test for media save route**

Create `server/src/routes/media.test.ts`:

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { mediaRoutes } from './media';

describe('mediaRoutes — save', () => {
  let app: FastifyInstance;
  let mediaDir: string;

  beforeEach(async () => {
    mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-test-'));
    app = Fastify();
    await app.register(mediaRoutes, { mediaDir });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(mediaDir, { recursive: true, force: true });
  });

  it('saves a data URL image and returns local-image:// path', async () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const res = await app.inject({
      method: 'POST',
      url: '/api/media/characters',
      payload: { url: dataUrl, filename: 'test.png' },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { success: boolean; localPath: string };
    expect(body.success).toBe(true);
    expect(body.localPath).toMatch(/^local-image:\/\/characters\/.+\.png$/);

    const saved = body.localPath.replace('local-image://', '');
    expect(fs.existsSync(path.join(mediaDir, saved))).toBe(true);
  });

  it('rejects invalid category with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/media/..%2Fescape',
      payload: { url: 'data:image/png;base64,iVBORw0KGgo=', filename: 'x.png' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects empty data URL with 500', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/media/characters',
      payload: { url: 'data:image/png;base64,', filename: 'x.png' },
    });
    expect(res.statusCode).toBe(500);
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `cd server && npm test -- media`
Expected: FAIL.

- [ ] **Step 7: Implement `server/src/routes/media.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  mediaCategorySchema,
  saveMediaRequestSchema,
} from '@moyin/shared-types';
import { resolveUnder } from '../lib/paths.js';
import { parseDataUrl, downloadToBuffer, extFromMime } from '../lib/download.js';

interface Options {
  mediaDir: string;
}

export const mediaRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const { mediaDir } = opts;

  app.post<{ Params: { category: string }; Body: unknown }>(
    '/api/media/:category',
    async (req, reply) => {
      const parsedCat = mediaCategorySchema.safeParse(req.params.category);
      if (!parsedCat.success) {
        reply.code(400).send({ success: false, error: 'invalid category' });
        return;
      }
      const parsedBody = saveMediaRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        reply.code(400).send({ success: false, error: 'invalid body' });
        return;
      }
      const { url, filename } = parsedBody.data;
      const category = parsedCat.data;

      try {
        let buffer: Buffer;
        let mime = 'image/png';
        const parsedData = parseDataUrl(url);
        if (parsedData) {
          buffer = parsedData.buffer;
          mime = parsedData.mimeType;
        } else if (/^https?:\/\//i.test(url)) {
          buffer = await downloadToBuffer(url);
          // Guess mime from extension fallback
          const ext = path.extname(filename).toLowerCase().replace('.', '');
          if (ext) mime = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
        } else {
          reply.code(400).send({ success: false, error: 'unsupported url scheme' });
          return;
        }

        if (buffer.length === 0) {
          reply.code(500).send({ success: false, error: 'empty content' });
          return;
        }

        const ext = path.extname(filename) || `.${extFromMime(mime)}`;
        const safeName = `${Date.now()}_${randomBytes(3).toString('hex')}${ext}`;
        const destDir = resolveUnder(mediaDir, category);
        await fs.mkdir(destDir, { recursive: true });
        await fs.writeFile(path.join(destDir, safeName), buffer);

        reply.send({ success: true, localPath: `local-image://${category}/${safeName}` });
      } catch (err) {
        reply.code(500).send({ success: false, error: String(err) });
      }
    },
  );
};
```

- [ ] **Step 8: Run test to verify it passes**

Run: `cd server && npm test -- media`
Expected: PASS — 3 tests.

- [ ] **Step 9: Commit**

```bash
git add server/src/routes/media.ts server/src/routes/media.test.ts server/src/lib/download.ts server/src/lib/download.test.ts
git commit -m "feat(server): add media save route with data URL and HTTP download"
```

---

### Task 2.2: Media serve, delete, and read-base64 routes

**Files:**
- Modify: `server/src/routes/media.ts` (add GET /media/:cat/:file, DELETE, POST /read-base64)
- Modify: `server/src/routes/media.test.ts` (add tests)
- Create: `server/src/lib/local-url.ts` — helper to parse `local-image://cat/file`
- Create: `server/src/lib/local-url.test.ts`

- [ ] **Step 1: Write failing tests for URL parser**

```ts
// server/src/lib/local-url.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect } from 'vitest';
import { parseLocalImageUrl } from './local-url';

describe('parseLocalImageUrl', () => {
  it('parses local-image://cat/file.png', () => {
    expect(parseLocalImageUrl('local-image://characters/abc.png')).toEqual({
      category: 'characters', filename: 'abc.png',
    });
  });

  it('decodes URL-encoded filenames', () => {
    expect(parseLocalImageUrl('local-image://cat/a%20b.png')).toEqual({
      category: 'cat', filename: 'a b.png',
    });
  });

  it('rejects paths with traversal', () => {
    expect(parseLocalImageUrl('local-image://..//etc/passwd')).toBeNull();
  });

  it('returns null for non-local-image URLs', () => {
    expect(parseLocalImageUrl('https://example.com/a.png')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- local-url`
Expected: FAIL.

- [ ] **Step 3: Implement `server/src/lib/local-url.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { mediaCategorySchema, mediaFilenameSchema } from '@moyin/shared-types';

export function parseLocalImageUrl(url: string): { category: string; filename: string } | null {
  const m = url.match(/^local-image:\/\/([^/]+)\/(.+)$/);
  if (!m) return null;
  const category = m[1];
  let filename: string;
  try { filename = decodeURIComponent(m[2]); } catch { return null; }
  if (!mediaCategorySchema.safeParse(category).success) return null;
  if (!mediaFilenameSchema.safeParse(filename).success) return null;
  return { category, filename };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npm test -- local-url`
Expected: PASS.

- [ ] **Step 5: Write failing tests for serve/delete/read-base64**

Append to `server/src/routes/media.test.ts` (inside the same `describe` block or a new sibling `describe`):

```ts
describe('mediaRoutes — serve/delete/read-base64', () => {
  let app: FastifyInstance;
  let mediaDir: string;

  beforeEach(async () => {
    mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-srv-'));
    fs.mkdirSync(path.join(mediaDir, 'cat'));
    fs.writeFileSync(path.join(mediaDir, 'cat', 'file.png'), Buffer.from([1,2,3,4]));
    app = Fastify();
    await app.register(mediaRoutes, { mediaDir });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(mediaDir, { recursive: true, force: true });
  });

  it('GET /media/:cat/:file returns bytes with correct content-type', async () => {
    const res = await app.inject({ method: 'GET', url: '/media/cat/file.png' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.rawPayload).toEqual(Buffer.from([1,2,3,4]));
  });

  it('GET returns 404 for missing file', async () => {
    const res = await app.inject({ method: 'GET', url: '/media/cat/nope.png' });
    expect(res.statusCode).toBe(404);
  });

  it('GET rejects bad category', async () => {
    const res = await app.inject({ method: 'GET', url: '/media/..%2F/file.png' });
    expect(res.statusCode).toBe(400);
  });

  it('DELETE removes a media file', async () => {
    const del = await app.inject({ method: 'DELETE', url: '/api/media/cat/file.png' });
    expect(del.statusCode).toBe(204);
    const get = await app.inject({ method: 'GET', url: '/media/cat/file.png' });
    expect(get.statusCode).toBe(404);
  });

  it('POST /api/media/read-base64 returns base64 for local-image:// URL', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/media/read-base64',
      payload: { localPath: 'local-image://cat/file.png' },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { success: boolean; base64: string; mimeType: string };
    expect(body.success).toBe(true);
    expect(body.mimeType).toBe('image/png');
    expect(body.base64).toMatch(/^data:image\/png;base64,/);
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `cd server && npm test -- media`
Expected: New tests FAIL.

- [ ] **Step 7: Add routes to `server/src/routes/media.ts`**

Append (inside the same plugin function):

```ts
  const mimeByExt: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
  };

  app.get<{ Params: { category: string; filename: string } }>(
    '/media/:category/:filename',
    async (req, reply) => {
      const catOk = mediaCategorySchema.safeParse(req.params.category);
      const fnOk = mediaFilenameSchema.safeParse(decodeURIComponent(req.params.filename));
      if (!catOk.success || !fnOk.success) { reply.code(400).send(); return; }
      const p = resolveUnder(mediaDir, path.join(catOk.data, fnOk.data));
      try {
        const data = await fs.readFile(p);
        const ext = path.extname(fnOk.data).toLowerCase();
        reply.type(mimeByExt[ext] ?? 'application/octet-stream').send(data);
      } catch {
        reply.code(404).send();
      }
    },
  );

  app.delete<{ Params: { category: string; filename: string } }>(
    '/api/media/:category/:filename',
    async (req, reply) => {
      const catOk = mediaCategorySchema.safeParse(req.params.category);
      const fnOk = mediaFilenameSchema.safeParse(decodeURIComponent(req.params.filename));
      if (!catOk.success || !fnOk.success) { reply.code(400).send(); return; }
      const p = resolveUnder(mediaDir, path.join(catOk.data, fnOk.data));
      await fs.unlink(p).catch(() => {});
      reply.code(204).send();
    },
  );

  app.post<{ Body: unknown }>('/api/media/read-base64', async (req, reply) => {
    const parsed = readBase64RequestSchema.safeParse(req.body);
    if (!parsed.success) { reply.code(400).send({ success: false, error: 'invalid body' }); return; }
    const loc = parseLocalImageUrl(parsed.data.localPath);
    if (!loc) { reply.code(400).send({ success: false, error: 'invalid localPath' }); return; }
    const p = resolveUnder(mediaDir, path.join(loc.category, loc.filename));
    try {
      const data = await fs.readFile(p);
      const ext = path.extname(loc.filename).toLowerCase();
      const mime = mimeByExt[ext] ?? 'image/png';
      reply.send({
        success: true,
        base64: `data:${mime};base64,${data.toString('base64')}`,
        mimeType: mime,
        size: data.length,
      });
    } catch (err) {
      reply.send({ success: false, error: String(err) });
    }
  });
```

Also add at the top of the file:

```ts
import { mediaFilenameSchema, readBase64RequestSchema } from '@moyin/shared-types';
import { parseLocalImageUrl } from '../lib/local-url.js';
```

- [ ] **Step 8: Run test to verify it passes**

Run: `cd server && npm test -- media`
Expected: PASS — 8 tests.

- [ ] **Step 9: Commit**

```bash
git add server/src/routes/media.ts server/src/routes/media.test.ts server/src/lib/local-url.ts server/src/lib/local-url.test.ts
git commit -m "feat(server): add media serve/delete/read-base64 routes"
```

---

## Phase 3 — Server: External APIs

### Task 3.1: Generic proxy route with allowlist

**Files:**
- Create: `server/src/routes/proxy.ts`
- Create: `server/src/routes/proxy.test.ts`

Replaces `corsFetch` dev-server middleware and Electron's direct `fetch` for external API calls.

- [ ] **Step 1: Write the failing test**

```ts
// server/src/routes/proxy.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { proxyRoutes } from './proxy';

describe('proxyRoutes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify();
    await app.register(proxyRoutes, {
      allowedHosts: ['api.allowed.example'],
    });
    await app.ready();

    vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      return new Response(JSON.stringify({ url: String(url), method: init?.method ?? 'GET' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
  });

  it('forwards GET to allowed host', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'https://api.allowed.example/v1/x', method: 'GET' },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { url: string };
    expect(body.url).toBe('https://api.allowed.example/v1/x');
  });

  it('rejects host not in allowlist with 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'https://evil.example/x' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('rejects invalid URL with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'not-a-url' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('with no allowlist configured, allows any https host', async () => {
    const open = Fastify();
    await open.register(proxyRoutes, { allowedHosts: undefined });
    await open.ready();
    const res = await open.inject({
      method: 'POST',
      url: '/api/proxy',
      payload: { url: 'https://anything.example/x' },
    });
    expect(res.statusCode).toBe(200);
    await open.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- proxy`
Expected: FAIL.

- [ ] **Step 3: Implement `server/src/routes/proxy.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import { proxyRequestSchema } from '@moyin/shared-types';

interface Options {
  allowedHosts?: string[];
}

export const proxyRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const allowlist = opts.allowedHosts;

  app.post<{ Body: unknown }>('/api/proxy', async (req, reply) => {
    const parsed = proxyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ error: 'invalid request', detail: parsed.error.issues });
      return;
    }
    const { url, method, headers, body, bodyEncoding } = parsed.data;

    let target: URL;
    try { target = new URL(url); } catch { reply.code(400).send({ error: 'invalid url' }); return; }
    if (target.protocol !== 'https:' && target.protocol !== 'http:') {
      reply.code(400).send({ error: 'unsupported protocol' }); return;
    }

    if (allowlist && allowlist.length > 0) {
      if (!allowlist.includes(target.hostname)) {
        reply.code(403).send({ error: 'host not in allowlist' });
        return;
      }
    }

    const init: RequestInit = {
      method,
      headers,
      body: body
        ? (bodyEncoding === 'base64' ? Buffer.from(body, 'base64') : body)
        : undefined,
    };

    try {
      const upstream = await fetch(target.toString(), init);
      const buf = Buffer.from(await upstream.arrayBuffer());
      const ct = upstream.headers.get('content-type');
      if (ct) reply.header('content-type', ct);
      reply.code(upstream.status).send(buf);
    } catch (err) {
      reply.code(502).send({ error: 'upstream failed', detail: String(err) });
    }
  });
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npm test -- proxy`
Expected: PASS — 4 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/proxy.ts server/src/routes/proxy.test.ts
git commit -m "feat(server): add generic proxy route with host allowlist"
```

---

### Task 3.2: Image-host upload route

**Files:**
- Create: `server/src/routes/image-host.ts`

Port from `electron/main.ts:700–815`. This is substantial; we port the core logic verbatim.

- [ ] **Step 1: Create the route (no test for this one — direct port of existing logic)**

**Rationale:** The original Electron handler is ~115 lines of external API integration with no tests. Adding full test coverage is out-of-scope; the port is mechanical and will be smoke-tested end-to-end in Phase 9.

```ts
// server/src/routes/image-host.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { FastifyPluginAsync } from 'fastify';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { imageHostUploadRequestSchema } from '@moyin/shared-types';
import { parseDataUrl, downloadToBuffer, extFromMime } from '../lib/download.js';
import { parseLocalImageUrl } from '../lib/local-url.js';
import { resolveUnder } from '../lib/paths.js';

interface Options {
  mediaDir: string;
}

export const imageHostRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const { mediaDir } = opts;

  app.post<{ Body: unknown }>('/api/image-host/upload', async (req, reply) => {
    const parsed = imageHostUploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ success: false, error: 'invalid body' });
      return;
    }
    const { provider, apiKey, imageData, options } = parsed.data;

    try {
      // Read image source into Buffer
      let buffer: Buffer;
      let mimeType = 'image/png';
      const dataUrl = parseDataUrl(imageData);
      if (dataUrl) {
        buffer = dataUrl.buffer;
        mimeType = dataUrl.mimeType;
      } else if (/^https?:\/\//i.test(imageData)) {
        buffer = await downloadToBuffer(imageData);
      } else {
        const loc = parseLocalImageUrl(imageData);
        if (!loc) { reply.code(400).send({ success: false, error: 'unsupported image source' }); return; }
        buffer = await fs.readFile(resolveUnder(mediaDir, path.join(loc.category, loc.filename)));
      }

      const uploadUrl = resolveUploadUrl(provider);
      if (!uploadUrl) { reply.send({ success: false, error: '图床上传地址未配置' }); return; }

      const fieldName = provider.imageField || 'image';
      const nameField = provider.nameField || 'name';
      const payloadType = provider.imagePayloadType || 'base64';

      const formData = new FormData();
      for (const [k, v] of Object.entries(provider.staticFormFields || {})) formData.append(k, v);
      if (provider.apiKeyFormField && apiKey) formData.append(provider.apiKeyFormField, apiKey);

      if (payloadType === 'file') {
        const filename = options?.name && /\.[a-z0-9]{2,8}$/i.test(options.name)
          ? options.name
          : `${options?.name || 'upload'}.${extFromMime(mimeType)}`;
        formData.append(fieldName, new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
      } else {
        formData.append(fieldName, buffer.toString('base64'));
      }
      if (options?.name) formData.append(nameField, options.name);

      const url = new URL(uploadUrl);
      if (provider.apiKeyParam && apiKey) url.searchParams.set(provider.apiKeyParam, apiKey);
      if (provider.expirationParam && options?.expiration) {
        url.searchParams.set(provider.expirationParam, String(options.expiration));
      }

      const headers: Record<string, string> = { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8' };
      if (provider.apiKeyHeader && apiKey) headers[provider.apiKeyHeader] = apiKey;

      const res = await fetch(url.toString(), { method: 'POST', headers, body: formData });
      const text = await res.text();
      let data: unknown = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }

      if (!res.ok) {
        const msg = getByPath(data, 'error.message') ?? getByPath(data, 'message') ?? text ?? `${res.status}`;
        reply.send({ success: false, error: typeof msg === 'string' ? msg : String(msg) });
        return;
      }

      const urlField = getByPath(data, provider.responseUrlField || 'url');
      const deleteField = getByPath(data, provider.responseDeleteUrlField || 'delete_url');
      const extracted = text.match(/https?:\/\/[^\s"'<>]+/i)?.[0];

      if (urlField) {
        reply.send({
          success: true,
          url: typeof urlField === 'string' ? urlField : String(urlField),
          deleteUrl: deleteField != null ? String(deleteField) : undefined,
        });
        return;
      }
      if (extracted) { reply.send({ success: true, url: extracted }); return; }
      reply.send({ success: false, error: `图床 ${provider.name} 上传成功但未返回 URL` });
    } catch (err) {
      reply.send({ success: false, error: String(err) });
    }
  });
};

function resolveUploadUrl(p: { baseUrl?: string; uploadPath?: string }): string {
  const up = (p.uploadPath || '').trim();
  if (/^https?:\/\//i.test(up)) return up;
  const base = (p.baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  if (!up) return base;
  return `${base}${up.startsWith('/') ? up : '/' + up}`;
}

function getByPath(obj: unknown, p?: string): unknown {
  if (!p || typeof obj !== 'object' || obj === null) return undefined;
  return p.split('.').reduce<unknown>((acc, k) => {
    if (typeof acc !== 'object' || acc === null) return undefined;
    return (acc as Record<string, unknown>)[k];
  }, obj);
}
```

- [ ] **Step 2: Smoke verify compilation**

Run: `cd server && npm run build`
Expected: Compiles without errors. (If errors, fix imports.)

- [ ] **Step 3: Commit**

```bash
git add server/src/routes/image-host.ts
git commit -m "feat(server): port image-host upload handler from Electron main"
```

---

## Phase 4 — Server: Entry & Static Serve

### Task 4.1: Wire all routes into Fastify app

**Files:**
- Modify: `server/src/index.ts`
- Create: `server/src/app.ts`
- Create: `server/src/app.test.ts`

- [ ] **Step 1: Write the failing integration test**

```ts
// server/src/app.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { buildApp } from './app';
import type { ServerConfig } from './config';

describe('buildApp — end-to-end', () => {
  let cfg: ServerConfig;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyin-'));
    cfg = { password: 'pw', port: 0, dataDir: path.join(dir, 'projects'), };
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
    (cfg as ServerConfig & { mediaDir: string }).dataDir = path.join(dir, 'projects');
    (cfg as any).mediaDir = path.join(dir, 'media');
  });

  it('rejects unauthenticated requests to /api/*', async () => {
    const app = await buildApp(cfg);
    const res = await app.inject({ method: 'GET', url: '/api/storage/foo' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('accepts authenticated storage round-trip', async () => {
    const app = await buildApp(cfg);
    const auth = 'Basic ' + Buffer.from(':pw').toString('base64');
    const put = await app.inject({
      method: 'PUT', url: '/api/storage/foo',
      payload: '{"a":1}', headers: { authorization: auth },
    });
    expect(put.statusCode).toBe(204);
    const get = await app.inject({
      method: 'GET', url: '/api/storage/foo',
      headers: { authorization: auth },
    });
    expect(get.statusCode).toBe(200);
    expect(get.body).toBe('{"a":1}');
    await app.close();
  });

  it('rejects unauthenticated /media/* requests', async () => {
    const app = await buildApp(cfg);
    const res = await app.inject({ method: 'GET', url: '/media/cat/file.png' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npm test -- app`
Expected: FAIL.

- [ ] **Step 3: Create `server/src/app.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { basicAuthPlugin } from './plugins/auth.js';
import { storageRoutes } from './routes/storage.js';
import { mediaRoutes } from './routes/media.js';
import { proxyRoutes } from './routes/proxy.js';
import { imageHostRoutes } from './routes/image-host.js';
import type { ServerConfig } from './config.js';

export interface AppConfig extends ServerConfig {
  mediaDir: string;
}

export async function buildApp(cfg: AppConfig): Promise<FastifyInstance> {
  const app = Fastify({ bodyLimit: 50 * 1024 * 1024 /* 50MB */ });

  await app.register(basicAuthPlugin, { password: cfg.password });
  await app.register(storageRoutes, { dataDir: cfg.dataDir });
  await app.register(mediaRoutes, { mediaDir: cfg.mediaDir });
  await app.register(proxyRoutes, { allowedHosts: cfg.allowedProxyHosts });
  await app.register(imageHostRoutes, { mediaDir: cfg.mediaDir });

  // Health check bypasses auth? No — keep everything auth'd for simplicity.
  app.get('/api/health', async () => ({ ok: true }));

  return app;
}
```

- [ ] **Step 4: Adjust the test to match the config shape**

Replace the `beforeEach` in `app.test.ts` with:

```ts
  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyin-'));
    cfg = {
      password: 'pw',
      port: 0,
      dataDir: path.join(dir, 'projects'),
      mediaDir: path.join(dir, 'media'),
    };
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    fs.mkdirSync(cfg.mediaDir, { recursive: true });
  });
```

And change `cfg`'s type to `AppConfig`:

```ts
import { buildApp, AppConfig } from './app';
// ...
let cfg: AppConfig;
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && npm test -- app`
Expected: PASS — 3 tests.

- [ ] **Step 6: Commit**

```bash
git add server/src/app.ts server/src/app.test.ts
git commit -m "feat(server): wire routes into unified Fastify app"
```

---

### Task 4.2: Static frontend serve + main entry

**Files:**
- Modify: `server/src/app.ts` (register @fastify/static when staticDir configured)
- Modify: `server/src/index.ts`

- [ ] **Step 1: Update `server/src/app.ts` — add static serve**

Insert before `return app;` in `buildApp`:

```ts
  if (cfg.staticDir) {
    const fastifyStatic = (await import('@fastify/static')).default;
    await app.register(fastifyStatic, {
      root: cfg.staticDir,
      prefix: '/',
      // Serve index.html for SPA routes that don't match static files
      wildcard: false,
    });
    // SPA fallback: any GET that isn't /api/* or /media/* falls through to index.html
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/media/')) {
        reply.code(404).send({ error: 'not found' });
        return;
      }
      reply.sendFile('index.html');
    });
  }
```

Also expand `AppConfig` to inherit `staticDir`:

```ts
// AppConfig already extends ServerConfig which already has staticDir — confirm
```

- [ ] **Step 2: Write `server/src/index.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import * as path from 'node:path';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';

async function main() {
  const cfg = loadConfig(process.env);
  const mediaDir = process.env.MOYIN_MEDIA_DIR
    ?? path.join(path.dirname(cfg.dataDir), 'media');

  const app = await buildApp({ ...cfg, mediaDir });

  const address = await app.listen({ port: cfg.port, host: '0.0.0.0' });
  app.log.info(`Moyin server listening on ${address}`);

  const shutdown = async (sig: string) => {
    app.log.info(`Received ${sig}, shutting down…`);
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
```

- [ ] **Step 3: Verify build**

Run: `cd server && npm run build`
Expected: Compiles. If `@fastify/static` types complain, run `npm install` first.

- [ ] **Step 4: Commit**

```bash
git add server/src/app.ts server/src/index.ts
git commit -m "feat(server): add static SPA serving and graceful shutdown"
```

---

## Phase 5 — Frontend Adapters

### Task 5.1: Mode detection and runtime env exposure

**Files:**
- Create: `src/lib/runtime-mode.ts`
- Create: `src/lib/runtime-mode.test.ts` (vitest standalone)

- [ ] **Step 1: Set up root vitest**

The existing root `package.json` has no vitest. Add it:

```json
  "devDependencies": {
    ...existing...
    "vitest": "^2.1.0",
    "jsdom": "^25.0.0"
  }
```

Run: `npm install`

Create `vitest.config.ts` at repo root:

```ts
import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
```

Add root-level test script in `package.json`:

```json
    "test": "vitest run",
    "test:watch": "vitest"
```

- [ ] **Step 2: Write the failing test**

```ts
// src/lib/runtime-mode.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach } from 'vitest';
import { detectMode } from './runtime-mode';

describe('detectMode', () => {
  beforeEach(() => {
    delete (window as any).fileStorage;
    delete (window as any).imageStorage;
    delete (window as any).ipcRenderer;
    delete (import.meta as any).env?.VITE_STORAGE_BACKEND;
  });

  it('returns "electron" when window.fileStorage is present', () => {
    (window as any).fileStorage = {};
    expect(detectMode()).toBe('electron');
  });

  it('returns "web" when VITE_STORAGE_BACKEND=web', () => {
    (import.meta as any).env = { ...(import.meta as any).env, VITE_STORAGE_BACKEND: 'web' };
    expect(detectMode()).toBe('web');
  });

  it('returns "browser-only" as default fallback', () => {
    expect(detectMode()).toBe('browser-only');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- runtime-mode`
Expected: FAIL.

- [ ] **Step 4: Implement `src/lib/runtime-mode.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
export type RuntimeMode = 'electron' | 'web' | 'browser-only';

export function detectMode(): RuntimeMode {
  if (typeof window !== 'undefined' && (window as any).fileStorage) {
    return 'electron';
  }
  const flag = (import.meta as any).env?.VITE_STORAGE_BACKEND;
  if (flag === 'web') return 'web';
  return 'browser-only';
}

/** Base URL for the server API. Empty = same-origin. */
export function getApiBase(): string {
  const env = (import.meta as any).env?.VITE_API_BASE;
  return typeof env === 'string' ? env : '';
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- runtime-mode`
Expected: PASS — 3 tests.

- [ ] **Step 6: Commit**

```bash
git add src/lib/runtime-mode.ts src/lib/runtime-mode.test.ts vitest.config.ts package.json package-lock.json
git commit -m "feat(web): add runtime mode detection and vitest root config"
```

---

### Task 5.2: Auth session storage + apiFetch wrapper

**Files:**
- Create: `src/lib/api-fetch.ts`
- Create: `src/lib/api-fetch.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/api-fetch.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { apiFetch, setAuth, getAuth, clearAuth } from './api-fetch';

describe('apiFetch', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('adds Authorization header when auth is set', async () => {
    setAuth('secret');
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await apiFetch('/api/x');
    expect(fetchMock).toHaveBeenCalled();
    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toMatch(/^Basic /);
  });

  it('omits Authorization header when auth is not set', async () => {
    clearAuth();
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await apiFetch('/api/x');
    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBeNull();
  });

  it('persists auth to sessionStorage via setAuth', () => {
    setAuth('secret');
    expect(getAuth()).toBe('secret');
    expect(sessionStorage.getItem('moyin.auth')).toBeTruthy();
  });

  it('clears auth via clearAuth', () => {
    setAuth('secret');
    clearAuth();
    expect(getAuth()).toBeNull();
  });

  it('throws AuthError on 401', async () => {
    setAuth('secret');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
    await expect(apiFetch('/api/x')).rejects.toThrow(/unauthorized/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- api-fetch`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/api-fetch.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { getApiBase } from './runtime-mode';

const SESSION_KEY = 'moyin.auth';

export class AuthError extends Error {
  constructor(msg = 'unauthorized') { super(msg); this.name = 'AuthError'; }
}

/** Store password. Header is computed on each call so plaintext never leaves this file. */
export function setAuth(password: string): void {
  sessionStorage.setItem(SESSION_KEY, password);
}

export function getAuth(): string | null {
  return sessionStorage.getItem(SESSION_KEY);
}

export function clearAuth(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const base = getApiBase();
  const url = path.startsWith('http') ? path : `${base}${path}`;
  const headers = new Headers(init.headers);
  const pw = getAuth();
  if (pw) {
    headers.set('Authorization', 'Basic ' + btoa(':' + pw));
  }
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearAuth();
    throw new AuthError();
  }
  return res;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- api-fetch`
Expected: PASS — 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/api-fetch.ts src/lib/api-fetch.test.ts
git commit -m "feat(web): add apiFetch wrapper with Basic Auth session"
```

---

### Task 5.3: HTTP file-storage adapter

**Files:**
- Create: `src/lib/storage-backends/http-storage.ts`
- Create: `src/lib/storage-backends/http-storage.test.ts`
- Modify: `src/lib/indexed-db-storage.ts` (route by mode)

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/storage-backends/http-storage.test.ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHttpStorage } from './http-storage';

describe('httpStorage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.setItem('moyin.auth', 'pw');
  });

  it('getItem returns string on 200', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{"a":1}', { status: 200 }));
    const s = createHttpStorage();
    const v = await s.getItem('foo');
    expect(v).toBe('{"a":1}');
  });

  it('getItem returns null on 404', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    const s = createHttpStorage();
    expect(await s.getItem('foo')).toBeNull();
  });

  it('setItem sends PUT with key-encoded URL', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 204 }));
    const s = createHttpStorage();
    await s.setItem('_p/abc/script', '{"x":1}');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/storage/_p%2Fabc%2Fscript');
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe('{"x":1}');
  });

  it('removeItem sends DELETE', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 204 }));
    const s = createHttpStorage();
    await s.removeItem('foo');
    expect(fetchMock.mock.calls[0][1]?.method).toBe('DELETE');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- http-storage`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/storage-backends/http-storage.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import type { StateStorage } from 'zustand/middleware';
import { apiFetch } from '@/lib/api-fetch';

export function createHttpStorage(): StateStorage {
  return {
    getItem: async (key) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`storage get failed: ${res.status}`);
      return await res.text();
    },
    setItem: async (key, value) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: value,
      });
      if (!res.ok) throw new Error(`storage set failed: ${res.status}`);
    },
    removeItem: async (key) => {
      const res = await apiFetch(`/api/storage/${encodeURIComponent(key)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new Error(`storage remove failed: ${res.status}`);
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- http-storage`
Expected: PASS — 4 tests.

- [ ] **Step 5: Wire into `src/lib/indexed-db-storage.ts`**

Read the current file first (`src/lib/indexed-db-storage.ts`). Find the `fileStorage` export near the top. Replace the body with a mode-aware factory:

```ts
// ... keep existing imports and helpers (getFromIndexedDB, hasRichData, etc.)
import { detectMode } from './runtime-mode';
import { createHttpStorage } from './storage-backends/http-storage';

// Keep the existing Electron-mode implementation intact, rename it:
const electronStorage: StateStorage = {
  getItem: async (name: string): Promise<string | null> => {
    // ... existing Electron-mode implementation from current file ...
  },
  setItem: async (name: string, value: string): Promise<void> => {
    // ... existing ...
  },
  removeItem: async (name: string): Promise<void> => {
    // ... existing ...
  },
};

const localOnlyStorage: StateStorage = {
  getItem: async (name) => localStorage.getItem(name),
  setItem: async (name, value) => { try { localStorage.setItem(name, value); } catch (e) { console.error(e); } },
  removeItem: async (name) => localStorage.removeItem(name),
};

function pickBackend(): StateStorage {
  const mode = detectMode();
  if (mode === 'electron') return electronStorage;
  if (mode === 'web') return createHttpStorage();
  return localOnlyStorage;
}

export const fileStorage: StateStorage = {
  getItem: async (name) => pickBackend().getItem(name),
  setItem: async (name, value) => pickBackend().setItem(name, value),
  removeItem: async (name) => pickBackend().removeItem(name),
};
```

- [ ] **Step 6: Verify existing Electron behavior didn't regress**

Run: `npm test` (from root)
Expected: No new failures. If existing tests touch `fileStorage`, check they still pass.

- [ ] **Step 7: Commit**

```bash
git add src/lib/storage-backends/ src/lib/indexed-db-storage.ts
git commit -m "feat(web): add HTTP storage adapter and mode-aware fileStorage dispatch"
```

---

### Task 5.4: HTTP imageStorage adapter

**Files:**
- Create: `src/lib/storage-backends/http-image-storage.ts`
- Modify: `src/lib/image-storage.ts` (use HTTP adapter in web mode)

- [ ] **Step 1: Review current shape**

Read `src/lib/image-storage.ts` to understand the interface that must be mirrored. It wraps `window.imageStorage` IPC. Note which methods are used by callers.

- [ ] **Step 2: Implement `src/lib/storage-backends/http-image-storage.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { apiFetch } from '@/lib/api-fetch';

export interface ImageStorageApi {
  saveImage: (url: string, category: string, filename: string) =>
    Promise<{ success: boolean; localPath?: string; error?: string }>;
  readAsBase64: (localPath: string) =>
    Promise<{ success: boolean; base64?: string; mimeType?: string; size?: number; error?: string }>;
  deleteImage: (localPath: string) => Promise<boolean>;
  getImagePath: (localPath: string) => Promise<string | null>;
  getAbsolutePath: (localPath: string) => Promise<string | null>;
}

function parseLocal(url: string): { category: string; filename: string } | null {
  const m = url.match(/^local-image:\/\/([^/]+)\/(.+)$/);
  if (!m) return null;
  return { category: m[1], filename: decodeURIComponent(m[2]) };
}

export function createHttpImageStorage(): ImageStorageApi {
  return {
    saveImage: async (url, category, filename) => {
      const res = await apiFetch(`/api/media/${encodeURIComponent(category)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url, filename }),
      });
      if (!res.ok) return { success: false, error: `HTTP ${res.status}` };
      return res.json();
    },

    readAsBase64: async (localPath) => {
      const res = await apiFetch('/api/media/read-base64', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ localPath }),
      });
      if (!res.ok) return { success: false, error: `HTTP ${res.status}` };
      return res.json();
    },

    deleteImage: async (localPath) => {
      const loc = parseLocal(localPath);
      if (!loc) return false;
      const res = await apiFetch(
        `/api/media/${encodeURIComponent(loc.category)}/${encodeURIComponent(loc.filename)}`,
        { method: 'DELETE' },
      );
      return res.ok;
    },

    // In web mode there are no meaningful "paths" — rewrite to an HTTP URL
    // that the browser can render directly.
    getImagePath: async (localPath) => {
      const loc = parseLocal(localPath);
      if (!loc) return null;
      return `/media/${encodeURIComponent(loc.category)}/${encodeURIComponent(loc.filename)}`;
    },

    // Absolute path is used by Electron for FFmpeg etc. — n/a in web
    getAbsolutePath: async () => null,
  };
}
```

- [ ] **Step 3: Update `src/lib/image-storage.ts` to switch on mode**

Locate current implementation. It likely reads `window.imageStorage` directly. Refactor to use a factory:

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { detectMode } from './runtime-mode';
import { createHttpImageStorage, type ImageStorageApi } from './storage-backends/http-image-storage';

function getBackend(): ImageStorageApi {
  const mode = detectMode();
  if (mode === 'electron' && (window as any).imageStorage) {
    return (window as any).imageStorage as ImageStorageApi;
  }
  if (mode === 'web') return createHttpImageStorage();
  // browser-only — noop backend
  return {
    saveImage: async () => ({ success: false, error: 'not available in browser-only mode' }),
    readAsBase64: async () => ({ success: false, error: 'not available' }),
    deleteImage: async () => false,
    getImagePath: async () => null,
    getAbsolutePath: async () => null,
  };
}

/** Exported wrappers — keep the existing API surface used by callers. */
export const imageStorage: ImageStorageApi = {
  saveImage: (url, category, filename) => getBackend().saveImage(url, category, filename),
  readAsBase64: (localPath) => getBackend().readAsBase64(localPath),
  deleteImage: (localPath) => getBackend().deleteImage(localPath),
  getImagePath: (localPath) => getBackend().getImagePath(localPath),
  getAbsolutePath: (localPath) => getBackend().getAbsolutePath(localPath),
};
```

**Note:** callers use `window.imageStorage.saveImage(...)` in many places. Audit and replace:

Run: `grep -rn "window\.imageStorage\." src/ --include='*.ts' --include='*.tsx' | wc -l`

All 38 call sites should change from `window.imageStorage.x()` → `imageStorage.x()` via import. This is a mechanical refactor that can be done task-by-task or via a single sed. **Do this as a separate commit** to keep the diff reviewable.

- [ ] **Step 4: Refactor call sites**

```bash
# Example for one file. Repeat per file.
# Or use search-and-replace across the codebase.
```

Create a one-off script or do it with your editor's find-all-in-files. Commit each domain area separately:

```bash
# Group 1: characters
git add src/components/panels/characters/
git commit -m "refactor: replace window.imageStorage with imported imageStorage in characters panel"
# Group 2: director
git add src/components/panels/director/
git commit -m "refactor: replace window.imageStorage with imported imageStorage in director panel"
# Group 3: scenes
# etc.
```

(Optionally, keep `window.imageStorage` as a fallback inside `image-storage.ts` so existing call sites still work without refactor — see Step 3 — in which case this step is unnecessary.)

- [ ] **Step 5: Commit base adapter**

```bash
git add src/lib/storage-backends/http-image-storage.ts src/lib/image-storage.ts
git commit -m "feat(web): add HTTP imageStorage adapter with mode-aware dispatch"
```

---

### Task 5.5: corsFetch routes through backend proxy in web mode

**Files:**
- Modify: `src/lib/cors-fetch.ts`

- [ ] **Step 1: Read current impl**

Read `src/lib/cors-fetch.ts` (already seen during plan writing).

- [ ] **Step 2: Replace with mode-aware implementation**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
/**
 * CORS-safe fetch wrapper.
 *
 * Electron: direct fetch (no CORS from main-process net).
 * Web:      route through /api/proxy on the Fastify backend.
 * Dev browser (no backend): falls back to /__api_proxy (Vite plugin) if VITE_DEV_SERVER is set.
 */
import { detectMode } from './runtime-mode';
import { apiFetch } from './api-fetch';

export async function corsFetch(url: string | URL, init: RequestInit = {}): Promise<Response> {
  const targetUrl = url.toString();
  const mode = detectMode();

  if (mode === 'electron') {
    return fetch(targetUrl, init);
  }

  if (mode === 'web') {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => { headers[k] = v; });

    let bodyStr: string | undefined;
    let bodyEncoding: 'utf8' | 'base64' = 'utf8';
    if (init.body) {
      if (typeof init.body === 'string') {
        bodyStr = init.body;
      } else if (init.body instanceof ArrayBuffer || ArrayBuffer.isView(init.body)) {
        const buf = init.body instanceof ArrayBuffer
          ? new Uint8Array(init.body)
          : new Uint8Array((init.body as ArrayBufferView).buffer);
        bodyStr = btoa(String.fromCharCode(...buf));
        bodyEncoding = 'base64';
      } else if (init.body instanceof FormData || init.body instanceof Blob) {
        throw new Error('corsFetch in web mode does not yet support FormData/Blob bodies');
      }
    }

    const res = await apiFetch('/api/proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: targetUrl,
        method: init.method || 'GET',
        headers,
        body: bodyStr,
        bodyEncoding,
      }),
    });
    return res;
  }

  // browser-only dev fallback (kept for backward compat)
  const proxyUrl = `/__api_proxy?url=${encodeURIComponent(targetUrl)}`;
  const proxyHeaders: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => { proxyHeaders[k] = v; });
  return fetch(proxyUrl, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'x-proxy-headers': JSON.stringify(proxyHeaders) },
  });
}
```

- [ ] **Step 3: Quick compile-check**

Run: `npx tsc --noEmit` (or `npm run lint` if fast enough)
Expected: No new errors.

- [ ] **Step 4: Commit**

```bash
git add src/lib/cors-fetch.ts
git commit -m "feat(web): route corsFetch through backend proxy in web mode"
```

---

### Task 5.6: URL resolution for display (`useResolvedImageUrl` + `LocalImage`)

**Files:**
- Modify: `src/hooks/use-resolved-image-url.ts`
- Modify: `src/components/ui/local-image.tsx`

Both existing files just pass URLs through. In web mode, they need to rewrite `local-image://cat/file` to `/media/cat/file`.

- [ ] **Step 1: Write the failing test**

Create `src/hooks/use-resolved-image-url.test.tsx`:

```tsx
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useResolvedImageUrl } from './use-resolved-image-url';

describe('useResolvedImageUrl', () => {
  beforeEach(() => {
    delete (window as any).fileStorage;
    (import.meta as any).env = { ...(import.meta as any).env, VITE_STORAGE_BACKEND: 'web' };
  });

  it('rewrites local-image:// to /media/ in web mode', () => {
    const { result } = renderHook(() => useResolvedImageUrl('local-image://cat/file.png'));
    expect(result.current).toBe('/media/cat/file.png');
  });

  it('passes through https URLs', () => {
    const { result } = renderHook(() => useResolvedImageUrl('https://example.com/a.png'));
    expect(result.current).toBe('https://example.com/a.png');
  });

  it('passes through data: URLs', () => {
    const { result } = renderHook(() => useResolvedImageUrl('data:image/png;base64,xxx'));
    expect(result.current).toBe('data:image/png;base64,xxx');
  });

  it('returns null for null/empty', () => {
    const { result } = renderHook(() => useResolvedImageUrl(''));
    expect(result.current).toBeNull();
  });

  it('passes through local-image:// in electron mode', () => {
    (window as any).fileStorage = {};
    const { result } = renderHook(() => useResolvedImageUrl('local-image://cat/file.png'));
    expect(result.current).toBe('local-image://cat/file.png');
  });
});
```

- [ ] **Step 2: Install testing-library/react (if not present)**

Run: `npm install --save-dev @testing-library/react`

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- use-resolved-image-url`
Expected: FAIL on the rewrite test.

- [ ] **Step 4: Implement `src/hooks/use-resolved-image-url.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { useMemo } from 'react';
import { detectMode, getApiBase } from '@/lib/runtime-mode';

export function useResolvedImageUrl(rawUrl: string | null | undefined): string | null {
  return useMemo(() => {
    if (!rawUrl) return null;
    return resolveMediaUrl(rawUrl);
  }, [rawUrl]);
}

/** Pure helper — same logic, usable outside React. */
export function resolveMediaUrl(url: string): string {
  if (!url.startsWith('local-image://')) return url;
  const mode = detectMode();
  if (mode === 'electron') return url; // Electron protocol handler takes care of it
  // web or browser-only: rewrite to /media/ path
  const m = url.match(/^local-image:\/\/([^/]+)\/(.+)$/);
  if (!m) return url;
  return `${getApiBase()}/media/${encodeURIComponent(m[1])}/${encodeURIComponent(decodeURIComponent(m[2]))}`;
}
```

- [ ] **Step 5: Update `src/components/ui/local-image.tsx`**

Replace the current file with:

```tsx
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
"use client";

import { useState, useMemo } from "react";
import { cn } from "@/lib/utils";
import { resolveMediaUrl } from "@/hooks/use-resolved-image-url";

interface LocalImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  fallback?: string;
}

export function LocalImage({ src, fallback, className, alt, ...props }: LocalImageProps) {
  const [error, setError] = useState(false);
  const resolved = useMemo(() => resolveMediaUrl(src), [src]);
  const [currentSrc, setCurrentSrc] = useState(resolved);

  const handleError = () => {
    if (!error && fallback) {
      setError(true);
      setCurrentSrc(resolveMediaUrl(fallback));
    } else {
      setError(true);
    }
  };

  if (resolved !== currentSrc && !error) {
    setCurrentSrc(resolved);
  }

  if (error && !fallback) {
    return (
      <div
        className={cn("flex items-center justify-center bg-muted text-muted-foreground text-xs", className)}
        style={props.style}
      >
        图片加载失败
      </div>
    );
  }

  return <img src={currentSrc} alt={alt} className={className} onError={handleError} {...props} />;
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npm test -- use-resolved-image-url`
Expected: PASS — 5 tests.

- [ ] **Step 7: Commit**

```bash
git add src/hooks/use-resolved-image-url.ts src/hooks/use-resolved-image-url.test.tsx src/components/ui/local-image.tsx package.json package-lock.json
git commit -m "feat(web): resolve local-image:// URLs to /media/ path in web mode"
```

---

### Task 5.7: Raw `<img src>` checklist — audit and fix

**Files:** (targets discovered via grep — run these commands in the task)

This is the "待改位置检查清单" promised in §3 of the design.

- [ ] **Step 1: Generate the list of raw `<img src={...}>` with non-literal src**

Run:

```bash
grep -rn '<img' src/ --include='*.tsx' | grep -v 'src="/' | grep -v 'src={undefined}' > /tmp/img-srcs.txt
wc -l /tmp/img-srcs.txt
```

Expected: ~70-ish matches. Categorize them into:
- **A. Already uses `<LocalImage>`** → skip, already fixed via Task 5.6
- **B. Uses `useResolvedImageUrl` in the parent** → skip
- **C. Direct `<img src={someUrl}>` without resolution** → needs fix

- [ ] **Step 2: List of specific files known to contain direct `<img src>`**

From the grep audit done during planning, these 29 files reference `local-image://` and may contain raw `<img>` tags:

```
src/components/panels/characters/character-detail.tsx
src/components/panels/characters/character-generator.tsx
src/components/panels/characters/wardrobe-modal.tsx
src/components/panels/director/media-preview-modal.tsx
src/components/panels/director/scene-library-selector.tsx
src/components/panels/director/split-scene-card.tsx
src/components/panels/director/split-scenes.tsx
src/components/panels/director/storyboard-preview.tsx
src/components/panels/director/use-image-generation.ts      ← logic file, no JSX
src/components/panels/director/use-video-generation.ts      ← logic file, no JSX
src/components/panels/media/index.tsx
src/components/panels/scenes/generation-panel.tsx
src/components/panels/scenes/scene-detail.tsx
src/components/panels/sclass/group-ref-manager.tsx
src/components/panels/sclass/sclass-prompt-builder.ts        ← logic file
src/components/panels/sclass/sclass-scene-card.tsx
src/components/panels/sclass/sclass-scenes.tsx
src/components/ui/local-image.tsx                            ← fixed in Task 5.6
src/hooks/use-resolved-image-url.ts                          ← fixed in Task 5.6
src/lib/ai/image-generator.ts                                ← logic file
src/lib/image-storage.ts                                     ← fixed in Task 5.4
src/lib/script/export-service.ts                             ← logic file
src/lib/utils/image-persist.ts                               ← logic file
src/lib/utils/image-upload.ts                                ← logic file
src/stores/custom-style-store.ts                             ← store, no JSX
src/stores/director-store.ts                                 ← store, no JSX
src/stores/media-store.ts                                    ← store, no JSX
src/stores/props-library-store.ts                            ← store, no JSX
src/stores/scene-store.ts                                    ← store, no JSX
```

**Of these, the JSX files** (~16 files) are the candidates for direct `<img src={localPath}>` patterns.

- [ ] **Step 3: For each JSX file, verify and fix**

For each file:
1. Open it
2. Grep for `<img` and `background-image` and `backgroundImage`
3. For each occurrence whose `src` could be a `local-image://` URL:
   - If near the JSX already has `useResolvedImageUrl` or `<LocalImage>`: leave it
   - Else: either wrap with `resolveMediaUrl(...)` or change `<img>` to `<LocalImage>`
4. For `style={{ backgroundImage: \`url(${url})\` }}` patterns: wrap `url` in `resolveMediaUrl()`

**Commit strategy:** one commit per domain panel.

```bash
git add src/components/panels/characters/
git commit -m "refactor(web): resolve media URLs in characters panel"
```

Repeat for `director/`, `scenes/`, `sclass/`, `media/`.

- [ ] **Step 4: Verify with tsc**

Run: `npx tsc --noEmit`
Expected: No new errors.

- [ ] **Step 5: Summary commit (empty trailer if clean)**

If any files were missed during pass 3, catch them here. If not, skip commit.

---

## Phase 6 — Frontend Auth Gate

### Task 6.1: `<AuthGate>` component + login page

**Files:**
- Create: `src/components/AuthGate.tsx`
- Create: `src/components/AuthGate.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// src/components/AuthGate.test.tsx
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthGate } from './AuthGate';

describe('AuthGate', () => {
  beforeEach(() => {
    sessionStorage.clear();
    delete (window as any).fileStorage;
    (import.meta as any).env = { ...(import.meta as any).env, VITE_STORAGE_BACKEND: 'web' };
  });

  it('shows login form when not authenticated', () => {
    render(<AuthGate><div>secret</div></AuthGate>);
    expect(screen.queryByText('secret')).toBeNull();
    expect(screen.getByLabelText(/密码/i)).toBeInTheDocument();
  });

  it('shows children when already authenticated', () => {
    sessionStorage.setItem('moyin.auth', 'pw');
    render(<AuthGate><div>secret</div></AuthGate>);
    expect(screen.getByText('secret')).toBeInTheDocument();
  });

  it('authenticates on successful password check', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
    render(<AuthGate><div>secret</div></AuthGate>);
    fireEvent.change(screen.getByLabelText(/密码/i), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: /登录/i }));
    await waitFor(() => expect(screen.getByText('secret')).toBeInTheDocument());
  });

  it('shows error on 401', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('', { status: 401 }));
    render(<AuthGate><div>secret</div></AuthGate>);
    fireEvent.change(screen.getByLabelText(/密码/i), { target: { value: 'bad' } });
    fireEvent.click(screen.getByRole('button', { name: /登录/i }));
    await waitFor(() => expect(screen.getByText(/密码错误/i)).toBeInTheDocument());
  });

  it('bypasses entirely in electron mode', () => {
    (window as any).fileStorage = {};
    render(<AuthGate><div>secret</div></AuthGate>);
    expect(screen.getByText('secret')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- AuthGate`
Expected: FAIL.

- [ ] **Step 3: Implement `src/components/AuthGate.tsx`**

```tsx
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { useEffect, useState, type ReactNode } from 'react';
import { detectMode } from '@/lib/runtime-mode';
import { setAuth, clearAuth, getAuth, apiFetch, AuthError } from '@/lib/api-fetch';

export function AuthGate({ children }: { children: ReactNode }) {
  const mode = detectMode();
  const [ready, setReady] = useState(() => mode !== 'web' || !!getAuth());
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'web') { setReady(true); return; }
    const pw = getAuth();
    if (!pw) { setReady(false); return; }
    // Validate stored password by pinging health
    (async () => {
      try {
        const res = await apiFetch('/api/health');
        setReady(res.ok);
      } catch (e) {
        if (e instanceof AuthError) { clearAuth(); setReady(false); }
        else { setError('无法连接服务器'); }
      }
    })();
  }, [mode]);

  if (ready) return <>{children}</>;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    setAuth(password);
    try {
      const res = await apiFetch('/api/health');
      if (res.ok) setReady(true);
      else { clearAuth(); setError('密码错误'); }
    } catch (err) {
      clearAuth();
      setError(err instanceof AuthError ? '密码错误' : '登录失败,请重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-screen w-screen flex items-center justify-center bg-background">
      <form onSubmit={onSubmit} className="w-80 p-6 border rounded-lg space-y-4">
        <h1 className="text-lg font-semibold">魔因漫创</h1>
        <label className="block">
          <span className="text-sm">密码</span>
          <input
            type="password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border rounded px-2 py-1"
          />
        </label>
        {error && <div className="text-sm text-red-600">{error}</div>}
        <button
          type="submit"
          disabled={busy || !password}
          className="w-full border rounded py-1 bg-primary text-primary-foreground disabled:opacity-50"
        >
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- AuthGate`
Expected: PASS — 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/components/AuthGate.tsx src/components/AuthGate.test.tsx
git commit -m "feat(web): add AuthGate component with Basic Auth login"
```

---

### Task 6.2: Wire AuthGate into App.tsx

**Files:**
- Modify: `src/App.tsx`

- [ ] **Step 1: Wrap App contents with AuthGate**

Read the existing `src/App.tsx`. Wrap the outer `<div className="h-screen...">` with `<AuthGate>`:

```tsx
// Top of file — add import
import { AuthGate } from "@/components/AuthGate";

// ... at the return statement, wrap:
  return (
    <AuthGate>
      <div className="h-screen w-screen overflow-hidden">
        <Layout />
        <UpdateDialog ... />
        <Toaster ... />
      </div>
    </AuthGate>
  );
```

Also update the isMigrating branch to wrap:

```tsx
  if (isMigrating) {
    return (
      <AuthGate>
        <div className="h-screen w-screen flex items-center justify-center bg-background">
          <div className="flex flex-col items-center gap-4">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-muted-foreground">正在初始化...</p>
          </div>
        </div>
      </AuthGate>
    );
  }
```

- [ ] **Step 2: Verify build**

Run: `npx tsc --noEmit`
Expected: No new errors.

- [ ] **Step 3: Commit**

```bash
git add src/App.tsx
git commit -m "feat(web): wrap App with AuthGate for web-mode login"
```

---

## Phase 7 — Build Config

### Task 7.1: Web-only Vite config

**Files:**
- Create: `vite.config.web.ts`

- [ ] **Step 1: Create `vite.config.web.ts`**

```ts
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  define: {
    // Compile-time flag so detectMode() picks the web backend
    'import.meta.env.VITE_STORAGE_BACKEND': JSON.stringify('web'),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@opencut/ai-core/services/prompt-compiler': path.resolve(__dirname, './src/packages/ai-core/services/prompt-compiler.ts'),
      '@opencut/ai-core/api/task-poller': path.resolve(__dirname, './src/packages/ai-core/api/task-poller.ts'),
      '@opencut/ai-core/protocol': path.resolve(__dirname, './src/packages/ai-core/protocol/index.ts'),
      '@opencut/ai-core': path.resolve(__dirname, './src/packages/ai-core/index.ts'),
    },
  },
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
      '/media': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist-web',
    emptyOutDir: true,
  },
});
```

- [ ] **Step 2: Verify Vite can parse the config**

Run: `npx vite build --config vite.config.web.ts --mode production 2>&1 | head -20`
Expected: Starts building. May error on missing deps or TS issues — note those.

- [ ] **Step 3: Commit**

```bash
git add vite.config.web.ts
git commit -m "build(web): add web-only vite config with API proxy and storage flag"
```

---

### Task 7.2: Root package.json scripts

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Add web scripts**

Add to `"scripts"` in root `package.json`:

```json
    "dev:web": "concurrently -k -n web,server -c cyan,magenta \"vite --config vite.config.web.ts --port 5173\" \"npm -w @moyin/server run dev\"",
    "build:web": "npm -w @moyin/shared-types run build --if-present && vite build --config vite.config.web.ts && npm -w @moyin/server run build && node scripts/copy-web-dist.mjs",
    "start:web": "node server/dist/index.js"
```

- [ ] **Step 2: Add `concurrently` devDependency**

Run: `npm install --save-dev concurrently`

- [ ] **Step 3: Create `scripts/copy-web-dist.mjs`**

```js
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'dist-web');
const dst = resolve(root, 'server/static');

if (!existsSync(src)) {
  console.error(`Missing ${src} — run "vite build --config vite.config.web.ts" first`);
  process.exit(1);
}

rmSync(dst, { recursive: true, force: true });
mkdirSync(dirname(dst), { recursive: true });
cpSync(src, dst, { recursive: true });
console.log(`Copied ${src} → ${dst}`);
```

- [ ] **Step 4: Verify dev script starts**

Run: `npm run dev:web` (ctrl-C after both processes print ready)
Expected: Both "vite" and "server" print ready messages without crashing.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json scripts/copy-web-dist.mjs
git commit -m "build(web): add dev:web, build:web scripts and dist copy helper"
```

---

## Phase 8 — Deployment Artifacts

### Task 8.1: Dockerfile

**Files:**
- Create: `Dockerfile`
- Create: `.dockerignore`

- [ ] **Step 1: Create `.dockerignore`**

```
node_modules
dist
dist-web
out
release
.cache
.git
.github
electron
apps/desktop
**/*.test.ts
**/*.test.tsx
docs
*.md
!README-web.md
```

- [ ] **Step 2: Create `Dockerfile`**

```dockerfile
# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY shared-types/package.json ./shared-types/
RUN npm ci --omit=optional

FROM node:20-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/server/node_modules ./server/node_modules
COPY --from=deps /app/shared-types/node_modules ./shared-types/node_modules
COPY . .
RUN npm run build:web

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV MOYIN_STATIC_DIR=/app/server/static
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/static ./server/static
COPY --from=build /app/server/node_modules ./server/node_modules
COPY --from=build /app/shared-types ./shared-types
COPY --from=build /app/node_modules ./node_modules
EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "server/dist/index.js"]
```

- [ ] **Step 3: Commit**

```bash
git add Dockerfile .dockerignore
git commit -m "build(docker): add Dockerfile for web server"
```

---

### Task 8.2: Web deploy README

**Files:**
- Create: `README-web.md`

- [ ] **Step 1: Write README**

```markdown
# 魔因漫创 Web 版部署指南

## 环境要求

- Node.js 20+(构建)
- 任何支持 Docker 的 Linux 服务器(运行)
- 反向代理(Caddy / Nginx)处理 TLS

## 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `MOYIN_PASSWORD` | 是 | 团队共享登录密码 |
| `MOYIN_DATA_DIR` | 是 | 项目 JSON 存储目录(将生成 `_p/` 子目录) |
| `MOYIN_MEDIA_DIR` | 否 | 媒体文件目录,默认为 `${MOYIN_DATA_DIR}/../media` |
| `MOYIN_PORT` | 否 | 监听端口,默认 3000 |
| `MOYIN_STATIC_DIR` | 否 | 前端静态产物目录,默认 `server/static` |
| `MOYIN_PROXY_ALLOWED_HOSTS` | 强烈建议 | 逗号分隔的 `/api/proxy` 白名单(AI 厂商域名) |

## Docker 部署

```bash
docker build -t moyin-creator:web .
docker run -d \
  -e MOYIN_PASSWORD=your-strong-password \
  -e MOYIN_DATA_DIR=/data/projects \
  -e MOYIN_MEDIA_DIR=/data/media \
  -e MOYIN_PROXY_ALLOWED_HOSTS=api.openai.com,api.anthropic.com,api.memefast.com \
  -v moyin-data:/data \
  -p 3000:3000 \
  --name moyin \
  moyin-creator:web
```

## TLS(必须)

Basic Auth 明文传输,禁止裸跑 HTTP。示例 Caddy 配置:

```caddyfile
moyin.example.com {
  reverse_proxy localhost:3000
}
```

## 从 Electron 迁移数据

```bash
node scripts/import-electron-data.mjs \
  --from "C:/Users/you/AppData/Roaming/moyin-creator" \
  --to /var/lib/moyin/data
```

## 本地开发

```bash
cp .env.example server/.env
# 编辑 server/.env,至少设置 MOYIN_PASSWORD 和 MOYIN_DATA_DIR
npm install
npm run dev:web
# 前端 http://localhost:5173 , 后端 http://localhost:3000
```
```

- [ ] **Step 2: Create `.env.example`**

```
# Copyright (c) 2025 hotflow2024
# Licensed under AGPL-3.0-or-later.
MOYIN_PASSWORD=change-me
MOYIN_DATA_DIR=./local-data/projects
MOYIN_MEDIA_DIR=./local-data/media
MOYIN_PORT=3000
MOYIN_PROXY_ALLOWED_HOSTS=api.openai.com,api.anthropic.com
```

- [ ] **Step 3: Whitelist `README-web.md` in `.gitignore`**

Modify `.gitignore`:

```diff
 docs/*
 !docs/images/
 !docs/WORKFLOW_GUIDE.md
 !docs/SCRIPT_FORMAT_EXAMPLE.md
 !docs/plans/
+
+# README-web.md is tracked as deployment doc
```

(No gitignore change needed since root-level MD files aren't blocked. Verify with `git check-ignore README-web.md` — expected no output.)

- [ ] **Step 4: Commit**

```bash
git add README-web.md .env.example
git commit -m "docs(web): add deployment guide and env example"
```

---

### Task 8.3: Electron → Web data import script

**Files:**
- Create: `scripts/import-electron-data.mjs`

- [ ] **Step 1: Create the script**

```js
#!/usr/bin/env node
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
//
// Import data from an Electron userData directory to the web server's data dir.
// Usage:
//   node scripts/import-electron-data.mjs --from <electron-userData> --to <server-data-root>
//
// Directory conventions:
//   from: {userData}/projects/...  and  {userData}/media/...
//   to:   {to}/projects/...  and  {to}/media/...

import { cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import process from 'node:process';

function parseArgs() {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from') args.from = argv[++i];
    else if (argv[i] === '--to') args.to = argv[++i];
  }
  return args;
}

function main() {
  const { from, to } = parseArgs();
  if (!from || !to) {
    console.error('Usage: --from <electron-userData> --to <server-data-root>');
    process.exit(1);
  }
  const src = resolve(from);
  const dst = resolve(to);
  if (!existsSync(src)) { console.error(`Source not found: ${src}`); process.exit(1); }

  const srcProjects = join(src, 'projects');
  const srcMedia = join(src, 'media');
  const dstProjects = join(dst, 'projects');
  const dstMedia = join(dst, 'media');

  if (existsSync(srcProjects)) {
    console.log(`Copying ${srcProjects} → ${dstProjects}`);
    cpSync(srcProjects, dstProjects, { recursive: true, force: false, errorOnExist: false });
  } else {
    console.warn(`Skipping projects — ${srcProjects} not found`);
  }

  if (existsSync(srcMedia)) {
    console.log(`Copying ${srcMedia} → ${dstMedia}`);
    cpSync(srcMedia, dstMedia, { recursive: true, force: false, errorOnExist: false });
  } else {
    console.warn(`Skipping media — ${srcMedia} not found`);
  }

  console.log('Done. Start the server and log in.');
}

main();
```

- [ ] **Step 2: Make executable and smoke-test**

```bash
chmod +x scripts/import-electron-data.mjs
node scripts/import-electron-data.mjs --from /nonexistent --to /tmp/moyin-test
# Expected: "Source not found" error, exit 1
```

- [ ] **Step 3: Commit**

```bash
git add scripts/import-electron-data.mjs
git commit -m "chore: add electron→web data import script"
```

---

## Phase 9 — Smoke Test

### Task 9.1: Manual smoke test

No code — this is a verification checklist before declaring done.

- [ ] **Step 1: Start backend**

```bash
export MOYIN_PASSWORD=test
export MOYIN_DATA_DIR=$(pwd)/.local-test/projects
export MOYIN_MEDIA_DIR=$(pwd)/.local-test/media
mkdir -p "$MOYIN_DATA_DIR" "$MOYIN_MEDIA_DIR"
cd server && npm run dev
```

- [ ] **Step 2: Start frontend in separate terminal**

```bash
npm run dev:web   # or just: vite --config vite.config.web.ts
```

- [ ] **Step 3: In browser at http://localhost:5173**

| Check | Expected |
|---|---|
| Login page appears | ✅ |
| Wrong password rejected | ✅ 密码错误 |
| Correct password enters app | ✅ Dashboard renders |
| Create new project | ✅ Project appears in list |
| Enter project, open Script panel | ✅ Empty script editor |
| Type text and refresh | ✅ Text persists after reload |
| Open Network tab, verify /api/storage/* 200s with Authorization | ✅ |
| Upload a reference image in Character panel | ✅ Image renders, URL is `local-image://...` in dev tools but `<img src>` resolves to `/media/...` |
| Logout via clear sessionStorage and reload | ✅ Login page returns |

- [ ] **Step 4: Build production + run**

```bash
npm run build:web
cd server && npm run build
MOYIN_PASSWORD=test MOYIN_DATA_DIR=$(pwd)/../.local-test/projects MOYIN_MEDIA_DIR=$(pwd)/../.local-test/media MOYIN_STATIC_DIR=$(pwd)/static node dist/index.js
```

Visit http://localhost:3000 — same checks as Step 3 but single-port.

- [ ] **Step 5: Record results in commit**

```bash
git commit --allow-empty -m "test: smoke-verified web deployment (auth, storage, media)"
```

If anything fails: DO NOT commit a "complete" message. File a bug task and fix first.

---

## Closing

### Definition of Done

- [ ] All Phase 0–8 tasks green
- [ ] Phase 9 smoke test passes on both dev and production builds
- [ ] `npm run lint` for new code does NOT add new errors over baseline (743 pre-existing)
- [ ] `npm run build` (Electron) still works — verify with `npm run build:desktop` if Electron regression risk feels high
- [ ] `docs/plans/2026-05-08-web-port-design.md` and `README-web.md` updated if any design decision shifted during implementation

### Known Follow-Ups (not in scope)

1. **Large-project perf**: `GET /api/storage/_bulk` batch endpoint if 20+ parallel rehydration is slow
2. **Media cleanup**: port Electron's `autoCleanDays` to server if disk fills
3. **API key encryption**: env-key symmetric encryption on server if team wants beyond file-system permissions
4. **Lint cleanup**: tackle 743 pre-existing errors (optional hygiene task)

### Commit Graph Expectation

~30 commits, organized by phase, each self-contained. Reviewer can cherry-pick a phase if rollback needed.
