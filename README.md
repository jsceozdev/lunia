# Lunia Monorepo

这是一个以 `pnpm workspace` 组织的 monorepo，当前包含一个本地可运行的 MVP 子项目：

- `apps/h5-activity-mvp`: 一句话智能生成 H5 活动页（Minimax + SQLite）。

## 快速开始

```bash
pnpm install
cp apps/h5-activity-mvp/.env.example apps/h5-activity-mvp/.env
pnpm dev
```

访问：`http://localhost:3000`
