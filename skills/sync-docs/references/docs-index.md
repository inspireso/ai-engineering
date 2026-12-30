# docs/INDEX.md 渐进式索引

## 何时生成

- `docs/**/*.md`（排除 `INDEX.md` 与隐藏文件）≥ 8 篇；
- 或 ≥ 6 篇且分布在 ≥ 2 个子目录；
- 或 `docs/INDEX.md` 已存在（无论数量，持续维护）；
- 低于阈值且无索引时跳过：README 的文档表足够。

## 三层披露

| 层 | 内容 | 作用 |
|---|---|---|
| L0 | `CLAUDE.md` / `AGENTS.md` 的「深入文档」指针表指向 `docs/INDEX.md`（只写一次） | 零成本入口 |
| L1 | `INDEX.md` 每个条目：标题、摘要、关键词、章节地图、何时读、更新时间 | 决定读哪一篇 |
| L2 | 按条目的 H2 标题定位，用 `Read offset/limit` 只读那一节 | 决定读哪一段 |

## 元数据

优先在每篇文档写 frontmatter；不想改每篇文档时，集中放 `docs/.index.json`。frontmatter 同名字段优先于 JSON。

| 字段 | 必填 | 说明 |
|---|---|---|
| `title` | 否 | 缺省取 H1，再缺省取文件名 |
| `description` | 是 | 1–2 句，说明这篇讲什么 |
| `keywords` | 是 | 3–8 个，含中英同义词与高区分度术语 |
| `when_to_read` | 否 | 回答什么问题，或什么任务该读 |
| `updated` | 否 | `YYYY-MM-DD` |

frontmatter 只支持简单标量、行内数组与块数组（块数组项可缩进，也可与键同缩进）；不支持 `|` / `>` 块标量，遇到时按解析失败处理（fail-closed）。

支持行内 `#` 注释：`#` 前必须是行首或空白；引号内的 `#` 保留（如 `title: C#`、`description: "a # b"`）。

frontmatter 示例：

```yaml
---
title: 架构
description: 服务分层、请求链路与事件投递模型
keywords: [分层架构, 事件驱动, Outbox, 幂等, architecture]
when_to_read: 改跨模块调用、排查数据一致性
updated: 2026-12-27
---
```

集中元数据示例（`docs/.index.json`）：

```json
{
  "version": 1,
  "summary": "服务端文档导航",
  "reading_order": ["docs/architecture.md", "docs/integration-guide.md"],
  "docs": {
    "docs/architecture.md": {
      "title": "架构",
      "description": "服务分层、请求链路与事件投递模型",
      "keywords": ["分层架构", "事件驱动", "Outbox"],
      "when_to_read": "改跨模块调用、排查数据一致性",
      "updated": "2026-12-27"
    }
  }
}
```

## 脚本

`scripts/docs-index.mjs`（Node，跨平台，无依赖）：

```text
node <skill 目录>/scripts/docs-index.mjs [--root <repo>] [--docs <dir>] [--index <file>]
    [--write | --check | --missing] [--force] [--json]
```

- `--missing`：列出缺 `description` 或 `keywords` 的文档，一行一个，退出 0。
- `--write`：渲染并写入 `INDEX.md`。`INDEX.md` 已存在且没有生成标记时拒绝，除非 `--force`。
- `--check`：默认；校验元数据、JSON 引用、`INDEX.md` 是否最新；有问题退出 1。
- `--json`：输出结构化结果（`ok` / `docs` / `missing` / `issues`），便于脚本消费。
- 索引超过 200 行时向 stderr 警告（`--json` 下也保留），建议按目录拆分。
- 阈值由 `sync-docs` 流程判断；脚本不按阈值豁免，直接运行 `--check` 会校验 `docs/` 下所有 Markdown。
- 任意目录下名为 `INDEX.md` 的文件（不区分大小写）视为索引文件，不进入扫描；按目录拆分时对每个子目录单独运行脚本。
- 测试：`tests/e2e.test.mjs` 用真实夹具 `tests/fixtures/acme-service/` 跑 11 个场景（含两个已知缺口），说明见 `tests/README.md`。
- Agent 评测：`tests/eval/` 的 12 题 + 干扰夹具，人工复跑；实测显示小语料（9–12 篇）下索引是净成本，收益需在更大语料上验证，见 `tests/eval/results/`。

生成标记固定为：

```html
<!-- 由 skills/sync-docs/scripts/docs-index.mjs 生成，请勿手工编辑 -->
```

## 增量流程（sync-docs 内）

1. `git diff --name-only <last-sync-ref> -- docs` 取本次变更的文档；再跑 `--missing` 取新文档。
2. 只读这些文档，生成/更新 frontmatter 或 `docs/.index.json`；一次超过 5 篇按目录分批交给子代理。
3. `--write` 渲染，`--check` 验收。
4. 不重写全量索引；脚本渲染幂等，语义内容进 git 可 review。

## 质量约束

- `description` ≤ 2 句；`keywords` 3–8 个，避开「配置、使用、说明」这类泛词。
- `keywords` 用项目里真实出现的术语，中英并列（发布/release、接入/integration）。
- `when_to_read` 写成问题或任务（「排查数据一致性」「新增环境变量」）。
- 章节地图只取 H2，最多 8 个；由脚本自动提取，不手写。识别 ATX（`## `）与 setext（文本下一行 `----`）二级标题；围栏代码块需同字符且长度不短于开启围栏才关闭，块内标题不计入；空行后的 `---` 不视为 setext。
- 不抄正文或首段；索引是路由表，不是第二份文档。
- `INDEX.md` 由脚本生成，不手工编辑；确需手写时先移除生成标记，并停止自动维护。

## 失败处理

- frontmatter 解析失败：按缺元数据处理，`--check` 报错；修好再渲染。
- JSON 条目指向不存在或 `docs/` 外的文件：`--check` 报错，渲染时忽略该条目。
- `INDEX.md` 无生成标记：视为人工索引，`--write` 拒绝；用户确认后才用 `--force`。
- 文档、子目录或索引不可读：记录含错误码的 issue 并跳过该文件/目录；`--check` 失败，`--write` 遇到无法读取的现有索引时拒绝覆盖，`--json` 仍输出单行合法 JSON。
- 文档数少于阈值：不生成索引，保持 README 文档表即可。
