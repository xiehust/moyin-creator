# 魔因漫创 Web 版改造设计

**日期**:2026-05-08
**状态**:设计已确认,待实现
**范围**:把现有 Electron 桌面应用改造成可私有部署的 web 应用,且不废弃 Electron 版本

---

## 1. 目标与约束

### 1.1 目标

把 `electron/main.ts` 里的主进程能力(文件存储、媒体服务、图床代理、CORS 代理)搬到一个轻量 HTTP 后端,让 renderer 可以纯浏览器运行;Electron 版本保留并与 web 版共用业务代码。

### 1.2 已拍板的关键约束

| 决定 | 选择 | 影响 |
|---|---|---|
| 部署形态 | 团队内部/私有部署 | 不做多租户、不做计费,但需要最小限度认证 |
| 后端技术栈 | Node.js + Fastify (TypeScript) | 和现有代码无缝;`electron/main.ts` 的 handler 可直接迁移 |
| 项目数据存储 | 服务器文件系统(JSON) | 保留现有 `_p/{projectId}/*.json` 布局,不引入数据库 |
| 媒体存储 | 服务器本地磁盘 + HTTP 直服 | 不引入对象存储;通过 `/media/:category/:file` 路由返回文件 |
| 认证方式 | 单一共享密码 (HTTP Basic) | 不区分用户;密码走 env,前端用 `sessionStorage` 保存 |
| 并发写 | Last-Write-Wins,文件 rename 原子替换 | 不加乐观锁;后续出问题再加 |

---

## 2. 架构

### 2.1 Monorepo 布局

```
moyin-creator/
├── apps/
│   ├── desktop/          # 现有 Electron 打包入口(保留)
│   └── web/              # 纯浏览器前端 (Vite + React)
├── packages/
│   ├── core/             # 现在 src/ 下的业务代码迁入,前后端共享
│   ├── server/           # Fastify HTTP 服务
│   └── shared-types/     # 前后端 API 契约 (zod schema)
└── package.json          # npm workspaces
```

`packages/core` 只依赖浏览器 API 或可 polyfill 的 API。所有 Electron 特定代码仍在 `apps/desktop`。

### 2.2 进程拆分

| 原 Electron 职责 | Web 版归属 |
|---|---|
| 主进程 IPC (`file-storage-*`, `save-image`, `image-host-upload`) | `packages/server` Fastify 路由 |
| 自定义协议 `local-image://` | `packages/server` 的 `GET /media/:category/:file` |
| CORS 代理 (`apiCorsProxyPlugin`) | `packages/server` 的 `POST /api/proxy` |
| Renderer (React + stores + ai-core) | `apps/web`,沿用现有 Vite 构建 |
| AI Worker (`src/workers/ai-worker.ts`) | 保持在浏览器里跑,不挪到后端 |

### 2.3 单服务部署

生产环境 Fastify 同时承担 API (`/api/*`, `/media/*`) 和静态托管(打包后的前端产物服务于 `/`)。单进程单端口,单容器可部署,反代配置零负担。

---

## 3. HTTP API 契约(IPC 映射)

| 现 IPC channel | HTTP 路由 | 备注 |
|---|---|---|
| `file-storage-get` | `GET /api/storage/:key` | `key` URL-encoded |
| `file-storage-set` | `PUT /api/storage/:key` | body 是 JSON 字符串原文 |
| `file-storage-remove` | `DELETE /api/storage/:key` | |
| `file-storage-exists` | `HEAD /api/storage/:key` | 200/404 |
| `file-storage-list` | `GET /api/storage/_list?prefix=_p/xxx` | |
| `file-storage-list-dirs` | `GET /api/storage/_dirs?prefix=_p` | 发现 projectId |
| `file-storage-remove-dir` | `DELETE /api/storage/_dir/:prefix` | 删项目 |
| `save-image` | `POST /api/media/:category` | body `{ url, filename }`;返回 `{ mediaUrl }` |
| `get-image-path` / `get-absolute-path` | **取消** | 前端直接使用 `mediaUrl` |
| `delete-image` | `DELETE /api/media/:category/:filename` | |
| `read-image-base64` | `POST /api/media/read-base64` | body `{ mediaUrl }`;AI API 调用才用 |
| `image-host-upload` | `POST /api/image-host/upload` | 直接搬原 payload |
| `app-updater-*` | **取消** | Web 不需自更新 |
| CORS 代理 `/__api_proxy` | `POST /api/proxy` | body `{ url, method, headers, body }` |

### 3.1 URL 方案迁移

`local-image://category/filename` 统一换成相对路径 `/media/category/filename`。

**一次性迁移**:启动时后端扫描项目 JSON 目录,把所有 `local-image://...` 字符串就地替换成 `/media/...`,写完标记 `_migrated_to_http`,之后不再跑。

### 3.2 认证

所有 `/api/*` 路由挂 Fastify preHandler hook 校验 `Authorization: Basic <base64>`。`/media/*` 也走同一校验。密码从 env `MOYIN_PASSWORD` 读。

前端登录页一个 input + 提交,成功后 `sessionStorage.moyin_auth = "Basic <base64>"`;全局 `apiFetch` 包装 `fetch` 自动带 header,401 时清 session 回登录页。

### 3.3 并发写

不做锁。后端写入时先写临时文件再 `rename`,保证原子替换,避免半成品 JSON。

### 3.4 代理滥用防护

`/api/proxy` 加白名单:只允许代理到当前用户已注册供应商的 baseUrl。防止密码泄漏后把代理当跳板。

---

## 4. 前端改造点

### 4.1 存储适配器 (`src/lib/indexed-db-storage.ts`)

现有 `isElectron() ? fileStorage : localStorage` 改为三分支:

```ts
const mode = detectMode(); // 'electron' | 'web' | 'browser-only'
const backend = {
  electron: electronFileStorage,        // 现有 window.fileStorage
  web:      httpFileStorage(API_BASE),  // 新增:封装 /api/storage/*
  'browser-only': localStorageBackend,  // 保留兜底
}[mode];
```

Electron 下那套"`localStorage → fileStorage` 富数据迁移"在 web 模式跳过。

### 4.2 媒体 URL 适配器 (`src/lib/image-storage.ts`)

新增 `resolveMediaUrl(path: string)` 工具函数,前端所有需要媒体 URL 的地方统一经过它:

- Electron: 返回 `local-image://category/file` 原样
- Web: 返回 `${API_BASE}/media/category/file`
- `http(s)://` 或 `data:` 透传

改造范围需要 grep 全仓得出检查清单(见实现计划)。

### 4.3 登录 Gate (新文件)

`<AuthGate>` 包裹 `<App>`;未认证展示登录页;全局 `apiFetch` 注入 Authorization header;401 清 session 回登录。不用 cookie、不用 JWT。

### 4.4 构建 flag

适配器工厂读 `import.meta.env.VITE_STORAGE_BACKEND`(`electron` | `web`)决定走哪个后端。Electron 和 web 两个 build 命令分别注入。

---

## 5. 开发与部署

### 5.1 开发

```
npm run dev        # Electron(现状不变)
npm run dev:web    # concurrently:Vite 5173 + Fastify 3000
                   # Vite 配 server.proxy['/api'] 和 ['/media'] → 3000
```

CORS 代理不再挂在 Vite 上,直接用后端的 `/api/proxy`。

### 5.2 生产构建

```
npm run build:web
# 1. packages/core tsc
# 2. apps/web vite build → dist/
# 3. packages/server tsc
# 4. dist/ 拷入 server 的 static/
```

产物:单 Node 服务 `node packages/server/dist/index.js`。

### 5.3 Docker

- 基础镜像 `node:20-alpine`
- Volume:`/data/projects`、`/data/media`
- Env:`MOYIN_PASSWORD`、`MOYIN_PORT`、`MOYIN_DATA_DIR`
- **必须**在 Caddy/Nginx 反代后做 TLS(Basic Auth 明文不能走 HTTP)

### 5.4 Electron ↔ Web 数据迁移

一次性脚本 `scripts/import-electron-data.mjs`:拷贝 Electron `{userData}/projects` 和 `{userData}/media` 到服务端 `MOYIN_DATA_DIR`,然后跑 §3.1 的 URL 字符串替换。

---

## 6. YAGNI 清单(v1 明确不做)

- 多用户账号/权限
- 数据库(Postgres / SQLite)
- 对象存储 (S3/MinIO)
- 乐观锁/冲突合并
- JWT / OAuth / SSO
- 自动更新机制
- 把 AI Worker 挪到后端
- PWA / 离线
- SSR / Next.js

---

## 7. 延后决策(不阻塞设计)

1. **媒体自动清理**:是否复刻 Electron 的 `autoCleanDays`。v1 靠磁盘监控手动清。
2. **API Key 加密存储**:团队内部接受明文 JSON;如需加密,后端加一层 env key 对称加密。列为实现计划的**可选任务**。
3. **`/api/storage/_bulk` 批量接口**:冷启动 20+ 并发请求在大项目下可能慢。v1 先不做,压测后再定。

---

## 8. 风险

- **Zustand persist async 时序**:`project-switcher.ts` 里 `setTimeout(50)` 等 pending writes 的 hack 在 HTTP 延迟下可能不够。实现阶段压测,必要时改显式 flush。
- **首屏加载**:web 冷启动并发 JSON 请求数较多,大项目需观察。
- **Basic Auth 明文**:强制 HTTPS 部署,文档和 README 都要写死。

---

## 9. 下一步

- 按本设计生成详细实现计划(TDD 任务清单)
- 实现计划中专列"`resolveMediaUrl` 待改位置检查清单",grep 全仓得出所有 `<img src>`, `<video src>`, `backgroundImage`, AI payload 构造等需改点
