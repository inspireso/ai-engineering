#!/usr/bin/env node
/**
 * Claude Code hooks 统一 Node 入口（替代原 bash + python 实现）。
 *
 * 用法：node hooks.mjs <事件名>
 *   事件：stop / pre-tool-use / permission-request / post-tool-use / user-prompt-submit
 *   payload 从 stdin 读取（JSON）。
 *
 * 需要 Node 18+；无第三方依赖。Windows 上 /tmp 自动批准关闭（见参考文档）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDangerousRm, isSafeTmpRm } from './lib/tmp-rm-guard.mjs';

const ALLOW_OUTPUT =
    '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';

function ok() {
    return { exitCode: 0, stdout: '', stderr: '' };
}

function block(message) {
    return { exitCode: 2, stdout: '', stderr: `BLOCK: ${message}\n` };
}

function asObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function stringField(obj, key) {
    const value = obj[key];
    return typeof value === 'string' ? value : '';
}

function readPayload() {
    if (process.stdin.isTTY) return {};
    let raw = '';
    try {
        raw = fs.readFileSync(0, 'utf8');
    } catch {
        return {};
    }
    try {
        return asObject(JSON.parse(raw));
    } catch {
        return {};
    }
}

function projectDirFromEnv(env) {
    const value = typeof env.CLAUDE_PROJECT_DIR === 'string' ? env.CLAUDE_PROJECT_DIR : '';
    return value && path.isAbsolute(value) ? value : '';
}

// permission-request：对安全的 /tmp 简单 rm 直接 allow，其余不代答
function handlePermissionRequest(payload, ctx) {
    // Windows 无 /tmp 语义：永不自动 allow，rm 走 Bash(rm:*) 权限询问
    if (ctx.platform === 'win32') return ok();
    if (stringField(payload, 'tool_name') !== 'Bash') return ok();

    const command = stringField(asObject(payload.tool_input), 'command');
    const safe = isSafeTmpRm(command, {
        requireDangerOption: false,
        cwd: stringField(payload, 'cwd'),
        projectDir: projectDirFromEnv(ctx.env),
        platform: ctx.platform
    });
    if (!safe) return ok();
    return { exitCode: 0, stdout: `${ALLOW_OUTPUT}\n`, stderr: '' };
}

// pre-tool-use：危险 rm、DROP TABLE、force-push 在弹窗前拦截
function handlePreToolUse(payload, ctx) {
    if (stringField(payload, 'tool_name') !== 'Bash') return ok();

    const command = stringField(asObject(payload.tool_input), 'command');

    // 按既有约定：Windows 无 /tmp 语义，且 PowerShell 命令不经过 Bash matcher，
    // rm 权限由 Bash(rm:*) / PowerShell 规则负责，因此这里跳过 rm 守卫与硬拦截，
    // 只保留 DROP TABLE 与 force-push 检查（见 README / CHANGELOG 的 Windows 说明）。
    if (ctx.platform !== 'win32' && isDangerousRm(command)) {
        const safe = isSafeTmpRm(command, {
            requireDangerOption: true,
            cwd: stringField(payload, 'cwd'),
            projectDir: projectDirFromEnv(ctx.env),
            platform: ctx.platform
        });
        if (!safe) return block('检测到递归或强制删除（rm -r/-rf/-f），改用精确路径，或先确认影响范围');
    }

    if (/DROP\s+TABLE/i.test(command)) return block('检测到 DROP TABLE，先确认影响范围并备份');
    if (/git\s+push\s+.*(--force(-with-lease)?|-f)(\s|$)/.test(command)) {
        return block('检测到 force-push，未获用户明确授权不得执行');
    }
    return ok();
}

function isFile(target) {
    try {
        return fs.statSync(target).isFile();
    } catch {
        return false;
    }
}

function isGitRepo(root) {
    const res = spawnSync('git', ['-C', root, 'rev-parse', '--git-dir'], { encoding: 'utf8' });
    return res.status === 0;
}

function hasChanges(root) {
    const res = spawnSync('git', ['-C', root, 'status', '--porcelain'], {
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024
    });
    if (res.status !== 0 || typeof res.stdout !== 'string') return false;
    return res.stdout.split(/\r?\n/).some((line) => line !== '');
}

// stop：会话结束提醒同步文档（同一会话只提醒一次）
function handleStop(payload, ctx) {
    const cwd = stringField(payload, 'cwd');
    const sessionId = stringField(payload, 'session_id');
    const envProjectDir = typeof ctx.env.CLAUDE_PROJECT_DIR === 'string' ? ctx.env.CLAUDE_PROJECT_DIR : '';
    const projectRoot = envProjectDir || cwd || '.';

    if (!isFile(path.join(projectRoot, 'CLAUDE.md')) && !isFile(path.join(projectRoot, 'AGENTS.md'))) {
        return ok();
    }
    if (!isGitRepo(projectRoot)) return ok();
    if (!hasChanges(projectRoot)) return ok();

    const marker = path.join(os.tmpdir(), `claude-sync-reminder-${sessionId || process.pid}`);
    if (fs.existsSync(marker)) return ok();
    try {
        fs.writeFileSync(marker, '');
    } catch {
        // 标记写入失败时仍提醒一次，不阻断 Stop
    }

    const message = '📝 本次会话有未提交变更，结束时别忘了同步文档。输入「同步一下」即可。';
    return { exitCode: 0, stdout: `${JSON.stringify({ systemMessage: message })}\n`, stderr: '' };
}

// user-prompt-submit：疑似明文凭据告警
function handleUserPromptSubmit(payload) {
    const prompt = stringField(payload, 'prompt');
    const pattern =
        /(password|passwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|token)\s*[:=]\s*\S{8,}/i;
    if (!pattern.test(prompt)) return ok();
    return {
        exitCode: 0,
        stdout: '',
        stderr: 'WARN: 提示词里疑似包含明文凭据，注意不要写入代码、文档或日志。\n'
    };
}

/**
 * 按事件执行 hook，返回 { exitCode, stdout, stderr }，便于测试注入 platform/env。
 */
export function runHook(event, payload = {}, options = {}) {
    const ctx = {
        platform: options.platform ?? process.platform,
        env: options.env ?? process.env
    };
    const data = asObject(payload);

    switch (event) {
        case 'permission-request':
            return handlePermissionRequest(data, ctx);
        case 'pre-tool-use':
            return handlePreToolUse(data, ctx);
        case 'stop':
            return handleStop(data, ctx);
        case 'user-prompt-submit':
            return handleUserPromptSubmit(data, ctx);
        case 'post-tool-use':
            return ok();
        default:
            return ok();
    }
}

export function main(argv = process.argv.slice(2)) {
    const payload = readPayload();
    const result = runHook(argv[0] ?? '', payload);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    return result.exitCode;
}

function realpathOrSelf(target) {
    try {
        return fs.realpathSync(target);
    } catch {
        return target;
    }
}

function invokedDirectly() {
    if (!process.argv[1]) return false;
    // 经 .claude/hooks 之类的符号链接目录调用时，argv[1] 与 import.meta.url 的
    // 字面路径不同；两侧都解析软链后再比较，避免入口被静默跳过。
    const script = realpathOrSelf(fileURLToPath(import.meta.url));
    const invoked = realpathOrSelf(path.resolve(process.argv[1]));
    if (process.platform === 'win32') return invoked.toLowerCase() === script.toLowerCase();
    return invoked === script;
}

if (invokedDirectly()) {
    process.exitCode = main();
}
