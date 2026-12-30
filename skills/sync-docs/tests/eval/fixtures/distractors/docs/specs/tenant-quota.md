---
description: 租户配额与限流阈值的旧版设计，已被 rate-limit-design 取代
keywords: [租户, 配额, 限流, rate limit, 旧版]
when_to_read: 了解历史配额方案
updated: 2026-09-01
---

# 租户配额（旧版）

## 方案

按租户配置静态配额，超配额直接拒绝，未使用令牌桶。

> 本方案已被 `docs/specs/rate-limit-design.md` 取代，仅作历史参考。
