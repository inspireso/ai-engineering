---
description: 交接说明：已完成能力、未完成事项与关键决策
keywords: [交接, handoff, 已完成, 待办, 决策]
when_to_read: 接手项目、评估当前完成度
updated: 2026-12-24
---

# 交接说明

## 已完成

- 订单聚合主链路（2026-11-30）
- 事件投递 at-least-once + 幂等消费（2026-12-10）
- 限流中间件按实例 QPS 生效（2026-12-18）

## 未完成

- 聚合结果缓存（设计见 `docs/specs/cache-design.md`）
- 限流按租户维度拆分（设计见 `docs/specs/rate-limit-design.md`）

## 关键决策

- 事件只走 Redis Stream，不引入 Kafka：当前量级不需要。
