---
description: 项目术语表：聚合、订单版本、投递语义
keywords: [术语, glossary, 聚合, 版本, 幂等]
when_to_read: 看到不熟悉的项目名词
updated: 2026-12-01
---

# 术语表

## 聚合（aggregate）

把同一用户的多笔订单合并成一条履约单的动作。

## 订单版本（order version）

每次聚合成功自增，用于消费者幂等判重。
