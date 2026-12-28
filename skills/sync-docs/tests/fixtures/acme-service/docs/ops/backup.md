---
description: 备份与恢复：Postgres 每日全量、恢复演练步骤
keywords: [备份, backup, 恢复, restore, Postgres]
when_to_read: 执行备份、做恢复演练
updated: 2026-12-15
---

# 备份与恢复

## 每日全量

每天 03:00 由 cron 执行 `pg_dump`，保留 14 天。

## 恢复

1. 停 worker，避免恢复期间写入事件
2. `pg_restore` 到新库
3. 校验订单数与最新版本号
4. 切流后恢复 worker
