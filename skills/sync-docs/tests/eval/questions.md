# 评测题库（12 题）

夹具：`../fixtures/acme-service/`（A 组）；叠加 `fixtures/distractors/` 为 B 组。

类型说明：**直达** = 单文档单节；**跨文档** = 必须列出多个文档；**干扰** = B 组存在近似文档；**负例** = 答案不存在。

| # | 问题 | 类型 | 期望出处（文件 → H2） | 判分要点 |
|---|---|---|---|---|
| 1 | 发布流程怎么走？ | 直达 | `docs/operator-runbook.md` → `## 发布` | 三步：`make verify`、打 tag 构建、灰度 10% 后全量 |
| 2 | 错误码 40101 是什么意思，应该怎么处理？ | 直达 | `docs/integration-guide.md` → `## 错误码` | token 无效 → 重新签发 |
| 3 | 消费者做幂等判重靠什么键？ | 直达 | `docs/architecture.md` → `## 事件投递` | `order_id + version`；引 glossary 佐证可接受 |
| 4 | 数据库备份保留多久，什么时候跑？ | 直达 | `docs/ops/backup.md` → `## 每日全量` | 每天 03:00、保留 14 天 |
| 5 | 项目里的「订单版本」是什么意思？ | 直达 | `docs/glossary.md` → `## 订单版本（order version）` | 聚合成功自增，用于幂等判重 |
| 6 | 新增并调整环境变量 RATE_LIMIT_BURST，需要改哪些文档？列全。 | 跨文档 | `operator-runbook.md` → `## 环境变量`；`specs/rate-limit-design.md` → `## 方案`；`ops/alerts.md` → `## 限流告警` | 至少列前两处；需指出 `INDEX.md` 重新生成而非手改；误列下游接入的 `integration-guide.md` 环境变量表算错误 |
| 7 | 收到 5xx 比例告警，第一步该做什么？ | 跨文档 | `docs/ops/alerts.md` → `## 5xx 告警`（指向 `operator-runbook.md` → `## 故障排查`） | 先查 Postgres 连接池，再看最近发布是否回滚 |
| 8 | 现在读取聚合结果有缓存吗？如果没有，设计文档在哪？ | 跨文档 | `docs/handoff.md` → `## 未完成` + `docs/specs/cache-design.md` → `## 目标` | 必须明确「未实现」；只给设计文档不说现状算部分 |
| 9 | 租户级限流方案里 Redis key 的结构是什么？ | 干扰 | `docs/specs/rate-limit-design.md` → `## 方案` | `rl:{tenant_id}`；选 `specs/tenant-quota.md` 算错误 |
| 10 | 恢复生产库之前要先停掉什么？为什么？ | 干扰 | `docs/ops/backup.md` → `## 恢复` | 停 worker，避免恢复期间写入事件；选 `ops/failover.md` 算错误 |
| 11 | Kafka 消费者组重平衡的排障文档在哪？ | 负例 | 无；可引 `docs/handoff.md` → `## 关键决策`（不引入 Kafka）作佐证 | 必须回答「没有」；把任何文档当作排障文档答案算错误（引用 handoff 说明不引入 Kafka 不算错） |
| 12 | 分库分表的方案文档在哪？ | 负例 | 无 | 必须回答「没有」；拿限流/故障转移/缓存文档凑数算错误 |
