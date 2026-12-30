---
name: release
description: 发布流程 - 合并代码、测试、构建、版本号变更、记录发布内容并打 tag
argument-hint: [branch]
---

# Release Command

执行发布流程（以下各步骤为意图级约束——描述目标与约束，AI agent 可根据项目上下文自行选择最佳方式执行）：

1. 确认工作区干净且与远程同步；当前分支即发布目标分支。不满足则停止并提示
2. 确认 review 完成（当前分支变更已通过 `/code-review`，含审查后的修复）；若 review 产生代码修改，需在修改后执行步骤 3 的测试
3. 执行项目测试（Claude plugin: `node --check hooks/hooks.mjs`、`node --check hooks/lib/tmp-rm-guard.mjs`、`node --test hooks/tests/hooks.test.mjs`、`node --test skills/sync-docs/scripts/docs-index.test.mjs`、`node --test skills/sync-docs/tests/e2e.test.mjs`，并用 `jq empty` 校验所有 JSON 文件），要求退出码为 0；失败则立即停止发布流程
4. （可选）执行 `/simplify` 简化代码；若执行，重新运行步骤 3 的测试确保通过
5. 将 `<branch>` 合并到当前分支（未指定时自动检测主分支 main/master）；若源分支与当前分支相同（如直接在 main 上发版）则跳过合并，否则执行合并（保留合并历史）。若合并产生冲突，尝试分析并解决，解决后继续流程；若冲突过于复杂无法可靠解决，再停止并提示用户手动处理
6. 若执行了合并，再次运行步骤 3 的测试，确保合并未引入回归；失败则询问用户是否回退合并
7. 执行项目构建（Claude plugin: 无构建步骤，跳过），确保可构建；失败则立即停止
8. 检测项目类型，读取当前版本号，按版本号建议规则给出建议版本，用户确认或修改后执行对应类型的版本号变更；确认版本号后检查 tag 是否已存在，存在则停止并询问用户
9. 按现有格式修改 `CHANGELOG.md`，记录发布内容
10. 按 git 提交规范（遵循 `git-commit` skill）将版本号变更与 CHANGELOG 一并提交（仅提交版本号文件与 `CHANGELOG.md`），并创建 annotated tag `v<版本>`；创建后复核 tag 已生成，失败则停止并提示
11. 提示用户是否推送到远程（显示当前分支与远程追踪分支及待推送内容），用户确认后分别推送分支与 tag；若分支推送成功但 tag 推送失败，提示"远程分支已推送但 tag 未推送，发版不完整"并给出重试命令
12. 输出发布清单：
    - DONE：版本号、CHANGELOG、本地提交、tag、分支推送、tag 推送，逐项标注实际状态
    - PENDING/BLOCKED：待执行的手工发布、待验证的部署项、被权限或策略阻塞的步骤；没有则明确写「无」

## 使用

```
/release [branch]
```

- branch：可选，要合并到当前分支的源分支；省略时自动检测主分支（main 或 master）

## 版本号建议规则

读取当前版本号，按以下默认规则给出建议版本，用户确认或修改后执行版本号变更：

- 当前为预发布/快照版本（如 `1.2.3-SNAPSHOT`、`1.2.3-beta.1`）→ 建议发正式版 `1.2.3`
- 当前为正式版本（如 `1.2.3`）→ 建议下一版本 `1.2.4`（默认 patch+1；含新功能可 minor+1，含破坏性变更可 major+1）

根据项目类型执行版本号变更（版本号变更统一交由步骤 10 提交与打 tag，此处仅修改版本号）：

### Maven 项目（存在 `pom.xml`）

- 读取 `pom.xml` 的 `<version>`；若为属性引用（如 `${revision}`）则解析对应属性
- SNAPSHOT 发版：去掉 SNAPSHOT 后缀
- 下一版本：设置新版本号
- 多模块项目同步更新所有子模块

### npm 项目（存在 `package.json`）

- 读取 `package.json` 的 `version` 字段
- 更新版本号；不自动提交与打 tag（使用 `--no-git-tag-version`，版本号变更交由步骤 10 统一处理）

### Claude plugin 项目（存在 `.claude-plugin/plugin.json`）

- 读取 `.claude-plugin/plugin.json` 的 `version` 字段
- 直接编辑该字段更新版本号
