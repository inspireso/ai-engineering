# sync-docs 场景级测试

真实文件系统 + 真实子进程，不使用 mock。每个用例把 `fixtures/acme-service` 复制到系统临时目录，做最小修改后调用 `../scripts/docs-index.mjs`，断言退出码与输出。

## 运行

```bash
node --test skills/sync-docs/tests/e2e.test.mjs
node --test skills/sync-docs/scripts/docs-index.test.mjs   # 脚本级单测
```

## 夹具

`fixtures/acme-service/` 是一个可索引的最小项目：9 篇文档、`docs/ops/` 与 `docs/specs/` 两个子目录、`CLAUDE.md` 带「深入文档」指针表指向 `docs/INDEX.md`。提交时**不含** `INDEX.md`，由场景自己生成。

## 场景

| # | 断言 |
|---|---|
| 1 | 无索引 → `--write` → `--check` 通过；重复渲染字节一致 |
| 2 | `--missing` 精确列出缺 `keywords` 的文档 |
| 3 | frontmatter 块标量按解析失败处理（fail-closed） |
| 4 | 非生成索引拒绝覆盖，`--force` 才写；缺生成标记时 `--check` 失败 |
| 5 | 正文改动被识别为索引过期，`--write` 后新 H2 进入索引 |
| 6 | 不可读目录记录 `EACCES`，`--json` 保持单行合法（Windows 跳过） |
| 7 | 索引超 200 行时 stderr 告警，stdout 不污染 |
| 8 | `.index.json` 提供元数据；非法条目被忽略但仍让 `--check` 失败 |
| 9 | **已知缺口**：删除 L0 指针后 `--check` 仍通过 |
| 10 | **已知缺口**：泛词 `keywords` 也能通过 |
| 11 | 脚本不按阈值豁免，单篇文档也要求索引 |
| 12 | `--check-readme`：README 导航表覆盖全部文档；悬空链接报错 |

场景 9、10 断言的是当前行为，用来锁住缺口：修复后请把断言改为期望失败。

## Agent 评测

`eval/` 放真实 agent 的渐进式披露评测（12 题 + 干扰夹具 + 历史结果），人工运行、不进 CI。协议见 `eval/README.md`。
