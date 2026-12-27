# AI 工程规范库

企业项目的 AI Agent 使用规范和最佳实践，可作为 Claude Code 插件或 git 子模块引入。

## 安装

### Claude Code 插件（推荐）

```bash
# 1. 注册 marketplace
claude plugin marketplace add https://github.com/inspireso/ai-engineering.git

# 2. 安装插件
claude plugin install ai-engineering@inspireso-marketplace
```

安装后所有 skills、commands、hooks 自动生效，命名空间为 `ai-engineering`。

**更新**：`claude plugin update ai-engineering@inspireso-marketplace`

### Git 子模块

适用于需要在项目中引入规范文件（如 `CLAUDE.md`）的场景。

```bash
git submodule add https://github.com/inspireso/ai-engineering.git .ai-standards
.ai-standards/scripts/install.sh --tool claude-code
```

Windows 用户使用 `install.ps1`。详情见 [scripts/](scripts/)。

> **注意**: 插件模式更简单，推荐优先使用。

## 目录结构

```
ai-engineering/
├── .claude-plugin/
│   ├── plugin.json          # 插件清单
│   └── marketplace.json     # Marketplace 索引
├── commands/                 # 斜杠命令
│   ├── qa.md
│   └── release.md
├── skills/                   # AI 技能
│   ├── database-design-best-practices/SKILL.md
│   ├── doc-gen/SKILL.md
│   ├── git-commit/SKILL.md
│   ├── git-push/SKILL.md
│   ├── golang-project-best-practices/SKILL.md
│   ├── init-java-project/SKILL.md
│   ├── java-best-practices/SKILL.md
│   ├── refactor/SKILL.md
│   ├── refactor-analysis/SKILL.md
│   ├── sync-docs/SKILL.md
│   └── using-inspire-framework/SKILL.md
├── hooks/                    # 钩子（Node ESM，需 Node 18+）
│   ├── hooks.json            # 插件 hook 声明（exec-form）
│   ├── hooks.mjs             # 统一入口（stop / pre-tool-use / permission-request / post-tool-use / user-prompt-submit）
│   ├── lib/tmp-rm-guard.mjs  # /tmp 删除安全判定（PreToolUse 与 PermissionRequest 共用）
│   └── tests/hooks.test.mjs  # node --test 回归测试
├── settings.json             # 参考配置（权限+环境变量；不会被插件自动加载）
├── shared/
│   └── AGENTS.md             # 公用 Agent 规范
├── tools/                    # 各工具特有配置
│   ├── claude-code/settings.json
│   ├── qoder/
│   └── trae/
├── scripts/                  # 安装和升级脚本
│   ├── install.sh
│   ├── install.ps1
│   ├── upgrade.sh
│   └── upgrade.ps1
```

## 包含内容

### Commands

| 命令 | 用途 |
|------|------|
| `/ai-engineering:qa` | 轻量 QA 测试流程（端到端浏览器 QA 走 gstack:qa） |
| `/ai-engineering:release` | 发布流程（合并、测试、CHANGELOG） |

### Skills

| 技能 | 用途 |
|------|------|
| `database-design-best-practices` | 数据库设计最佳实践（建表、索引、SQL 编写、ORM 映射审查） |
| `doc-gen` | 先大纲后生成的文档创建 |
| `git-commit` | 按 Conventional Commits 规范自动生成提交信息并提交 |
| `git-push` | 推送流程（合并远程 → squash 相同提交 → 代码审查 → 用户确认 → 推送） |
| `golang-project-best-practices` | Go 项目结构规范（目录布局、服务生命周期、API 设计） |
| `init-java-project` | Java 工程初始化（conf/sdk/srvhost/业务模块多模块骨架 + AGENTS.md 约束） |
| `java-best-practices` | Java 最佳实践（工具类优先级、包结构分层、RESTful 与 Redis 规约、编码规范） |
| `refactor` | 代码重构（保持行为不变的前提下简化、清理、去重） |
| `refactor-analysis` | 重构影响分析（跨文件依赖检查） |
| `sync-docs` | 知识库洁癖级同步（CLAUDE.md、README、docs/、记忆审查；docs 多时维护 `docs/INDEX.md` 渐进式索引） |
| `using-inspire-framework` | Inspireso Framework 开发指南（实体、服务、查询、事件） |

> TDD 流程由 superpowers 的 `test-driven-development` 提供；Java/Maven 的具体约定（工具类优先级、包结构、框架模式）见 `java-best-practices` 与 `using-inspire-framework`。

### Hooks

| 钩子 | 功能 |
|------|------|
| PreToolUse | 从 stdin JSON 解析 Bash 命令 token，拦截危险递归删除、`DROP TABLE`、force-push；Node 缺失时阻断（`onFailure: block`） |
| PermissionRequest | 对安全的 `/tmp` 简单 `rm` 自动 allow；其余命令不代答，仍走权限询问 |
| PostToolUse | 工具调用后处理（占位，可扩展） |
| Stop | 会话结束时有未提交变更则提醒同步文档（同一会话只提醒一次） |
| UserPromptSubmit | 检测疑似明文凭据并提示 |

所有 hooks 由单一 Node ESM 入口 `hooks/hooks.mjs` 实现，需要 **Node 18+ 且位于 `PATH`**，不再依赖 bash / python3。`onFailure` 需要 Claude Code v2.1.295+；更早版本不会执行该字段，此时依赖 hook 自身的 `exit 2`（`pre-tool-use` 的拦截路径）作为保护手段。

Windows 行为：`/tmp` 自动批准关闭，`rm` 统一走 `Bash(rm:*)` 权限询问；`pre-tool-use` 跳过 `/tmp` rm 守卫，但保留 `DROP TABLE` / force-push 拦截。PowerShell 命令不经过 `Bash` matcher，其权限由 PowerShell 规则管理。

## 支持的 AI 工具

| 工具 | 模式 |
|------|------|
| Claude Code | 插件（推荐）或子模块 |
| Trae | 子模块（实验性） |
| Qoder | 子模块（实验性） |
