---
description: 限流按租户维度拆分的设计方案，含令牌桶参数与降级策略
keywords: [限流, rate limit, 租户, 令牌桶, 降级]
when_to_read: 实现租户级限流、调整限流参数
updated: 2026-12-19
---

# 限流拆分设计

## 现状

当前限流是实例级，`RATE_LIMIT_QPS` 按实例数均分。

## 目标

按租户维度独立配额，避免大租户挤占小租户。

## 方案

Redis 令牌桶，key 为 `rl:{tenant_id}`，容量复用 `RATE_LIMIT_BURST`。
