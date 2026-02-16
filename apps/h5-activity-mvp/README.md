# h5-activity-mvp

本项目是一个本地 MVP：输入一句话，调用 Minimax M2.5（OpenAI 兼容请求规范）完成三阶段流程：

1. 需求解析（RequirementSpec）
2. 技术设计（PageBlueprint，server-driven UI）
3. 页面文案生成与 H5 渲染

## 架构

- `public/index.html`: 交互页面（展示协议与预览）。
- `src/server.js`: API + 协议编排 + 预览页服务。
- `src/minimax.js`: Minimax 调用与协议生成。
- `src/storage.js`: SQLite schema 与数据访问。

## SQLite Schema

`activities` 表：

- `id`: 主键
- `prompt`: 用户输入的一句话
- `title`: 生成活动标题
- `theme`: 生成风格
- `status`: `generating/completed/failed`
- `generated_html`: 最终 H5 页面 HTML
- `requirement_spec`: 需求协议 JSON 字符串
- `page_blueprint`: 页面协议 JSON 字符串
- `llm_raw`: 原始模型返回（JSON 字符串）
- `error_message`: 失败原因
- `created_at/updated_at`: 时间戳

## API

- `POST /api/requirements/parse`
  - body: `{ "prompt": "一句话活动需求" }`
  - returns: `RequirementSpec`
- `POST /api/design/compose`
  - body: `{ "requirementSpec": { ... } }`
  - returns: `PageBlueprint`
- `POST /api/generate`
  - body: `{ "prompt": "一句话活动需求" }`
  - returns: 最终文案 + `RequirementSpec` + `PageBlueprint` + `previewUrl`
- `GET /api/activities`
- `GET /api/activities/:id`
- `GET /preview/:id`

## 运行

```bash
cp .env.example .env
pnpm install
pnpm --filter h5-activity-mvp dev
```

## 环境变量

- `MINIMAX_API_KEY`: Minimax API Key（推荐）
- `minimax_apikey`: 兼容容器注入的 lowercase key 名称
- `MINIMAX_MODEL`: 模型名（默认 `MiniMax-M2.5`）
- `MINIMAX_OPENAI_ENDPOINT`: OpenAI 兼容 Chat Completions 接口地址（默认 `https://api.minimax.chat/v1/chat/completions`）
- `MINIMAX_ENDPOINT` / `MINIMAX_API_ENDPOINT`: 历史兼容别名

## Demo 脚本验证请求链路

```bash
node scripts/minimax-openai-demo.mjs
```

该脚本会使用 OpenAI 兼容请求格式调用 Minimax M2.5，并打印返回的 `choices[0].message.content`。
