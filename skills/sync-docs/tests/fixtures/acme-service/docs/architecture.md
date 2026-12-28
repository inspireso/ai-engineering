---
description: 服务分层、订单聚合链路与事件投递模型
keywords: [架构, 分层, 订单聚合, 事件驱动, architecture, layering]
when_to_read: 修改跨模块调用、排查数据一致性
updated: 2026-12-20
---

# 架构

## 分层

- `cmd/acme`：装配依赖、启动 HTTP 服务。
- `internal/api`：路由与 DTO。
- `internal/service`：订单聚合编排，只依赖 repository 接口。
- `internal/repo`：Postgres 与 Redis 访问。
- `internal/worker`：事件投递与重试。

依赖方向单向：api → service → repo，反向调用通过事件。

## 订单聚合链路

请求先落 `api`，聚合规则在 `service/aggregate.go`，结果写 Postgres 后发一条 `OrderAggregated` 事件到 Redis Stream。

## 事件投递

worker 采用 at-least-once；消费者按 `order_id + version` 幂等。
