# AI-CHAT-RAG（企业内网版）

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Frontend: React](https://img.shields.io/badge/Frontend-React%2018-61dafb.svg)
![Backend: Express](https://img.shields.io/badge/Backend-Express%205-000000.svg)
![AI Server: FastAPI](https://img.shields.io/badge/AI%20Server-FastAPI-009688.svg)

可私有部署的企业内部知识库 RAG 问答系统。**手机号账号由管理员统一创建，不开放自助注册**；管理员在 Web 后台管理用户，并在线配置 LLM / Embedding / 检索 / 切块参数，改完即时生效，无需改代码或重启。

## 功能特性

- **手机号 + 初始密码登录**：用户不能自己注册，账号由管理员创建并分发初始密码。
- **Web 管理后台**（仅管理员可见）：创建 / 改名 / 改角色 / 重置密码 / 禁用用户；在线编辑模型配置并测试连通性。
- **运行时模型配置**：后台填写的 LLM API Key / 模型名 / Base URL、Embedding 提供商与模型、检索 topK / 阈值 / 上下文条数、切块大小 / 重叠 / 批量大小，会下发给 AI 服务实际使用；数据库加密存储密钥，接口只返回脱敏值。
- **租户隔离**：文件、任务、会话、消息、向量均按用户隔离；删除向量必须带 userId。
- **可靠入库**：先写新版本、成功后删旧版本；Node 侧 DB 驱动调度，失败退避重试、重启可恢复；回调带时间戳 + HMAC-SHA256 签名。
- **流式体验**：聊天与入库事件均走 SSE，前端支持取消、断线重连和畸形事件兜底。

## 架构

```text
浏览器（同源 /v1）
  ▼
Nginx（client 容器）──React 18 + Vite + Tailwind（聊天 / 知识库 / 管理后台）
  │  反向代理 /v1
  ▼
backend-server（Express 5 + Prisma + PostgreSQL）
  │  用户 / 文件 / 任务 / 分块 / 会话 / 消息 + AppConfig 运行时配置
  │  手机号登录 + JWT + 管理员角色 + 租户归属校验
  │  转发请求时把运行时配置下发给 AI 服务
  ▼
AI-server（FastAPI + LangChain + Chroma）
     按请求配置创建 LLM / Embedding，解析、切块、检索、流式生成
```

## 快速开始（Docker Compose，推荐）

**一条命令即可启动，不需要创建 `.env`，也不需要填写任何密钥：**

```bash
./start.sh                 # 等价于 docker compose up -d --build，会自动判断数据库模式
docker compose ps          # 等待 postgres / backend / ai-server 全部 healthy
```

> Windows 没有 `sh` 时，直接用 `docker compose up -d --build` 即可（默认内置库模式）；切到外部库后按下方说明用组合命令启动。

首次启动会自动完成两件事：

- 随机生成 `JWT_SECRET` 和 `AI_SERVICE_SHARED_SECRET`（32 字节），写入 `app-secrets` 卷；容器重启后继续复用，Node 与 AI 服务始终用同一把密钥。
- 创建默认管理员账号：**手机号 `13800138000`，初始密码 `Admin@123456`**（启动日志会打印醒目提示）。

打开 <http://localhost:8080> 登录。**登录后第一件事：进入「管理后台 → 用户管理」，找到自己并执行「重置密码」，改掉默认密码。**

随后在管理后台：

1. 「模型配置」填写 LLM 与 Embedding 的 API Key / 模型名，点「保存」，可用「测试连接」验证。
2. 「用户管理」为同事创建账号（手机号 + 初始密码），把账号密码分发给他们。

普通用户登录后只能看到聊天和知识库，看不到管理后台。

> 想自定义管理员账号或密钥？可选地 `cp .env.example .env` 修改后再启动；模型 API Key 也可以只在后台填写。密钥存库时用 AES-256-GCM 加密（密钥由 `JWT_SECRET` 派生），管理接口返回 `****abcd` 这类脱敏值；留空表示不修改，`null` 表示清空。

## 环境变量说明

全部可选，不创建 `.env` 也能启动。只有需要覆盖默认值时才配置：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `POSTGRES_USER/PASSWORD/DB` | `ai_chat_rag` / `change-me` / `ai_chat_rag` | 生产环境建议至少改掉密码 |
| `JWT_SECRET` | 首次启动自动生成 | JWT 签名 + 配置加密密钥派生源；留空则写入 `app-secrets` 卷并持久化 |
| `AI_SERVICE_SHARED_SECRET` | 首次启动自动生成 | Node 与 AI 服务互调密钥；留空则两侧共读 `app-secrets` 卷中的同一值 |
| `BOOTSTRAP_ADMIN_PHONE` | `13800138000` | 首次启动创建的管理员手机号（`^1[3-9]\d{9}$`） |
| `BOOTSTRAP_ADMIN_PASSWORD` | `Admin@123456` | 管理员初始密码（≥8 位），登录后请立即修改 |
| `BOOTSTRAP_ADMIN_RESET_PASSWORD` | `false` | `true` 时每次启动重置管理员密码，改完记得改回 `false` |
| `CLIENT_ORIGIN` | `http://localhost:8080` | 浏览器来源，CORS 白名单；改访问端口时同步修改 |
| `OPENAI_API_KEY / BASE_URL / CHAT_MODEL` | 空 | LLM 兜底配置；后台配置优先 |
| `ZHIPUAI_API_KEY` 等 | 见 `.env.example` | Embedding 兜底配置；后台配置优先 |
| `DATABASE_CONFIG_PATH` | 容器内 `/app/config/database.json` | 后台数据库配置文件的路径 |

## 数据库配置（内置 / 本地 / 云数据库）

系统默认使用 compose 自带的 PostgreSQL，零配置即可运行。若要改用**自己搭建的本地 PostgreSQL**或**云厂商 RDS / 云数据库 PostgreSQL**，在管理后台「数据库配置」Tab 中操作：

1. 选择「使用外部数据库」，填写主机、端口（5432）、数据库名、用户名、密码、SSL 模式（云数据库通常选 `require`）。
2. 先点「测试连接」验证连通性；若提示缺少 `app_users` 表，再点「初始化表结构」让系统对目标库执行 Prisma 迁移。
3. 看到表结构就绪后点「保存配置」，然后重启：`./start.sh`（Windows 用 `docker compose -f docker-compose.yml -f docker-compose.external.yml up -d --build`）。

要点：

- **切换不会迁移数据**。旧库里的用户、文件、会话不会自动搬到新库；切换后看到的是目标库的数据，请确保目标库已初始化且有管理员账号可登录。
- **配置存在文件里而非数据库中**：路径为宿主机 `./config/database.json`（容器内 `/app/config/database.json`），密码用 AES-256-GCM 加密（密钥由 `JWT_SECRET` 派生），接口只返回脱敏值。这样换库后不会读不到配置。
- **应急恢复**：若外部库连不上导致无法登录后台，直接在服务器删除 `./config/database.json`，再执行 `docker compose up -d --build --force-recreate backend`，即回到内置库模式。
- **内置库按需启动**：外部模式下 `./start.sh` 会跳过内置 PostgreSQL 容器，节省资源；切回内置库后它会自动恢复。
- 连接串示例：本地库 `host.docker.internal`（Docker Desktop）或宿主机 IP；云数据库填 RDS 提供的连接地址，如 `rm-xxx.rds.aliyuncs.com`，SSL 选 `require`。

服务地址：

| 服务 | 地址 | 说明 |
| --- | --- | --- |
| Web | http://localhost:8080 | 前端页面，API 走同源 `/v1` |
| API | http://localhost:8080/v1 | 经 Nginx 转发到 backend |
| 健康检查 | `docker compose ps` | postgres / backend / ai-server 均带 healthcheck |

停止：`docker compose down`。数据保存在 `pgdata`、`backend-uploads`、`chroma-data`、`app-secrets` 四个卷中，不会因停止容器而删除。执行 `docker compose down -v` 会删除全部数据（包括自动生成的密钥，重启后重新生成，已签发的 Token 随之失效）。

## 主要接口

公开（无需 Token）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/v1/auth/login` | `{account, password}` 登录，返回 token 和角色 |

用户接口（需 `Authorization: Bearer <token>`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/v1/auth/me` | 当前用户资料 |
| POST | `/v1/files/precheck` / `/upload` | MD5 预检去重 / 单文件上传 |
| POST | `/v1/files/upload/chunked/*` | 分片上传：init / chunk / status / complete |
| GET | `/v1/files` / `/v1/files/:fileId/detail` | 文件列表 / 分块详情 |
| POST | `/v1/files/:fileId/ingest` / `/offload` | 派发入库 / 删除向量 |
| DELETE | `/v1/files/:fileId` | 删除文件 |
| GET | `/v1/files/events` | 入库事件 SSE |
| GET/POST/DELETE | `/v1/chat/sessions...` | 会话与消息管理 |
| POST | `/v1/chat/sessions/:id/completions` | 流式问答 SSE |

管理员接口（需 ADMIN 角色）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET/POST | `/v1/admin/users` | 用户列表（分页）/ 创建用户 |
| PATCH | `/v1/admin/users/:userId` | 改姓名 / 角色 / 启停 |
| POST | `/v1/admin/users/:userId/reset-password` | 重置密码 |
| DELETE | `/v1/admin/users/:userId` | 禁用用户（软删，保留历史数据） |
| GET/PUT | `/v1/admin/config` | 读取脱敏配置 / 保存配置 |
| POST | `/v1/admin/config/test` | 测试 LLM 或 Embedding 连通性 |

> 公开注册已关闭。系统保证至少保留一个启用的管理员，不能把最后一个管理员降级或禁用。

## 本地开发（不装 Docker）

1. 准备空的 PostgreSQL 数据库，把连接串写入 `backend-server/.env` 的 `DATABASE_URL`。
2. 三个子目录分别复制 `.env.example` 为 `.env`；本地直跑不经过 entrypoint，请手动设置 `JWT_SECRET` 与 `AI_SERVICE_SHARED_SECRET` 且两侧一致（管理员账号有默认值，可不填）。
3. 后端：

```bash
cd backend-server
npm install
npx prisma migrate deploy
npm run dev        # :3001，启动前自动创建引导管理员
```

4. AI 服务：`cd AI-server && python -m venv .venv && . .venv/Scripts/activate && pip install -r requirements.txt && python main.py`（:8000）
5. 前端：`cd client && npm install && npm run dev`（:5173），并把 backend 的 `CLIENT_ORIGIN` 设为该地址。

旧版 SQLite 迁移已归档在 `backend-server/prisma/legacy-sqlite-migrations/`，不会在 PostgreSQL 上执行。

## 已知边界

- 面向**企业内网私有部署**：未内置 SSO / 细粒度 RBAC / 审计日志；角色只有 ADMIN 与 USER 两级。如需对接企业身份系统，可在 `requireAuth` 处接入 OIDC。
- 一键部署使用**公开的内置管理员密码**（`13800138000` / `Admin@123456`）：仅限内网试跑，正式使用前必须改密或通过 `.env` 覆盖；数据库密码默认 `change-me`，生产环境务必一并修改。
- SSE 事件保存在 Node 进程内存，backend 多副本时需换 Redis pub/sub 或数据库轮询；当前按单副本设计。
- 文件使用本地卷存储，跨节点共享需替换为 S3/NAS。
- 数据库切换是**部署级**操作（保存配置后需重启容器生效），不是热切换；且不会自动迁移数据，跨库迁移需自行导出导入。
- **切换 Embedding 模型后必须重新上传并索引文档**：模型指纹不同，旧向量不会被检索命中（后台有提示）。
- 配置内存缓存 30 秒，多副本部署时后台改配置最长 30 秒后全体生效。

## License

MIT
