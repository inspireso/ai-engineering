---
description: 下游系统接入 acme-service 的 API 速查、鉴权与错误码
keywords: [接入, 集成, integration, API, 鉴权, 错误码, webhook]
when_to_read: 新增接入方、联调接口、排查 4xx
updated: 2026-12-22
---

# 接入指南

## 鉴权

请求头 `Authorization: Bearer <token>`，token 由运营后台签发。

## API 速查

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/v1/orders/aggregate` | 提交订单并触发聚合 |
| GET | `/v1/orders/{id}` | 查询聚合结果 |

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ACME_BASE_URL` | 无 | 下游调用地址，由接入方自填 |
| `ACME_TOKEN` | 无 | 接入 token |

## 错误码

| 码 | 含义 | 处理建议 |
|---|---|---|
| 40101 | token 无效 | 重新签发 |
| 42901 | 触发限流 | 退避重试 |
