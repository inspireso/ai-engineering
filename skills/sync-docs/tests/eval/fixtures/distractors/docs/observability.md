---
description: 观测体系：指标采集、日志规范与告警接入方式
keywords: [可观测性, observability, 指标, 日志, 告警, 5xx, 延迟]
when_to_read: 接入监控、新增告警规则
updated: 2026-12-05
---

# 可观测性

## 指标

核心指标：请求量、5xx 比例、P99 延迟、Redis Stream lag。

## 告警接入

新增告警先定义 SLI，再在告警平台登记阈值，阈值变更需评审。
