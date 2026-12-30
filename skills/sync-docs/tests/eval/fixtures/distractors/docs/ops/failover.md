---
description: 数据库与 Redis 故障转移流程，含切换判定、回切与连接串改写
keywords: [故障转移, failover, 5xx, 主库切换, 灾备, 回切]
when_to_read: 主库异常、需要灾备切换
updated: 2026-12-10
---

# 故障转移

## 判定

主库连续 3 次心跳失败即判定故障，同时通常伴随 5xx 比例告警。

## 切换

1. 提升备库为主库
2. 改写数据库连接串与 `REDIS_URL`
3. 恢复 worker 消费
