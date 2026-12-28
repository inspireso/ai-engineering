---
description: 聚合结果缓存设计，当前未实现
keywords: [缓存, cache, 聚合结果, Redis]
when_to_read: 实现聚合结果缓存
updated: 2026-12-19
---

# 缓存设计

## 目标

读多写少的聚合结果进 Redis，TTL 10 分钟。
