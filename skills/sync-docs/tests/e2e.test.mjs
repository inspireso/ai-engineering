/**
 * 场景级端到端测试：真实文件系统、真实子进程，不使用 mock。
 *
 * 每个用例把 fixtures/acme-service 复制到系统临时目录，再按场景做最小修改，
 * 然后真实调用 scripts/docs-index.mjs 并断言退出码与输出。
 *
 * 运行：node --test skills/sync-docs/tests/e2e.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(HERE, '..', 'scripts', 'docs-index.mjs');
const FIXTURE = path.join(HERE, 'fixtures', 'acme-service');

function run(cwd, ...args) {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
    assert.ifError(result.error);
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// 每个用例一份独立的 fixture 副本，用完删除（只删自己创建的临时目录）
function project(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-index-e2e-'));
    const dir = path.join(root, 'acme-service');
    fs.cpSync(FIXTURE, dir, { recursive: true });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return dir;
}

function at(dir, ...parts) {
    return path.join(dir, ...parts);
}

function indexOf(dir) {
    return fs.readFileSync(at(dir, 'docs', 'INDEX.md'), 'utf8');
}

test('场景 1：无索引 → --write → --check 通过，且渲染幂等', (t) => {
    const dir = project(t);

    const before = run(dir, '--check');
    assert.equal(before.status, 1);
    assert.match(before.stderr, /INDEX\.md 不存在/);

    assert.equal(run(dir, '--write').status, 0);
    assert.equal(run(dir, '--check').status, 0);

    const first = indexOf(dir);
    assert.match(first, /## 根目录/);
    assert.match(first, /## ops\//);
    assert.match(first, /## specs\//);
    assert.match(first, /- 关键词：/);

    assert.equal(run(dir, '--write').status, 0);
    assert.equal(indexOf(dir), first);
});

test('场景 2：--missing 精确列出缺 keywords 的文档', (t) => {
    const dir = project(t);
    const target = at(dir, 'docs', 'specs', 'rate-limit-design.md');
    fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace(/^keywords:[^\r\n]*\r?\n/m, ''));

    const result = run(dir, '--missing');
    assert.equal(result.status, 0);
    assert.deepEqual(result.stdout.trim().split('\n'), ['docs/specs/rate-limit-design.md']);
});

test('场景 3：frontmatter 块标量按解析失败处理（fail-closed）', (t) => {
    const dir = project(t);
    const target = at(dir, 'docs', 'specs', 'cache-design.md');
    fs.writeFileSync(target, '---\ndescription: |\n  两行描述\n---\n\n# 缓存设计\n');

    const result = run(dir, '--check');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /不支持 YAML 块标量/);
});

test('场景 4：已存在非生成索引时 --write 拒绝，--force 才覆盖', (t) => {
    const dir = project(t);
    fs.writeFileSync(at(dir, 'docs', 'INDEX.md'), '# 手写索引\n\n- [架构](architecture.md)\n');

    const refused = run(dir, '--write');
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /拒绝覆盖/);

    const check = run(dir, '--check');
    assert.equal(check.status, 1);
    assert.match(check.stderr, /缺少生成标记/);

    assert.equal(run(dir, '--write', '--force').status, 0);
    assert.match(indexOf(dir), /请勿手工编辑/);
    assert.equal(run(dir, '--check').status, 0);
});

test('场景 5：文档漂移被 --check 发现，--write 后章节进入索引', (t) => {
    const dir = project(t);
    assert.equal(run(dir, '--write').status, 0);
    assert.equal(run(dir, '--check').status, 0);

    fs.appendFileSync(at(dir, 'docs', 'architecture.md'), '\n## 新增缓存层\n\n计划见 specs/cache-design.md。\n');

    const drift = run(dir, '--check');
    assert.equal(drift.status, 1);
    assert.match(drift.stderr, /与重新渲染结果不一致/);

    assert.equal(run(dir, '--write').status, 0);
    assert.equal(run(dir, '--check').status, 0);
    assert.match(indexOf(dir), /新增缓存层/);
});

test('场景 6：不可读目录记录 EACCES，--json 保持单行合法', { skip: process.platform === 'win32' && 'chmod 在 Windows 上不生效' }, (t) => {
    const dir = project(t);
    const ops = at(dir, 'docs', 'ops');
    fs.chmodSync(ops, 0o000);
    try {
        const check = run(dir, '--check');
        assert.equal(check.status, 1);
        assert.match(check.stderr, /docs\/ops：无法读取目录（EACCES）/);

        const json = run(dir, '--check', '--json');
        assert.equal(json.status, 1);
        assert.equal(json.stdout.trim().split('\n').length, 1);
        const payload = JSON.parse(json.stdout);
        assert.equal(payload.ok, false);
        assert.ok(payload.issues.some((issue) => issue.includes('EACCES')));
    } finally {
        fs.chmodSync(ops, 0o755);
    }
});

test('场景 7：索引超过 200 行时 stderr 告警，stdout 仍是合法 JSON', (t) => {
    const dir = project(t);
    fs.mkdirSync(at(dir, 'docs', 'bulk'));
    for (let i = 0; i < 60; i++) {
        const name = `doc-${String(i).padStart(2, '0')}.md`;
        fs.writeFileSync(
            at(dir, 'docs', 'bulk', name),
            `---\ndescription: 批量文档 ${i}\nkeywords: [bulk, ${i}]\n---\n\n# 文档 ${i}\n\n## 第一节\n\n## 第二节\n`
        );
    }

    const result = run(dir, '--write', '--json');
    assert.equal(result.status, 0);
    assert.match(result.stderr, /警告：索引超过 200 行/);
    assert.equal(result.stdout.trim().split('\n').length, 1);
    assert.equal(JSON.parse(result.stdout).ok, true);
});

test('场景 8：.index.json 提供元数据；非法条目被忽略但 --check 失败', (t) => {
    const dir = project(t);
    fs.writeFileSync(at(dir, 'docs', 'central-only.md'), '# 无 frontmatter 的文档\n\n## 章节甲\n');
    fs.writeFileSync(
        at(dir, 'docs', '.index.json'),
        JSON.stringify({
            version: 1,
            summary: '集中元数据示例',
            docs: {
                'docs/central-only.md': {
                    description: '元数据只在 .index.json 里',
                    keywords: ['集中元数据', 'central'],
                    when_to_read: '验证 JSON 通道'
                },
                'docs/nope.md': { description: '指向不存在的文档', keywords: ['x'] },
                '../outside.md': { description: '指向 docs 之外', keywords: ['y'] }
            }
        }, null, 2)
    );

    const missing = run(dir, '--missing');
    assert.equal(missing.status, 0);
    assert.equal(missing.stdout.trim(), '', '集中元数据应被识别，central-only 不算缺失');
    assert.match(missing.stderr, /docs\/nope\.md/);
    assert.match(missing.stderr, /\.\.\/outside\.md/);

    const check = run(dir, '--check');
    assert.equal(check.status, 1);
    assert.match(check.stderr, /指向不存在的文档/);
    assert.match(check.stderr, /包含非法路径段/);

    // 去掉非法条目后应恢复为可维护状态，且集中元数据进入索引
    const meta = JSON.parse(fs.readFileSync(at(dir, 'docs', '.index.json'), 'utf8'));
    delete meta.docs['docs/nope.md'];
    delete meta.docs['../outside.md'];
    fs.writeFileSync(at(dir, 'docs', '.index.json'), JSON.stringify(meta, null, 2));

    assert.equal(run(dir, '--write').status, 0);
    assert.equal(run(dir, '--check').status, 0);
    assert.match(indexOf(dir), /元数据只在 \.index\.json 里/);
});

test('场景 9（已知缺口）：L0 入口指针被删除时，--check 不会发现', (t) => {
    const dir = project(t);
    assert.equal(run(dir, '--write').status, 0);
    assert.equal(run(dir, '--check').status, 0);

    // 模拟有人删掉 CLAUDE.md 里的「深入文档」指针表：索引还在，但没人指路
    const guide = at(dir, 'CLAUDE.md');
    fs.writeFileSync(guide, fs.readFileSync(guide, 'utf8').split('## 深入文档')[0]);
    assert.doesNotMatch(fs.readFileSync(guide, 'utf8'), /docs\/INDEX\.md/);

    // 当前行为：仍然通过。脚本补齐 L0 校验后，本断言应改为 notEqual(status, 0)
    assert.equal(run(dir, '--check').status, 0);
});

test('场景 10（已知缺口）：泛词 keywords 也能通过校验', (t) => {
    const dir = project(t);
    fs.writeFileSync(
        at(dir, 'docs', 'vague.md'),
        '---\ndescription: 说明\nkeywords: [配置, 使用, 说明]\n---\n\n# 某文档\n\n## 内容\n'
    );

    assert.equal(run(dir, '--write').status, 0);
    assert.equal(run(dir, '--check').status, 0);
    assert.equal(JSON.parse(run(dir, '--check', '--json').stdout).ok, true);
});

test('场景 11：脚本不按阈值豁免，单篇文档也会要求索引', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-index-e2e-small-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(at(root, 'docs'));
    fs.writeFileSync(
        at(root, 'docs', 'only.md'),
        '---\ndescription: 唯一一篇\nkeywords: [only]\n---\n\n# 唯一\n'
    );

    const result = run(root, '--check');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /INDEX\.md 不存在，请运行 --write 生成/);
});

test('场景 12：--check-readme 要求 README 导航表覆盖全部文档', (t) => {
    const dir = project(t);
    const docs = [
        'docs/architecture.md',
        'docs/glossary.md',
        'docs/handoff.md',
        'docs/integration-guide.md',
        'docs/operator-runbook.md',
        'docs/ops/alerts.md',
        'docs/ops/backup.md',
        'docs/specs/cache-design.md',
        'docs/specs/rate-limit-design.md'
    ];

    const withoutTable = run(dir, '--check-readme');
    assert.equal(withoutTable.status, 1);
    assert.match(withoutTable.stderr, /未出现在 README\.md 的文档导航中/);

    const rows = docs.map((rel) => `| [${path.basename(rel)}](${rel}) | 示例 | 需要时 |`);
    fs.appendFileSync(
        at(dir, 'README.md'),
        ['', '## 文档', '', '| 文档 | 内容 | 何时读 |', '|---|---|---|', ...rows, ''].join('\n')
    );
    assert.equal(run(dir, '--check-readme').status, 0);

    fs.appendFileSync(at(dir, 'README.md'), '- [幽灵](docs/ghost.md)\n');
    const dangling = run(dir, '--check-readme');
    assert.equal(dangling.status, 1);
    assert.match(dangling.stderr, /指向不存在的文档/);
});
