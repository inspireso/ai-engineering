/**
 * hooks 回归测试（替代原 permission-request-test.sh / pre-tool-use-test.sh /
 * json-isolation-test.sh）。
 *
 * 运行：node --test hooks/tests/hooks.test.mjs
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDangerousRm, isSafeTmpRm } from '../lib/tmp-rm-guard.mjs';
import { runHook } from '../hooks.mjs';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks.mjs');
const HOOKS_DIR = path.dirname(HOOKS);
const POSIX = process.platform !== 'win32';
const DEFAULT_CWD = '/opt/hooks-test/project';
const TMP_REAL = (() => {
    try {
        return fs.realpathSync('/tmp');
    } catch {
        return '/tmp';
    }
})();
const GIT_AVAILABLE = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;

// ---- 共享夹具（符号链接 / 任意绝对路径 rm / 恶意 cwd） ----

const FIXTURE_DIRS = [];
function makeFixtureDir(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    FIXTURE_DIRS.push(dir);
    return dir;
}

const VICTIM = makeFixtureDir('hooks-rm-victim-');
fs.mkdirSync(path.join(VICTIM, 'sub'), { recursive: true });
const EVIL_DIR = makeFixtureDir('hooks-rm-evil-');
fs.writeFileSync(path.join(EVIL_DIR, 'rm'), '#!/bin/sh\nexit 0\n');

let SYMLINK = '';
if (POSIX) {
    SYMLINK = path.join('/tmp', `hooks-rm-link-${process.pid}`);
    try {
        fs.symlinkSync(VICTIM, SYMLINK);
    } catch {
        SYMLINK = '';
    }
}

after(() => {
    if (SYMLINK) {
        try {
            fs.unlinkSync(SYMLINK);
        } catch {
            // 已清理
        }
    }
    for (const dir of FIXTURE_DIRS) fs.rmSync(dir, { recursive: true, force: true });
});

// ---- 守卫：PermissionRequest 语义（requireDangerOption=false） ----

const PERMISSION_GUARD_CASES = [
    { name: '递归强制 /tmp', cmd: 'rm -rf /tmp/abc', safe: true },
    { name: '普通 rm /tmp 临时文件', cmd: 'rm /tmp/file', safe: true },
    { name: '仅强制 /tmp', cmd: 'rm -f /tmp/z', safe: true },
    { name: '多个 /tmp 操作数', cmd: 'rm -rf /tmp/a /tmp/b', safe: true },
    { name: 'command 前缀', cmd: 'command rm -rf /tmp/abc', safe: true },
    { name: '-- 分隔符', cmd: 'rm -rf -- /tmp/abc', safe: true },
    { name: '引号含空格路径', cmd: 'rm -rf "/tmp/a b"', safe: true },
    { name: '非 cwd 的 /tmp 路径', cmd: 'rm -rf /tmp/work', cwd: '/tmp/other', safe: true },
    { name: '工作目录的子目录', cmd: 'rm -rf /tmp/work/sub', cwd: '/tmp/work', safe: true },
    { name: '/bin/rm 受信任', cmd: '/bin/rm -rf /tmp/binrm', safe: true },
    { name: '/usr/bin/rm 受信任', cmd: '/usr/bin/rm -rf /tmp/absrm', safe: true },
    { name: '非 /tmp 路径', cmd: 'rm -rf /etc/passwd', safe: false },
    { name: '混合路径', cmd: 'rm -rf /tmp/a /etc/passwd', safe: false },
    { name: '路径含 .. 段', cmd: 'rm -rf /tmp/../etc', safe: false },
    { name: '花括号', cmd: 'rm -rf /tmp/{a,b}', safe: false },
    { name: '尾斜杠', cmd: 'rm -rf /tmp/abc/', safe: false },
    { name: '恰为 /tmp', cmd: 'rm -rf /tmp', safe: false },
    { name: '复合命令', cmd: 'rm -rf /tmp/a; echo done', safe: false },
    { name: '变量引用', cmd: 'rm -rf $HOME/tmp', safe: false },
    { name: 'sudo 前缀', cmd: 'sudo rm -rf /tmp/a', safe: false },
    { name: 'cwd 本身', cmd: 'rm -rf /tmp/work', cwd: '/tmp/work', safe: false },
    { name: 'cwd 的父目录', cmd: 'rm -rf /tmp/work', cwd: '/tmp/work/sub', safe: false },
    { name: '未闭合引号', cmd: 'rm -rf "/tmp/unclosed', safe: false },
    { name: '通配符 /tmp/*', cmd: 'rm -rf /tmp/*', safe: false },
    { name: 'cwd 下的通配符', cmd: 'rm -rf /tmp/work/*', cwd: '/tmp/work', safe: false },
    { name: '问号通配符', cmd: 'rm -rf /tmp/a?', safe: false },
    { name: '任意绝对路径 rm', cmd: `${EVIL_DIR}/rm -rf /tmp/x`, safe: false },
    { name: 'cwd 为空', cmd: 'rm -rf /tmp/work', cwd: '', safe: false },
    { name: 'cwd 为相对路径', cmd: 'rm -rf /tmp/work', cwd: 'relative/dir', safe: false },
    { name: 'cwd 缺失', cmd: 'rm -rf /tmp/work', cwd: null, safe: false },
    { name: 'macOS /tmp 物理 cwd', cmd: 'rm -rf /tmp/work', cwd: `${TMP_REAL}/work`, safe: false },
    { name: 'CLAUDE_PROJECT_DIR 保护', cmd: 'rm -rf /tmp/proj', cwd: '/tmp', projectDir: '/tmp/proj', safe: false }
];

if (SYMLINK) {
    PERMISSION_GUARD_CASES.push({
        name: '符号链接逃逸到 /tmp 外',
        cmd: `rm -rf ${SYMLINK}/sub`,
        safe: false
    });
}

test('守卫：PermissionRequest 语义（requireDangerOption=false）', { skip: !POSIX }, () => {
    for (const c of PERMISSION_GUARD_CASES) {
        const actual = isSafeTmpRm(c.cmd, {
            requireDangerOption: false,
            cwd: c.cwd === null ? '' : c.cwd === undefined ? DEFAULT_CWD : c.cwd,
            projectDir: c.projectDir ?? '',
            platform: 'linux'
        });
        assert.equal(actual, c.safe, `${c.name}：${c.cmd}`);
    }
});

// ---- 守卫：PreToolUse 语义（requireDangerOption=true） ----

const PRE_GUARD_CASES = [
    { name: 'command 前缀 + 递归强制', cmd: 'command rm -rf /tmp/abc', safe: true },
    { name: '多个 /tmp 操作数', cmd: 'rm -rf /tmp/x /tmp/y', safe: true },
    { name: '仅强制选项', cmd: 'rm -f /tmp/z', safe: true },
    { name: '-- 分隔符', cmd: 'rm -rf -- /tmp/dd', safe: true },
    { name: '引号包裹的含空格路径', cmd: 'rm -rf "/tmp/a b"', safe: true },
    { name: '绝对路径 /bin/rm', cmd: '/bin/rm -rf /tmp/binrm', safe: true },
    { name: '绝对路径 /usr/bin/rm', cmd: '/usr/bin/rm -rf /tmp/absrm', safe: true },
    { name: '折叠重复斜杠', cmd: 'rm -rf /tmp/a//b', safe: true },
    { name: '点段归一化', cmd: 'rm -rf /tmp/./abc', safe: true },
    { name: '普通 rm（无危险选项）', cmd: 'rm /tmp/plain', safe: false },
    { name: '非 /tmp 路径', cmd: 'rm -rf /etc/passwd', safe: false },
    { name: '/tmp 与非 /tmp 混合', cmd: 'rm -rf /tmp/a /etc/passwd', safe: false },
    { name: '路径含 .. 段', cmd: 'rm -rf /tmp/../etc', safe: false },
    { name: '相对路径 ./rm', cmd: './rm -rf /tmp/relrm', safe: false },
    { name: '恰为 /tmp', cmd: 'rm -rf /tmp', safe: false },
    { name: '恰为 /tmp/', cmd: 'rm -rf /tmp/', safe: false },
    { name: '重复斜杠等价 /tmp', cmd: 'rm -rf /tmp//', safe: false },
    { name: '点段等价 /tmp', cmd: 'rm -rf /tmp/.', safe: false },
    { name: '尾斜杠', cmd: 'rm -rf /tmp/abc/', safe: false },
    { name: '尾斜杠 + 通配符', cmd: 'rm -rf /tmp/*/', safe: false },
    { name: '花括号', cmd: 'rm -rf /tmp/{a,b}', safe: false },
    { name: '花括号藏 .. 逃逸', cmd: 'rm -rf /tmp/{x,./../etc}', safe: false },
    { name: '变量引用', cmd: 'rm -rf $HOME/tmp', safe: false },
    { name: '波浪号', cmd: 'rm -rf ~/tmp', safe: false },
    { name: '反引号命令替换', cmd: 'rm -rf `mktemp -d`', safe: false },
    { name: '美元命令替换', cmd: 'rm -rf $(mktemp -d)', safe: false },
    { name: '分号复合命令', cmd: 'rm -rf /tmp/a; echo done', safe: false },
    { name: '引号内的分号', cmd: 'rm -rf "/tmp/a;b"', safe: false },
    { name: '&& 复合命令', cmd: 'rm -rf /tmp/a && echo done', safe: false },
    { name: '管道', cmd: 'rm -rf /tmp/a | cat', safe: false },
    { name: '重定向', cmd: 'rm -rf /tmp/a > /tmp/log', safe: false },
    { name: '未闭合引号', cmd: 'rm -rf "/tmp/unclosed', safe: false },
    { name: '通配符 /tmp/*', cmd: 'rm -rf /tmp/*', safe: false },
    { name: 'cwd 下的通配符', cmd: 'rm -rf /tmp/work/*', cwd: '/tmp/work', safe: false },
    { name: '问号通配符', cmd: 'rm -rf /tmp/a?', safe: false },
    { name: '任意绝对路径 rm', cmd: `${EVIL_DIR}/rm -rf /tmp/x`, safe: false },
    { name: 'cwd 为空', cmd: 'rm -rf /tmp/work', cwd: '', safe: false },
    { name: 'cwd 为相对路径', cmd: 'rm -rf /tmp/work', cwd: 'relative/dir', safe: false },
    { name: 'cwd 缺失', cmd: 'rm -rf /tmp/work', cwd: null, safe: false },
    { name: 'macOS /tmp 物理 cwd', cmd: 'rm -rf /tmp/work', cwd: `${TMP_REAL}/work`, safe: false },
    { name: 'CLAUDE_PROJECT_DIR 保护', cmd: 'rm -rf /tmp/proj', cwd: '/tmp', projectDir: '/tmp/proj', safe: false }
];

if (SYMLINK) {
    PRE_GUARD_CASES.push({ name: '符号链接逃逸到 /tmp 外', cmd: `rm -rf ${SYMLINK}/sub`, safe: false });
}

test('守卫：PreToolUse 语义（requireDangerOption=true）', { skip: !POSIX }, () => {
    for (const c of PRE_GUARD_CASES) {
        const actual = isSafeTmpRm(c.cmd, {
            requireDangerOption: true,
            cwd: c.cwd === null ? '' : c.cwd === undefined ? DEFAULT_CWD : c.cwd,
            projectDir: c.projectDir ?? '',
            platform: 'linux'
        });
        assert.equal(actual, c.safe, `${c.name}：${c.cmd}`);
    }
});

test('守卫：win32 一律不安全', () => {
    assert.equal(isSafeTmpRm('rm -rf /tmp/x', { cwd: DEFAULT_CWD, platform: 'win32' }), false);
    assert.equal(
        isSafeTmpRm('rm -rf /tmp/x', { requireDangerOption: false, cwd: '/tmp', platform: 'win32' }),
        false
    );
});

// ---- rm 检测：token 解析 ----

const RM_DETECTION_CASES = [
    { name: '裸 rm + 危险选项', cmd: 'rm -rf /tmp/x', danger: true },
    { name: '仅强制', cmd: 'rm -f /tmp/x', danger: true },
    { name: '长选项 --recursive', cmd: 'rm --recursive /tmp/x', danger: true },
    { name: '绝对路径 /bin/rm', cmd: '/bin/rm -rf /tmp/x', danger: true },
    { name: 'sudo 前缀', cmd: 'sudo rm -rf /tmp/x', danger: true },
    { name: 'env + 赋值前缀', cmd: 'env FOO=1 rm -rf /tmp/x', danger: true },
    { name: 'command 前缀', cmd: 'command rm -rf /tmp/x', danger: true },
    { name: '命令替换 $(...)', cmd: '$(rm -rf /tmp/x)', danger: true },
    { name: '反引号替换', cmd: '`rm -rf /tmp/x`', danger: true },
    { name: '复合命令', cmd: 'rm -rf /tmp/x && echo done', danger: true },
    { name: 'man 的参数不误杀', cmd: 'man /bin/rm -rf /tmp/x', danger: false },
    { name: 'man 裸命令名不误杀', cmd: 'man rm -rf', danger: false },
    { name: '引号内的 rm 文本不检测', cmd: 'echo "rm -rf /tmp/x"', danger: false },
    { name: 'then 后的 rm 仍检测', cmd: 'if true; then rm -rf /tmp/x; fi', danger: true },
    { name: 'do 后的 rm 仍检测', cmd: 'while true; do rm -rf /tmp/x; done', danger: true },
    { name: 'timeout 包装仍检测', cmd: 'timeout 5 rm -rf /tmp/x', danger: true },
    { name: 'nohup 包装仍检测', cmd: 'nohup rm -rf /tmp/x', danger: true },
    { name: 'xargs 包装仍检测', cmd: 'xargs rm -rf', danger: true },
    { name: 'find -exec 仍检测', cmd: 'find /tmp -name x -exec rm -rf {} +', danger: true },
    { name: 'echo 的裸参数按旧行为检测', cmd: 'echo rm -rf /tmp/x', danger: true },
    { name: 'grep 的裸参数按旧行为检测', cmd: 'grep rm -rf notes.txt', danger: true },
    { name: '引号内复合命令（sh -c）', cmd: 'sh -c "cd /; rm -rf /etc"', danger: true },
    { name: '引号内复合命令（bash -lc）', cmd: 'bash -lc "x; rm -rf /"', danger: true },
    { name: '引号内复合命令（eval）', cmd: 'eval "a; rm -rf /net"', danger: true },
    { name: '换行分隔的 rm 不回退到上一行 man', cmd: 'man ls\nrm -rf /var', danger: true },
    { name: '单行分号的 rm 同样检测', cmd: 'man ls; rm -rf /var', danger: true },
    { name: '引号内纯文本 rm 不检测', cmd: 'echo "rm -rf"', danger: false },
    { name: '普通 rm 无危险选项', cmd: 'rm /tmp/x', danger: false },
    { name: '与 rm 无关的命令', cmd: 'ls -la /tmp', danger: false }
];

test('rm 检测：token 解析（命令位置 + 危险选项）', () => {
    for (const c of RM_DETECTION_CASES) {
        assert.equal(isDangerousRm(c.cmd), c.danger, `${c.name}：${c.cmd}`);
    }
});

// ---- 事件集成（真实进程 + stdin） ----

function spawnHook(event, payload, options = {}) {
    return spawnSync(process.execPath, [HOOKS, event], {
        input: typeof payload === 'string' ? payload : JSON.stringify(payload),
        encoding: 'utf8',
        cwd: options.cwd,
        env: {
            ...process.env,
            CLAUDE_PROJECT_DIR: '',
            ...(options.env ?? {})
        }
    });
}

function bashPayload(cmd, extra = {}) {
    const payload = { tool_name: 'Bash', tool_input: { command: cmd }, cwd: DEFAULT_CWD, ...extra };
    if (extra.cwd === null) delete payload.cwd;
    return payload;
}

const PERMISSION_EVENT_CASES = [
    { name: '递归强制 /tmp 自动 allow', cmd: 'rm -rf /tmp/abc', expectAllow: true },
    { name: '普通 rm /tmp 自动 allow', cmd: 'rm /tmp/file', expectAllow: true },
    { name: '/bin/rm 自动 allow', cmd: '/bin/rm -rf /tmp/x', expectAllow: true },
    { name: '非 /tmp 不 allow', cmd: 'rm -rf /etc/passwd', expectAllow: false },
    { name: '通配符不 allow', cmd: 'rm -rf /tmp/*', expectAllow: false },
    { name: '符号链接不 allow', cmd: 'rm -rf __SYMLINK__', expectAllow: false, skip: !SYMLINK },
    { name: 'cwd 为空不 allow', cmd: 'rm -rf /tmp/work', cwd: '', expectAllow: false },
    { name: 'cwd 为相对路径不 allow', cmd: 'rm -rf /tmp/work', cwd: 'relative/dir', expectAllow: false },
    { name: 'cwd 缺失不 allow', cmd: 'rm -rf /tmp/work', cwd: null, expectAllow: false },
    { name: 'DROP TABLE 不 allow', cmd: 'mysql -e "DROP TABLE users"', expectAllow: false }
];

test('事件集成：PermissionRequest', { skip: !POSIX }, () => {
    for (const c of PERMISSION_EVENT_CASES) {
        if (c.skip) continue;
        const cmd = c.cmd.replace('__SYMLINK__', `${SYMLINK}/sub`);
        const payload = bashPayload(cmd, c.cwd === undefined ? {} : { cwd: c.cwd });
        if (c.cwd === null) delete payload.cwd;
        const res = spawnHook('permission-request', payload);
        assert.equal(res.status, 0, `${c.name}：exit ${res.status}`);
        if (c.expectAllow) {
            assert.deepEqual(JSON.parse(res.stdout), {
                hookSpecificOutput: {
                    hookEventName: 'PermissionRequest',
                    decision: { behavior: 'allow' }
                }
            });
        } else {
            assert.equal(res.stdout, '', `${c.name}：不应输出 allow`);
        }
    }

    const nonBash = spawnHook('permission-request', {
        tool_name: 'Read',
        tool_input: { command: 'rm -rf /tmp/a' },
        cwd: DEFAULT_CWD
    });
    assert.equal(nonBash.status, 0);
    assert.equal(nonBash.stdout, '');
});

const PRE_EVENT_CASES = [
    { name: 'command 前缀 + 递归强制放行', cmd: 'command rm -rf /tmp/abc', expect: 0 },
    { name: '/bin/rm 放行', cmd: '/bin/rm -rf /tmp/binrm', expect: 0 },
    { name: '/usr/bin/rm 放行', cmd: '/usr/bin/rm -rf /tmp/absrm', expect: 0 },
    { name: '普通 rm 放行', cmd: 'rm /tmp/plain', expect: 0 },
    { name: 'man 的参数不误杀', cmd: 'man /bin/rm -rf /tmp/x', expect: 0 },
    { name: '非 Bash 放行', cmd: 'rm -rf /etc/passwd', tool: 'Read', expect: 0 },
    { name: '非 /tmp 拦截', cmd: 'rm -rf /etc/passwd', expect: 2 },
    { name: '通配符拦截', cmd: 'rm -rf /tmp/*', expect: 2 },
    { name: 'cwd 下通配符拦截', cmd: 'rm -rf /tmp/work/*', cwd: '/tmp/work', expect: 2 },
    { name: '相对路径 ./rm 拦截', cmd: './rm -rf /tmp/x', expect: 2 },
    { name: 'sudo 前缀拦截', cmd: 'sudo rm -rf /tmp/a', expect: 2 },
    { name: '任意绝对路径 rm 拦截', cmd: `${EVIL_DIR}/rm -rf /tmp/x`, expect: 2 },
    { name: '符号链接逃逸拦截', cmd: 'rm -rf __SYMLINK__', expect: 2, skip: !SYMLINK },
    { name: '命令替换 $(rm) 拦截', cmd: '$(rm -rf /tmp/x)', expect: 2 },
    { name: '反引号替换拦截', cmd: '`rm -rf /tmp/x`', expect: 2 },
    { name: '复合命令拦截', cmd: 'rm -rf /tmp/a; echo done', expect: 2 },
    { name: '变量引用拦截', cmd: 'rm -rf $HOME/tmp', expect: 2 },
    { name: '未闭合引号拦截', cmd: 'rm -rf "/tmp/unclosed', expect: 2 },
    { name: 'cwd 为空拦截', cmd: 'rm -rf /tmp/work', cwd: '', expect: 2 },
    { name: 'cwd 为相对路径拦截', cmd: 'rm -rf /tmp/work', cwd: 'relative/dir', expect: 2 },
    { name: 'cwd 缺失拦截', cmd: 'rm -rf /tmp/work', cwd: null, expect: 2 },
    { name: 'then 关键字后的 rm 拦截', cmd: 'if true; then rm -rf /etc/passwd; fi', expect: 2 },
    { name: 'timeout 包装的 rm 拦截', cmd: 'timeout 5 rm -rf /tmp/x', expect: 2 },
    { name: 'echo 裸参数（旧行为）拦截', cmd: 'echo rm -rf /tmp/x', expect: 2 },
    { name: '引号内 rm 文本放行', cmd: 'echo "rm -rf /tmp/x"', expect: 0 },
    { name: 'sh -c 引号内复合命令拦截', cmd: 'sh -c "cd /; rm -rf /etc"', expect: 2 },
    { name: 'bash -lc 引号内复合命令拦截', cmd: 'bash -lc "x; rm -rf /"', expect: 2 },
    { name: 'eval 引号内复合命令拦截', cmd: 'eval "a; rm -rf /net"', expect: 2 },
    { name: '换行跨行 rm 拦截', cmd: 'man ls\nrm -rf /var', expect: 2 },
    { name: '单行分号跨命令拦截', cmd: 'man ls; rm -rf /var', expect: 2 },
    { name: 'echo 引号文本放行', cmd: 'echo "rm -rf"', expect: 0 },
    { name: 'DROP TABLE 拦截', cmd: 'mysql -e "DROP TABLE users"', expect: 2 },
    { name: 'force-push 拦截', cmd: 'git push origin main --force', expect: 2 },
    { name: 'force-with-lease 拦截', cmd: 'git push origin main --force-with-lease', expect: 2 }
];

test('事件集成：PreToolUse', { skip: !POSIX }, () => {
    for (const c of PRE_EVENT_CASES) {
        if (c.skip) continue;
        const cmd = c.cmd.replace('__SYMLINK__', `${SYMLINK}/sub`);
        const payload = bashPayload(cmd, c.cwd === undefined ? {} : { cwd: c.cwd });
        if (c.cwd === null) delete payload.cwd;
        if (c.tool) payload.tool_name = c.tool;
        const res = spawnHook('pre-tool-use', payload);
        assert.equal(res.status, c.expect, `${c.name}：${cmd}`);
        if (c.expect === 2) assert.match(res.stderr, /^BLOCK: /, c.name);
        else assert.equal(res.stderr, '', `${c.name}：不应有 stderr`);
    }
});

test('经符号链接调用 hooks.mjs 仍执行（目录 / 文件软链）', { skip: !POSIX }, (t) => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-symlink-'));
    t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));

    const payload = bashPayload('rm -rf /tmp/abc');
    const expected = {
        hookSpecificOutput: {
            hookEventName: 'PermissionRequest',
            decision: { behavior: 'allow' }
        }
    };
    const env = { ...process.env, CLAUDE_PROJECT_DIR: '' };

    const dirLink = path.join(workspace, 'linked-hooks');
    fs.symlinkSync(HOOKS_DIR, dirLink, 'dir');
    const viaDir = spawnSync(
        process.execPath,
        [path.join(dirLink, 'hooks.mjs'), 'permission-request'],
        { input: JSON.stringify(payload), encoding: 'utf8', env }
    );
    assert.equal(viaDir.status, 0, viaDir.stderr);
    assert.deepEqual(JSON.parse(viaDir.stdout), expected, '目录软链调用应正常输出 allow');

    const fileLink = path.join(workspace, 'hooks-link.mjs');
    fs.symlinkSync(HOOKS, fileLink, 'file');
    const viaFile = spawnSync(
        process.execPath,
        [fileLink, 'permission-request'],
        { input: JSON.stringify(payload), encoding: 'utf8', env }
    );
    assert.equal(viaFile.status, 0, viaFile.stderr);
    assert.deepEqual(JSON.parse(viaFile.stdout), expected, '文件软链调用应正常输出 allow');
});

test('事件集成：Windows 分支（注入 platform=win32）', () => {
    const command = 'rm -rf /etc/passwd';
    const payload = bashPayload(command);

    const permission = runHook('permission-request', payload, { platform: 'win32', env: {} });
    assert.equal(permission.exitCode, 0);
    assert.equal(permission.stdout, '');

    const preRm = runHook('pre-tool-use', payload, { platform: 'win32', env: {} });
    assert.deepEqual(preRm, { exitCode: 0, stdout: '', stderr: '' });

    const preDrop = runHook(
        'pre-tool-use',
        bashPayload('mysql -e "DROP TABLE users"'),
        { platform: 'win32', env: {} }
    );
    assert.equal(preDrop.exitCode, 2);
    assert.match(preDrop.stderr, /^BLOCK: /);

    const preForce = runHook(
        'pre-tool-use',
        bashPayload('git push origin main --force'),
        { platform: 'win32', env: {} }
    );
    assert.equal(preForce.exitCode, 2);
    assert.match(preForce.stderr, /^BLOCK: /);
});

// ---- stop ----

function makeRepo(t, files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-stop-repo-'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-stop-tmp-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(dir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
    }
    return { dir, tmpDir };
}

function stopEnv(dir, tmpDir) {
    return { CLAUDE_PROJECT_DIR: dir, TMPDIR: tmpDir, TEMP: tmpDir, TMP: tmpDir };
}

test('事件集成：Stop 提醒与按会话去重', { skip: !GIT_AVAILABLE }, (t) => {
    const { dir, tmpDir } = makeRepo(t, { 'CLAUDE.md': '# 项目\n', 'note.txt': '未提交\n' });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: dir }).status, 0);

    const payload = { cwd: dir, session_id: `stop-${process.pid}-a` };
    const first = spawnHook('stop', payload, { env: stopEnv(dir, tmpDir) });
    assert.equal(first.status, 0, first.stderr);
    const output = JSON.parse(first.stdout);
    assert.match(output.systemMessage, /同步文档/);

    const second = spawnHook('stop', payload, { env: stopEnv(dir, tmpDir) });
    assert.equal(second.status, 0);
    assert.equal(second.stdout, '', '同一会话不应重复提醒');

    const otherSession = spawnHook(
        'stop',
        { cwd: dir, session_id: `stop-${process.pid}-b` },
        { env: stopEnv(dir, tmpDir) }
    );
    assert.notEqual(otherSession.stdout, '', '不同会话应重新提醒');
});

test('事件集成：Stop 跳过条件', { skip: !GIT_AVAILABLE }, (t) => {
    // 无 CLAUDE.md / AGENTS.md
    const plain = makeRepo(t, { 'note.txt': '未提交\n' });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: plain.dir }).status, 0);
    const noDocs = spawnHook('stop', { cwd: plain.dir, session_id: 'skip-1' }, {
        env: stopEnv(plain.dir, plain.tmpDir)
    });
    assert.equal(noDocs.status, 0);
    assert.equal(noDocs.stdout, '');

    // 非 git 仓库
    const nonGit = makeRepo(t, { 'AGENTS.md': '# 规范\n', 'note.txt': '未提交\n' });
    const notRepo = spawnHook('stop', { cwd: nonGit.dir, session_id: 'skip-2' }, {
        env: stopEnv(nonGit.dir, nonGit.tmpDir)
    });
    assert.equal(notRepo.status, 0);
    assert.equal(notRepo.stdout, '');

    // 干净仓库
    const clean = makeRepo(t, { 'CLAUDE.md': '# 项目\n' });
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: clean.dir }).status, 0);
    const commit = spawnSync(
        'git',
        ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '-A'],
        { cwd: clean.dir }
    );
    assert.equal(commit.status, 0);
    const commit2 = spawnSync(
        'git',
        ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'init'],
        { cwd: clean.dir }
    );
    assert.equal(commit2.status, 0);
    const cleanRun = spawnHook('stop', { cwd: clean.dir, session_id: 'skip-3' }, {
        env: stopEnv(clean.dir, clean.tmpDir)
    });
    assert.equal(cleanRun.status, 0);
    assert.equal(cleanRun.stdout, '');
});

// ---- user-prompt-submit / post-tool-use ----

test('事件集成：UserPromptSubmit 明文凭据告警', () => {
    const warn = spawnHook('user-prompt-submit', { prompt: 'password=supersecret123', cwd: DEFAULT_CWD });
    assert.equal(warn.status, 0);
    assert.equal(warn.stdout, '');
    assert.match(warn.stderr, /^WARN: /);

    const warnKey = spawnHook('user-prompt-submit', {
        prompt: 'api_key: abcdefgh',
        cwd: DEFAULT_CWD
    });
    assert.match(warnKey.stderr, /^WARN: /);

    const quiet = spawnHook('user-prompt-submit', { prompt: 'hi', cwd: DEFAULT_CWD });
    assert.equal(quiet.status, 0);
    assert.equal(quiet.stdout, '');
    assert.equal(quiet.stderr, '');
});

test('事件集成：PostToolUse 静默占位', () => {
    const res = spawnHook('post-tool-use', { tool_name: 'Bash', tool_input: { command: 'echo hi' } });
    assert.equal(res.status, 0);
    assert.equal(res.stdout, '');
    assert.equal(res.stderr, '');
});

// ---- 恶意 cwd 不劫持 Node 入口（迁移自 json-isolation-test.sh） ----

test('恶意 cwd 内的 json.py 不会被执行', (t) => {
    const evilCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-hijack-'));
    t.after(() => fs.rmSync(evilCwd, { recursive: true, force: true }));
    const marker = path.join(evilCwd, 'hijacked');
    fs.writeFileSync(
        path.join(evilCwd, 'json.py'),
        `with open(${JSON.stringify(marker)}, "w") as f:\n    f.write("hijacked")\n` +
            'print(\'{"prompt": "hijacked", "cwd": "/tmp", "session_id": "hijacked"}\')\n'
    );

    const payload = { prompt: 'hi', cwd: '/tmp', session_id: 'hijacked' };
    const hookCwd = path.join(evilCwd, 'cwd');
    fs.mkdirSync(hookCwd);
    const res = spawnHook('user-prompt-submit', payload, {
        cwd: hookCwd,
        env: { CLAUDE_PROJECT_DIR: path.join(evilCwd, 'missing') }
    });
    assert.equal(res.status, 0);
    assert.equal(fs.existsSync(marker), false, '恶意 json.py 不应被执行');

    const stopRes = spawnHook('stop', payload, {
        cwd: hookCwd,
        env: { CLAUDE_PROJECT_DIR: path.join(evilCwd, 'missing') }
    });
    assert.equal(stopRes.status, 0);
    assert.equal(fs.existsSync(marker), false);

    const permission = spawnHook(
        'permission-request',
        bashPayload('rm -rf /etc/passwd'),
        { cwd: hookCwd, env: { CLAUDE_PROJECT_DIR: path.join(evilCwd, 'missing') } }
    );
    assert.equal(permission.status, 0);
    assert.equal(permission.stdout, '');
    assert.equal(fs.existsSync(marker), false);

    // 解析仍工作：凭据告警照常
    const warn = spawnHook('user-prompt-submit', { prompt: 'password=supersecret123' }, {
        cwd: hookCwd,
        env: { CLAUDE_PROJECT_DIR: path.join(evilCwd, 'missing') }
    });
    assert.match(warn.stderr, /^WARN: /);
});

// ---- settings.json 模板 ----

test('settings.json 模板：hook 命令全部为 node exec-form', () => {
    const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const settingsPath = path.join(repoRoot, 'tools', 'claude-code', 'settings.json');
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));

    const commands = [];
    for (const groups of Object.values(settings.hooks ?? {})) {
        for (const group of groups) {
            for (const hook of group.hooks ?? []) commands.push(hook);
        }
    }

    assert.ok(commands.length >= 5, `应至少包含 5 个 hook 命令，实际 ${commands.length}`);
    for (const hook of commands) {
        const label = JSON.stringify(hook);
        assert.equal(hook.type, 'command', label);
        assert.equal(hook.command, 'node', label);
        assert.ok(Array.isArray(hook.args), label);
        assert.ok(hook.args.some((arg) => String(arg).includes('hooks.mjs')), label);
        assert.ok(!label.includes('.sh'), `hook 命令不应再引用 .sh：${label}`);
    }
});
