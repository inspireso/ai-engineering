# 文档导航：README 表优先，INDEX 按需

## 默认做法：README 文档导航表 + AGENTS.md 指路

**默认不生成 `docs/INDEX.md`。** 两层就够：

- `CLAUDE.md` / `AGENTS.md` 写一句：文档在 `docs/`，需要时按目录与关键词检索，只读命中章节；导航表见 `README.md`；发现文档与事实不符就地更新或明确告知。
- `README.md` 的「文档」一节用三列表（路径链接 | 内容 | 何时读）覆盖 `docs/**/*.md`，给人看，也给 agent 一个总体印象。

规模超过约 30 篇时拆成子目录 README（`docs/ops/README.md`、`docs/specs/README.md`），而不是回到 `INDEX.md`：根 README 链接子 README 即视为覆盖该子树；子目录校验用 `--check-readme --readme docs/ops/README.md`（作用域限定在该目录）。

**机械校验**：`--check-readme`（默认模式）要求每个 `docs/**/*.md` 在 README（`--readme` 可改）里被链接覆盖，README 中指向 docs 的悬空链接报错；围栏代码、行内代码与 HTML 注释中的内容不算链接。

## 什么时候才建 `docs/INDEX.md`（特例）

只有满足以下任一条才建；否则不建：

- 问题词汇与文档用词不重叠（语义型检索，`grep` 搜不到）；
- 主要读者是人类，需要生成的章节地图；
- 超长文档需要按 H2 定位单节；
- 运行环境中的 agent 没有全文搜索能力；
- 已有 `INDEX.md`（无论数量，持续维护）。

### 价值定位：发现性投资，不是省 token

索引解决的是「不知道有哪些文档 / 不知道什么任务该读哪篇 / 长文档该读哪一节」。

它**不承诺降低读取量**。`tests/eval/results/` 的实测：9 篇时 2.5 倍（A 组）/ 3.4 倍（B 组），30 篇 3.2 倍，60 篇 5.3 倍。成本结构：

- 索引组 ≈ `63 + 7.2 × N` 行/题（N 为文档数；含每题重读 CLAUDE.md 与正文）
- 无索引组 ≈ `13 + f × 24.5 × N` 行/题（f = 每题需通读的语料比例，实测 6%–12%）
- 拐点 `f ≥ (50 + 7.2N) / (24.5N)`，即 N=30–60 时约 **33%–36%**：只有典型问题必须读掉约三成语料时，索引才在成本上回本

在可全文检索的 Markdown 语料上，索引是净成本；值得建它的理由只有发现性、语义路由（`when_to_read`）和按 H2 定位长文档。

## 三层披露（仅在启用 INDEX 时）

| 层 | 内容 | 作用 |
|---|---|---|
| L0 | `CLAUDE.md` / `AGENTS.md` 的「深入文档」指针表指向 `docs/INDEX.md` | 零成本入口 |
| L1 | `INDEX.md` 每个条目：标题、摘要、关键词、章节地图、何时读、更新时间 | 决定读哪一篇 |
| L2 | 按条目的 H2 标题定位，用 `Read offset/limit` 只读那一节 | 决定读哪一段 |

## 元数据（INDEX 模式）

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
node <skill 目录>/scripts/docs-index.mjs [--root <repo>] [--docs <dir>] [--index <file>] [--readme <file>]
    [--write | --check | --missing | --check-readme] [--force] [--json]
```

- `--check-readme`：**默认模式**（不带参数即此模式）。校验 `README.md`（`--readme` 指定）是否链接覆盖每个 `docs/**/*.md`，以及是否指向不存在的文档；外部链接、锚点、docs 外链接、`INDEX.md`、已存在的非 Markdown 资源忽略；frontmatter / `.index.json` 问题不影响该模式。有问题退出 1。
- `--missing`：列出缺 `description` 或 `keywords` 的文档，一行一个，退出 0（仅 INDEX 模式需要）。
- `--write`：渲染并写入 `INDEX.md`（仅特例）。`INDEX.md` 已存在且没有生成标记时拒绝，除非 `--force`。
- `--check`：INDEX 模式校验：元数据、JSON 引用、`INDEX.md` 是否最新；有问题退出 1。
- `--json`：输出结构化结果（`ok` / `docs` / `missing` / `issues`），`--check-readme` 下 `missing` 是未在 README 出现的文档；便于脚本消费。
- 索引超过 200 行（约 28 篇）时向 stderr 警告（`--json` 下也保留），必须按目录拆分。
- 脚本不按阈值豁免：直接运行 `--check` / `--check-readme` 会校验 `docs/` 下所有 Markdown。
- 任意目录下名为 `INDEX.md` 的文件（不区分大小写）视为索引文件，不进入文档扫描；按目录拆分时对每个子目录单独运行脚本。
- 测试：`tests/e2e.test.mjs` 用真实夹具 `tests/fixtures/acme-service/` 跑场景测试，说明见 `tests/README.md`。
- Agent 评测：`tests/eval/` 的 12 题 + 干扰夹具，人工复跑；实测见 `tests/eval/results/`。

生成标记固定为：

```html
<!-- 由 skills/sync-docs/scripts/docs-index.mjs 生成，请勿手工编辑 -->
```

## 增量流程（sync-docs 内）

默认（README 导航表）：

1. `git diff --name-only <last-sync-ref> -- docs` 取本次变更的文档，新增文档补进 README 导航表。
2. `--check-readme` 验收。

INDEX 模式（特例）：

1. 取变更文档；再跑 `--missing` 取新文档。
2. 只读这些文档，生成/更新 frontmatter 或 `docs/.index.json`；一次超过 5 篇按目录分批交给子代理。
3. `--write` 渲染，`--check` 验收。
4. 不重写全量索引；脚本渲染幂等，语义内容进 git 可 review。

## 质量约束

- README 导航表的「何时读」写成任务或问题（「修改跨模块调用」「新增环境变量」）；「内容」一句话，不抄正文。
- INDEX 模式下：`description` ≤ 2 句；`keywords` 3–8 个，避开「配置、使用、说明」这类泛词；用项目里真实出现的术语，中英并列（发布/release、接入/integration）；章节地图只取 H2，最多 8 个，由脚本自动提取；不抄正文。
- `INDEX.md` 由脚本生成，不手工编辑；确需手写时先移除生成标记，并停止自动维护。

## 失败处理

- README 缺失：`--check-readme` 报错并列出全部未覆盖文档。
- README 链接指向不存在文档：`--check-readme` 报错；修表或补文档。
- frontmatter 解析失败：按缺元数据处理，`--check` 报错；修好再渲染。
- JSON 条目指向不存在或 `docs/` 外的文件：`--check` 报错，渲染时忽略该条目。
- `INDEX.md` 无生成标记：视为人工索引，`--write` 拒绝；用户确认后才用 `--force`。
- 文档、子目录或索引不可读：记录含错误码的 issue 并跳过该文件/目录；验收模式失败，`--write` 遇到无法读取的现有索引时拒绝覆盖，`--json` 仍输出单行合法 JSON。
