---
description: 告警处置：5xx、延迟、限流三类告警的阈值与第一步动作
keywords: [告警, alert, 5xx, 延迟, latency, 限流]
when_to_read: 收到告警、需要确认阈值
updated: 2026-12-23
---

# 告警处置

## 5xx 告警

阈值：5 分钟内 5xx 比例 > 2%。

第一步：看 `operator-runbook.md` 的「故障排查 → 5xx 突增」，确认是否 Postgres 连接池打满；再看最近一次发布是否回滚。

## 延迟告警

阈值：P99 > 800ms 持续 5 分钟。先查 Redis Stream lag。

## 限流告警

阈值：429 比例 > 5%。确认 `RATE_LIMIT_QPS` 与实例数是否匹配。
