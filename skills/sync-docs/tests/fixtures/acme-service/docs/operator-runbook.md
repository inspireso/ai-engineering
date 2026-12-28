---
description: 线上运维手册：发布、冒烟、故障排查与环境变量清单
keywords: [运维, runbook, 发布, 冒烟, 排查, 环境变量, 限流]
when_to_read: 发布上线、处理线上告警、修改环境变量
updated: 2026-12-23
---

# 运维手册

## 发布

1. `make verify`
2. 打 tag 后由流水线构建镜像
3. 灰度 10% 观察 10 分钟再全量

## 冒烟

```bash
curl -sf $ACME_BASE_URL/healthz
```

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `RATE_LIMIT_QPS` | `200` | 单实例限流 QPS |
| `RATE_LIMIT_BURST` | `400` | 限流突发桶容量 |
| `REDIS_URL` | 无 | Redis 连接串 |

## 故障排查

- **5xx 突增**：先看 `ops/alerts.md` 的 5xx 告警小节，再检查 Postgres 连接池是否打满（`pg_stat_activity`）。
- **聚合延迟**：检查 Redis Stream 消费组 lag。
- **限流误触发**：确认 `RATE_LIMIT_QPS` 是否随实例数同步调整。
