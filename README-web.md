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

## 多人同时使用

- 项目列表、角色、场景、素材按条目保存:各自新增、修改、删除的条目互不影响。
- 剧本、导演、S级、时间线按项目整份保存:两个人同时编辑**同一个项目的同一板块**时,最后保存的生效。
- 数据读取失败时会暂停保存并提示重试,不会用空数据覆盖服务器。
- 升级 server 后,请所有人刷新已打开的页面。旧页面仍按旧方式整份写入,可能覆盖别人的数据。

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
cp env.example server/.env
# 编辑 server/.env,至少设置 MOYIN_PASSWORD 和 MOYIN_DATA_DIR
npm install
npm run dev:web
# 前端 http://localhost:5173 , 后端 http://localhost:3000
```
