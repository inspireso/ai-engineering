# Changelog

## 1.4.2 (2026-12-30)

### 新增

- `sync-docs` 新增场景级测试与夹具：`tests/e2e.test.mjs` 用真实文件系统与子进程跑 `docs-index.mjs` 场景（含 `--check-readme` 导航校验），Windows CI 接入
- 新增渐进式披露评测套件 `tests/eval/`：12 道题、干扰夹具覆盖层、运行协议与 N=9/30/60 实测结果（人工运行，不进 CI）
- `docs-index.mjs` 新增 `--check-readme`（默认模式）与 `--readme`：校验 README 导航表覆盖全部 `docs/**/*.md`、悬空链接报错；支持子目录 README 作用域与根 README 子树覆盖；忽略 frontmatter / `.index.json` 问题与已存在的非 Markdown 资源

### 变更

- `sync-docs` 默认不再建 `docs/INDEX.md`：改为 `AGENTS.md` 指路 + `README.md` 文档导航表 + 关键词检索；索引仅在语义检索、人类阅读、超长文档定位、无搜索能力的 agent 或已存在时启用；取消原「≥8 篇 / ≥6 篇且 ≥2 子目录」阈值。实测 9–60 篇语料下索引组读取量是无索引组的 2.5–5.3 倍，索引是发现性投资，不承诺省 token
- 根目录 `CLAUDE.md` 改为 `@AGENTS.md` 引用，新增 `AGENTS.md` 文档与检索约定
- `release` 命令测试步骤补跑 `docs-index` 单测与场景测试

### 修复

- `--check-readme` 链接提取跳过围栏代码、行内代码与 HTML 注释，支持相邻链接、徽章与引用式链接；场景测试兼容 CRLF 检出

## 1.4.1 (2026-12-27)

### 修复

- `sync-docs` 的 `docs/INDEX.md` 索引脚本边界修复：frontmatter 支持行内 `#` 注释（引号内保留）；fenced code 按字符与长度匹配关闭；支持 setext H1/H2；阅读顺序链接 label 转义 `\`、`[`、`]`；不可读文件/目录/索引记录带错误码的 issue，`--json` 仍输出单行合法 JSON，`--write` 拒绝覆盖不可读索引；测试增至 25 项

## 1.4.0 (2026-12-27)

### 新增

- `sync-docs` 新增 `docs/INDEX.md` 渐进式索引：docs 达到阈值（≥ 8 篇，或 ≥ 6 篇且 ≥ 2 个子目录）时，按 frontmatter（`description` / `keywords` / `when_to_read` / `updated`）或 `docs/.index.json` 生成带摘要、关键词、H2 章节地图与阅读顺序的索引；新增 `scripts/docs-index.mjs`（`--missing` / `--write` / `--check`）与阈值、schema、增量流程说明

### 变更

- hooks 从 bash + python3 迁移到单一 Node ESM 入口：`hooks/hooks.mjs` 按事件分发（stop / pre-tool-use / permission-request / post-tool-use / user-prompt-submit），`hooks/lib/tmp-rm-guard.mjs` 提供纯函数守卫；`PreToolUse` rm 判定改为 token 解析（`man /bin/rm -rf` 不再误杀，`$(rm -rf ...)`、反引号等复合命令仍 fail-closed 进入守卫）；`hooks.json` 改为 exec-form，仅 `PreToolUse` 配置 `onFailure: block`。测试改为 `node --test hooks/tests/hooks.test.mjs`，原 shell 测试与 bash/python 实现已删除。hooks 需要 Node 18+ 且位于 PATH；Windows 上 `/tmp` 自动批准关闭，`rm` 走 `Bash(rm:*)` 权限询问，PowerShell 命令不经过 `Bash` matcher，其权限由 PowerShell 规则管理。
- 移除 `review-fix-pipeline` skill：审查与修复统一走内置 `/code-review`（含 `--fix` 与审查 pass），测试执行遵循通用开发规范；同步更新 release、git-push、git-commit、init-java-project 与 README 中的引用

## 1.3.1 (2026-12-15)

### 修复

- `hooks/pre-tool-use.sh` 新增 `/tmp` 删除例外：仅当整条命令为简单命令、直接调用 `rm`（可带 `command` 前缀；程序名须为裸 `rm`，或 realpath 属于 `/bin/rm`、`/usr/bin/rm` 的绝对路径，`./rm`、`subdir/rm` 等相对路径一律拦截）、含递归或强制选项（短选项组合含 `r`/`R`/`f`，或 `--recursive`/`--force`），且所有操作数均为 `/tmp/` 下、realpath 后仍在 `/tmp` 内、不含 `..` 段与 `*` `?` `[` `]` 通配符的非空路径（不等于 `/tmp`）时放行；尾斜杠、符号链接逃逸、含分隔符/重定向/变量/命令替换/花括号的复合命令，以及无法解析的命令维持拦截（fail-closed）
- 新增 `hooks/permission-request.sh` 与共享判定 `hooks/lib/tmp_rm_guard.py`：权限请求阶段对同一判定通过的 `/tmp` 内 `rm`（含不带递归/强制的普通 `rm`）自动返回 allow；其余命令不代答，仍按 `Bash(rm:*)` 询问；cwd 缺失、为空或非绝对路径时 fail-closed；工作目录、`CLAUDE_PROJECT_DIR` 及其父目录不代答，比较前统一 realpath（覆盖 macOS `/private/tmp`）
- 所有 hook 的 JSON 解析统一使用 `python3 -I` 隔离模式，阻断会话 cwd 内恶意 `json.py` 劫持 hook 执行任意代码；`hooks/stop.sh`、`hooks/user-prompt-submit.sh` 同步修复
- `tools/claude-code/settings.json`：移除会连带拦截 `/tmp` 的 `Bash(rm -rf:*)` deny，改为 `Bash(rm:*)` ask + `PermissionRequest` hook；非 `/tmp` 的 rm 继续需要确认，插件 `hooks/hooks.json` 同步注册该事件
- 新增 `hooks/tests/pre-tool-use-test.sh`、`hooks/tests/permission-request-test.sh`、`hooks/tests/json-isolation-test.sh`：以 JSON 从 stdin 驱动 hook，分别覆盖放行/拦截 44 个样例、自动批准/不代答 34 个样例、JSON 解析隔离 3 个样例

## 1.3.0 (2026-11-20)

### 变更

- 移除 `review` 命令与 `tdd-feature` skill：审查统一走 `review-fix-pipeline`，TDD 流程归 superpowers；同步更新 release、git-push、git-commit、init-java-project 与 README 中的引用
- `qa` 命令明确为轻量功能验证（端到端浏览器 QA 走 `gstack:qa`），并要求报告实际执行的命令与通过/失败数量
- `release` 新增 DONE / PENDING-BLOCKED 发布清单；`git-push` 推送后输出已推送 commit 数与未处理项
- `git-commit` 示例改为中文 description，并补充尾斜杠 pathspec 与暂存集合/blob 核对要求
- `review-fix-pipeline` 补充子代理委派边界（明确文件清单、超限或超时如实报告并跳过）

### 修复

- 修复 hooks 输入解析：改为从 stdin JSON 读取 `tool_name`/`tool_input.command`/`prompt`/`cwd`/`session_id`，拦截改用 `exit 2` 生效；Stop 提醒按会话去重并输出 `systemMessage`
- 修正权限规则语法：`Bash(npm:*)`、`Bash(./mvnw:*)`、`Bash(rm:*)` 等，拆开逗号合并的 Bash 规则；修正子模块模板中 hooks 的声明格式与 `UserPromptSubmit` 事件名
- `review-fix-pipeline`、`refactor-analysis` 的 Maven 多模块命令补 `-am`，避免使用过期的依赖模块产物
- 移除 `using-inspire-framework` 下遗留的 RED/GREEN 测试过程产物

## 1.2.16 (2026-10-14)

### 新增

- `java-best-practices` skill 新增语言约定：Javadoc 与代码注释统一使用中文；异常消息使用英文（便于日志检索与国际化），并同步修正既有示例中的中文异常消息

### 变更

- `using-inspire-framework` skill 补充事件系统文档：投递语义（至少一次投递、监听器必须幂等、`deterministic=true` 按消息 ID 去重、`postOrThrow()` 感知失败）、RocketMQ SQL92 属性过滤（`PropertyResolver` 接口、消费端 `sql92` 配置与约束）、发送端失败抛 `EventDeliveryException`

## 1.2.15 (2026-10-06)

### 新增

- `java-best-practices` skill 完善包结构规范：补充 web/api 层与各层职责、事务边界（@Transactional 仅 service 层显式声明、跨多个 service 用 XxxManager）、领域模型约定（枚举内嵌、模型按需定义）、调度任务（service/task 包）、模块入口（XxxConfiguration 装配类并注册到 AutoConfiguration.imports）
- `java-best-practices` skill 新增「RESTful 接口规约」章节：注解使用（方法级完整路径）、URL/参数 snake_case 与响应字段 lowerCamelCase、模块前缀与 /public/ 标志、标准 HTTP 状态码、错误消息结构与分页返回结构
- `java-best-practices` skill 新增「Redis 规约」章节：key 统一小写字母+下划线分隔、模块前缀冒号分层

### 变更

- `using-inspire-framework` skill 更新：同步 CBC 显式 IV 与定时任务租约、修正示例中重复变量名、补充定时任务租约细节与 @Scheduled 手动调用警示、同步最新代码与契约说明

## 1.2.14 (2026-10-05)

### 新增

- `java-best-practices` skill 新增「包结构与分层」章节：依赖方向单向（下层依赖上层、只能向上依赖、禁止反向与循环依赖），Spring Boot 按 config、domain、repository、service、xxxConfiguration 组织模块；最小可见性（不需要 public 不加 public、优先内部类、定义位置靠近使用位置）
- `java-best-practices` 新增事件驱动规范：优先使用事件驱动模式解耦，`XxxEvents` 定义在 service/event、在 service 中发布、在 service/event/listener 中监听

## 1.2.13 (2026-09-07)

### 新增

- `git-push` skill 新增「合并相同类型的提交（squash）」步骤：推送前将待推送中连续且 type/scope 相同的提交合并为一个，提交信息综合原内容并保持 Conventional Commits 规范；仅处理未推送的本地 commits，不改写已推送历史、不重排提交顺序，合并后核实总 diff 一致

## 1.2.12 (2026-08-20)

### 变更

- `java-best-practices` skill 补充编码规范章节：新增命名规范（类/方法/变量/常量/布尔）、异常处理（捕获/转换/日志）、日期时间（java.time 取代 Date/Calendar）三个章节
- 优化 `java-best-practices` description 触发词，去除冗余表述；修复 Optional 示例类型错误

## 1.2.11 (2026-08-20)

### 新增

- 新增 `java-best-practices` skill：约束 Java 工具类使用优先级（JDK 标准库 → Guava → Spring Framework），独立于 Inspireso Framework，任何 Java 项目均可触发；含分层参考、决策表、Red Flags 完整约束

### 变更

- `using-inspire-framework` 的 `tools-reference.md` 精简为纯 Inspireso 框架工具参考，通用 Java 层移至 `java-best-practices` skill
- `using-inspire-framework` SKILL.md 添加交叉引用指向 `java-best-practices`

## 1.2.10 (2026-08-14)

### 变更

- `using-inspire-framework` skill 中文化：SKILL.md 全文翻译为中文（description 同步），与项目全局中文规范对齐
- `tools-reference.md` 补充常用工具参考：GZips（GZIP 压缩/解压）、StringMaps（Map 与查询字符串转换）、Tokens（登录身份信息提取），及 Serializing 的 XML/字节序列化用法；工具决策表与选择原则同步更新
- 修复 README 目录结构过期引用：VERSION 已废弃，标注 `.claude-plugin/plugin.json` 为唯一版本号来源

## 1.2.9 (2026-07-11)

### 新增

- 新增 `init-java-project` skill：参考企业 Java 工程模板生成 Maven 多模块骨架（conf/sdk/srvhost/业务模块 + docs/），初始化 AGENTS.md 约束（TDD、Conventional Commits、技术栈说明）与可选 constitution.md；经实际编译验证（4 模块 + sdk 独立编译全部 SUCCESS）
- `init-java-project` 补全模块包结构：AutoConfiguration.imports 自动装配机制（conf/sdk/业务模块）、service/exceptions（异常类 + Errors 错误码）、service/event + listener（KeyResolver 事件 + AbstractListener 监听器）、web/api（Controller）、docs/ 四份核心文档骨架

## 1.2.8 (2026-07-11)

### 新增

- 新增 `sync-docs` skill：合并 neat-freak 全部能力（尺寸体检、记忆毕业、变更影响矩阵、跨项目对齐）的知识库洁癖级同步——支持 55 个自然语言触发词，按应用层/插件工程两类项目提供变更模式速览
- 新增 `git-push` skill：简化版 release——合并远程分支到本地、代码审查、用户确认后推送，含推送前必须确认、不使用 force 等安全护栏
- 新增 Stop hook：会话结束时检测 git 变更，提醒同步文档（同会话只提醒一次）

## 1.2.7 (2026-06-27)

### 新增

- 新增 `database-design-best-practices` skill：提炼自飞书文档，泛化至 MySQL/PostgreSQL/Oracle 的数据库设计规范——涵盖字符集配置、建表规约、索引设计、SQL 编写、ORM 映射、Red Flags 合理化借口对照表及检查清单。经 4 轮 subagent 跨数据库测试（建表设计、SQL 编写、DDL 审查、压力场景）验证

## 1.2.6 (2026-06-27)

### 变更

- 完善 `release` 命令发布流程：经 4 轮独立 review 迭代，补全测试构建环节、失败中止/回滚策略、分支角色声明、tag 预检/复核、推送原子性等安全护栏，支持 main 分支直接发版
- `release` 命令合并冲突改为尝试解决而非直接终止
- `release` 命令精简为意图级约束——各步骤描述目标与约束，大模型已有的通用知识不强制指定
- 补充 `tools-reference` 加密 API 参考文档（对称/非对称/国密算法详解及场景推荐）

## 1.2.5 (2026-06-23)

### 变更

- 泛化 `release` 命令的版本号规则，按项目类型（Maven / npm / Claude plugin）分类执行版本号变更
- 废弃冗余的 `VERSION` 文件，Claude plugin 以 `.claude-plugin/plugin.json` 的 `version` 字段为唯一版本源
- 将 `git-commit` skill 文案中文化，统一项目文档风格

## 1.2.4 (2026-06-22)

### 新增

- 添加 `git-commit` skill：基于 Conventional Commits 规范的 git 提交技能（自动分析 diff、智能暂存、生成规范提交信息）

## 1.2.3 (2026-06-22)

### 变更

- 增强 `release` 命令发布流程：
  - 新增执行 `/simplify` 简化代码步骤
  - 新增 Java Maven 项目版本号检测与建议规则（SNAPSHOT 去后缀发版 / release 版 patch+1）
  - 版本号变更单独提交
  - `target` 参数改为 `branch`（指定合并源分支，默认自动检测 main/master）
  - 添加 `argument-hint` 参数提示
- 为 `review`、`qa` 命令添加 `argument-hint` 参数提示

## 1.2.2 (2026-05-27)

### 变更

- 优化 `golang-project-best-practices` skill 安全性：
  - 将内部 IP 地址替换为 localhost
  - 将硬编码密码改为环境变量注入方式
  - 将项目名称通用化（myapp → app，myproject → example/project）

## 1.2.1 (2026-05-10)

### 新增

- 添加 `golang-project-best-practices` skill：Go 项目最佳实践指南
  - 目录结构详解（cmd/internal/pkg/api 目录规划）
  - 配置管理详解（Viper + Protobuf 配置方案）
  - 服务架构详解（Cobra + errgroup 服务生命周期）
  - API 设计详解（gRPC + HTTP 双协议、protobuf 定义）
  - 构建部署详解（Makefile、Dockerfile、CI/CD 配置）

- 添加 `using-inspire-framework` skill 参考文档：
  - `tools-reference.md`：工具使用优先级参考（JDK → Guava → Spring → Inspireso）

### 变更

- 项目目录调整：从 `docs/ai/ai-engineering/` 移动到 `ai-engineering/`
- 修复 `.claude/settings.local.json` JSON 格式错误（数组末尾多余逗号）

## 1.2.0 (2026-05-08)

### 新增

- 添加 `using-inspire-framework` skill：Inspireso Framework 开发指南
  - 实体设计（AbstractObject/AuditableObject、继承策略）
  - 服务层（BaseService、事务、缓存）
  - 动态查询（AbstractCriteria、@FilterPart）
  - 事件系统（KeyResolver、AbstractListener）
  - 参考文档和测试结果

## 1.1.1 (2026-05-07)

### 变更

- 更新 `settings.json` 权限配置：添加 `./mvnw`、`git commit`、`curl` 到 allow 列表
- 精简 ask 列表：仅保留敏感文件读取、删除命令、git push

## 1.1.0 (2026-05-05)

### 新增

- 添加 `tdd-feature` skill：TDD 功能实现（RED→GREEN→REFACTOR 三阶段工作流）

### 变更

- 简化 `README.md` 安装说明：突出 marketplace 安装方式，移除冗余备选方案
- 更新版本号至 1.1.0
- 更新 `.gitignore` 添加 `.DS_Store` 忽略规则

## 1.0.0 (2026-04-26)

### 新增

- 添加 `.claude-plugin/plugin.json` 插件清单文件
- 添加 `settings.json` 项目权限和安全护栏配置
- 添加 `hooks/hooks.json` 插件 hooks 配置（PreToolUse/PostToolUse/UserPromptSubmit）
- 添加 `commands/` 目录（qa、review、release 命令）
- 添加 `skills/` 目录（doc-gen、refactor-analysis、review-fix-pipeline 技能）
- 添加 `hooks/` 目录（pre-tool-use、post-tool-use、user-prompt-submit 脚本）

### 变更

- 重构目录结构：`shared/` → `commands/`、`hooks/`、`skills/` 顶层目录
- 修复 `hooks.json` 结构：添加顶层 `hooks` 包装对象
- 修复 `plugin.json`：移除冗余的 `hooks` 引用（标准位置自动加载）
- 更新 `install.sh` 和 `upgrade.sh` 适配新目录结构
- 更新 `README.md` 文档
- 更新 `release.md` 命令：添加 git 提交步骤
