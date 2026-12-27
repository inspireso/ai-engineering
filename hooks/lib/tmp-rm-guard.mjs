/**
 * /tmp 删除安全判定（PreToolUse 与 PermissionRequest 共用）。
 *
 * 纯函数，无 I/O 副作用（realpath 只读文件系统元数据），便于单测。
 * 语义与旧版 hooks/lib/tmp_rm_guard.py 等价：
 * 仅当整条命令是简单的 `rm`（裸 rm 或 realpath 属于 /bin/rm、/usr/bin/rm），
 * 且所有操作数都严格位于 realpath(/tmp) 之下时判为安全。
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

// 含这些字符的命令一律交回权限流程（fail-closed）
export const UNSAFE_CHARS = ';&|<>`$\n{}*?[]';

const DANGER_LONG_OPTIONS = new Set(['--recursive', '--force']);

// 解析已存在部分的符号链接，不要求目标存在（等价 Python os.path.realpath）
export function realpathLoose(target) {
    const abs = path.resolve(target);
    try {
        return fs.realpathSync(abs);
    } catch {
        // 目标不存在：逐级向上找到已存在的父目录再拼回尾部
    }
    const suffix = [];
    let current = abs;
    while (true) {
        const parent = path.dirname(current);
        suffix.unshift(path.basename(current));
        if (parent === current) return abs;
        try {
            return path.join(fs.realpathSync(parent), ...suffix);
        } catch {
            current = parent;
        }
    }
}

const TRUSTED_RM = new Set([realpathLoose('/bin/rm'), realpathLoose('/usr/bin/rm')]);

function isDangerShortOption(token) {
    if (DANGER_LONG_OPTIONS.has(token)) return true;
    if (!token.startsWith('-') || token.startsWith('--')) return false;
    return /[rRf]/.test(token.slice(1));
}

/**
 * 按 shlex 语义拆分命令（单/双引号、反斜杠）；引号未闭合时返回 null。
 */
export function shellSplit(cmd) {
    const words = [];
    let current = '';
    let started = false;
    let quote = null;

    const flush = () => {
        if (started) words.push(current);
        current = '';
        started = false;
    };

    for (let i = 0; i < cmd.length; i++) {
        const ch = cmd[i];
        if (quote === "'") {
            if (ch === "'") quote = null;
            else current += ch;
            continue;
        }
        if (quote === '"') {
            if (ch === '"') {
                quote = null;
            } else if (ch === '\\' && (cmd[i + 1] === '"' || cmd[i + 1] === '\\')) {
                current += cmd[i + 1];
                i++;
            } else {
                current += ch;
            }
            continue;
        }
        if (/\s/.test(ch)) {
            flush();
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            started = true;
            continue;
        }
        if (ch === '\\') {
            // 末尾悬空反斜杠等价行续接，无法可靠判定，按解析失败处理
            if (i + 1 >= cmd.length) return null;
            current += cmd[i + 1];
            i++;
            started = true;
            continue;
        }
        current += ch;
        started = true;
    }

    if (quote) return null;
    flush();
    return words;
}

/**
 * 判断命令是否为安全的 /tmp 简单 rm。
 *
 * @param {string} cmd 完整 Bash 命令
 * @param {object} [options]
 * @param {boolean} [options.requireDangerOption=true] 是否要求出现递归/强制选项
 * @param {string} [options.cwd] 会话工作目录（必须是非空绝对路径）
 * @param {string} [options.projectDir] CLAUDE_PROJECT_DIR（绝对路径时参与保护）
 * @param {string} [options.platform] 默认 process.platform；win32 一律不安全
 */
export function isSafeTmpRm(cmd, options = {}) {
    const {
        requireDangerOption = true,
        cwd = '',
        projectDir = '',
        platform = process.platform
    } = options;

    // Windows 没有 /tmp 语义，永不自动放行
    if (platform === 'win32') return false;
    if (typeof cmd !== 'string' || cmd === '') return false;
    if ([...cmd].some((ch) => UNSAFE_CHARS.includes(ch))) return false;

    let words = shellSplit(cmd);
    if (words === null) return false;
    if (words.length && words[0] === 'command') words = words.slice(1);
    if (words.length < 2) return false;

    const exe = words[0];
    if (exe !== 'rm' && !(exe.startsWith('/') && TRUSTED_RM.has(realpathLoose(exe)))) {
        return false;
    }
    if (!cwd || !path.isAbsolute(cwd)) return false;

    let danger = false;
    const operands = [];
    let afterSeparator = false;
    for (const token of words.slice(1)) {
        if (afterSeparator) {
            operands.push(token);
        } else if (token === '--') {
            afterSeparator = true;
        } else if (token.startsWith('-') && token !== '-') {
            if (isDangerShortOption(token)) danger = true;
        } else {
            operands.push(token);
        }
    }

    if (requireDangerOption && !danger) return false;
    if (operands.length === 0) return false;

    const base = realpathLoose('/tmp').replace(/\/+$/, '');
    const resolved = [];
    for (const operand of operands) {
        if (!operand.startsWith('/tmp/') || operand.endsWith('/')) return false;
        if (operand.split('/').includes('..')) return false;
        const segments = operand.split('/').filter((seg) => seg !== '' && seg !== '.');
        if (!`/${segments.join('/')}`.startsWith('/tmp/')) return false;

        const real = realpathLoose(operand);
        // 符号链接逃逸：解析后必须严格位于 /tmp 基线之下（不等于基线本身）
        if (real === base || !real.startsWith(`${base}/`)) return false;
        resolved.push(real);
    }

    // 不代答 cwd、project-dir 及其父目录的删除，避免绕过 critical-path 保护
    const protectedPaths = [realpathLoose(cwd)];
    if (projectDir && path.isAbsolute(projectDir)) protectedPaths.push(realpathLoose(projectDir));
    for (const real of resolved) {
        for (const keep of protectedPaths) {
            if (real === keep || keep.startsWith(`${real.replace(/\/+$/, '')}/`)) return false;
        }
    }

    return true;
}

// ---------------------------------------------------------------------------
// PreToolUse 的 rm 检测：token 解析。
//
// 默认对任意命令位置出现的「rm + 危险选项」都 fail-closed 送进守卫（与迁移前的
// grep 行为一致，覆盖 sudo/env/then/do/timeout/find -exec 等执行位置）；唯一的
// 例外是文档查询类命令（man、help、which 等）的整条简单命令——它们只展示命令名，
// 不会执行 rm。这样 `man /bin/rm -rf` 不再误杀，而 `$(rm -rf ...)`、反引号等
// 复合命令仍会进入守卫并被拒绝。
// ---------------------------------------------------------------------------

// 只展示命令、不执行参数的文档查询命令
const DOC_COMMANDS = new Set(['man', 'info', 'help', 'which', 'type', 'whereis', 'whatis', 'apropos', 'tldr']);

// shell 控制关键字：确定简单命令的「有效首词」时跳过
const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', '!', '{', '}']);

const SHELL_OPERATORS = ';&|(){}`';

// 引号/操作符/换行出现时，token 检测可能漏掉引号内的复合命令；此时用与迁移前
// grep 等价的正则再扫一遍原文（fail-closed）。无这些字符时不回退，保证
// `man /bin/rm -rf` 这类参数不被误杀。
const RAW_RM_PATTERN = /(^|[;&|(){}`\s])(?:[^\s;&|(){}`]*\/)?rm\s+(?:-[A-Za-z]*[rRf]|--recursive\b|--force\b)/;
const RAW_FALLBACK_TRIGGER = /['"`;&|(){}\n\r]/;

// 轻量词法：产出 word / op 序列，供命令位置判定使用
export function lexForRmDetection(cmd) {
    const tokens = [];
    let word = '';
    let started = false;

    const pushWord = () => {
        if (started) tokens.push({ type: 'word', value: word });
        word = '';
        started = false;
    };
    const pushOp = (value) => {
        pushWord();
        tokens.push({ type: 'op', value });
    };

    for (let i = 0; i < cmd.length; i++) {
        const ch = cmd[i];
        if (ch === "'") {
            started = true;
            i++;
            while (i < cmd.length && cmd[i] !== "'") word += cmd[i++];
            continue;
        }
        if (ch === '"') {
            started = true;
            i++;
            while (i < cmd.length && cmd[i] !== '"') {
                if (cmd[i] === '\\' && (cmd[i + 1] === '"' || cmd[i + 1] === '\\')) {
                    word += cmd[i + 1];
                    i++;
                } else {
                    word += cmd[i];
                }
                i++;
            }
            continue;
        }
        if (ch === '\\') {
            if (i + 1 < cmd.length) {
                word += cmd[i + 1];
                i++;
                started = true;
            }
            continue;
        }
        if (ch === '$' && cmd[i + 1] === '(') {
            pushOp('$(');
            i++;
            continue;
        }
        if (SHELL_OPERATORS.includes(ch)) {
            if (ch === '&' && cmd[i + 1] === '&') {
                pushOp('&&');
                i++;
            } else if (ch === '|' && cmd[i + 1] === '|') {
                pushOp('||');
                i++;
            } else {
                pushOp(ch);
            }
            continue;
        }
        if (ch === '\n' || ch === '\r') {
            // 换行是命令分隔符：不能让 segmentCommandWord 跨行回退到上一行
            pushOp(ch);
            continue;
        }
        if (/\s/.test(ch)) {
            pushWord();
            continue;
        }
        word += ch;
        started = true;
    }
    pushWord();
    return tokens;
}

function isRmToken(value) {
    if (value === 'rm') return true;
    return value.split(/[\\/]/).pop() === 'rm';
}

function isAssignmentToken(value) {
    return /^[A-Za-z_][A-Za-z0-9_]*=/.test(value);
}

// 找到 index 所在简单命令的有效首词（跳过 shell 关键字与前置变量赋值）
function segmentCommandWord(tokens, index) {
    let start = index;
    while (start > 0 && tokens[start - 1].type === 'word') start--;
    for (let i = start; i <= index; i++) {
        const token = tokens[i];
        if (token.type !== 'word') continue;
        if (SHELL_KEYWORDS.has(token.value) || isAssignmentToken(token.value)) continue;
        return token.value;
    }
    return '';
}

/**
 * 命令是否包含「rm + 递归/强制选项」。
 * 唯一豁免：整条简单命令由文档查询命令（man 等）主导且只展示命令名。
 * 仅做检测；最终是否放行由 isSafeTmpRm 决定。
 */
export function isDangerousRm(cmd) {
    if (typeof cmd !== 'string' || cmd === '') return false;
    const tokens = lexForRmDetection(cmd);
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.type !== 'word' || !isRmToken(token.value)) continue;
        if (DOC_COMMANDS.has(segmentCommandWord(tokens, i))) continue;
        for (let j = i + 1; j < tokens.length; j++) {
            const next = tokens[j];
            if (next.type !== 'word') break;
            if (next.value === '--') break;
            if (isDangerShortOption(next.value)) return true;
        }
    }

    // token 检测未命中时，仅对含引号/操作符/换行的命令回退到原文正则
    if (RAW_FALLBACK_TRIGGER.test(cmd) && RAW_RM_PATTERN.test(cmd)) return true;
    return false;
}
