/**
 * docs-index.mjs 的回归测试。
 * 运行：node --test skills/sync-docs/scripts/docs-index.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'docs-index.mjs');
const MARKER = '<!-- 由 skills/sync-docs/scripts/docs-index.mjs 生成，请勿手工编辑 -->';

function makeRepo(t, files) {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-index-test-'));
    t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(repo, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
    }
    return repo;
}

function run(repo, args) {
    return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: 'utf8' });
}

function indexContent(repo) {
    return fs.readFileSync(path.join(repo, 'docs', 'INDEX.md'), 'utf8');
}

function fm(lines) {
    return `---\n${lines.join('\n')}\n---\n`;
}

function topDoc(overrides = {}) {
    const lines = [
        `title: ${overrides.title ?? '示例'}`,
        `description: ${overrides.description ?? '示例摘要'}`,
        `keywords: [${(overrides.keywords ?? ['示例词']).join(', ')}]`
    ];
    if (overrides.when_to_read) lines.push(`when_to_read: ${overrides.when_to_read}`);
    if (overrides.updated) lines.push(`updated: ${overrides.updated}`);
    return lines;
}

test('frontmatter 渲染 golden：分组、章节、何时读、更新与阅读顺序', (t) => {
    const repo = makeRepo(t, {
        'docs/architecture.md': `${fm([
            'title: 架构',
            'description: 服务分层、请求链路与事件投递模型',
            'keywords: [分层架构, 事件驱动, Outbox]',
            'when_to_read: 改跨模块调用、排查数据一致性',
            'updated: 2026-12-27'
        ])}\n# 架构\n\n## 总体架构\n\n## 请求链路\n`,
        'docs/specs/foo.md': `${fm([
            'title: Foo 规范',
            'description: Foo 的接口约定',
            'keywords:',
            '  - foo',
            '  - 接口'
        ])}\n# Foo\n\n## 约定\n`,
        'docs/.index.json': JSON.stringify({
            version: 1,
            summary: '服务端文档导航',
            reading_order: ['docs/architecture.md', 'docs/specs/foo.md'],
            docs: {}
        })
    });

    const res = run(repo, ['--write']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, '已生成 docs/INDEX.md\n');

    const golden = [
        '# 文档索引',
        '',
        '> 服务端文档导航',
        '',
        MARKER,
        '',
        '## 推荐阅读顺序',
        '',
        '1. [架构](<architecture.md>) — 服务分层、请求链路与事件投递模型',
        '2. [Foo 规范](<specs/foo.md>) — Foo 的接口约定',
        '',
        '## 根目录',
        '',
        '### [architecture.md](<architecture.md>)',
        '- 摘要：服务分层、请求链路与事件投递模型',
        '- 关键词：分层架构 / 事件驱动 / Outbox',
        '- 章节：总体架构 / 请求链路',
        '- 何时读：改跨模块调用、排查数据一致性',
        '- 更新：2026-12-27',
        '',
        '## specs/',
        '',
        '### [specs/foo.md](<specs/foo.md>)',
        '- 摘要：Foo 的接口约定',
        '- 关键词：foo / 接口',
        '- 章节：约定',
        ''
    ].join('\n');

    assert.equal(indexContent(repo), golden);
});

test('集中 JSON 元数据补全、frontmatter 覆盖与标题缺省链', (t) => {
    const repo = makeRepo(t, {
        'docs/from-json.md': '# 正文标题\n\n正文。\n',
        'docs/override.md': `${fm(['title: 前置标题', 'description: 前置摘要'])}\n# 忽略\n`,
        'docs/keywords-string.md': `${fm(['description: 字符串关键词', 'keywords: 甲, 乙，丙'])}\n`,
        'docs/no-title.md': '# 只有 H1\n',
        'docs/no-heading.md': '没有标题也没有元数据。\n',
        'docs/.index.json': JSON.stringify({
            version: 1,
            reading_order: [
                'docs/from-json.md',
                'docs/override.md',
                'docs/no-title.md',
                'docs/no-heading.md'
            ],
            docs: {
                'docs/from-json.md': {
                    title: '集中标题',
                    description: '集中摘要',
                    keywords: ['a', 'b'],
                    when_to_read: '集中场景',
                    updated: '2026-01-01'
                },
                'docs/override.md': {
                    title: '集中标题',
                    description: '集中摘要',
                    keywords: ['集中关键词'],
                    when_to_read: '集中场景',
                    updated: '2026-01-01'
                }
            }
        })
    });

    const res = run(repo, ['--write']);
    assert.equal(res.status, 0, res.stderr);
    const content = indexContent(repo);

    assert.match(content, /^1\. \[集中标题\]\(<from-json\.md>\) — 集中摘要$/m);
    assert.match(content, /^2\. \[前置标题\]\(<override\.md>\) — 前置摘要$/m);
    assert.match(content, /^3\. \[只有 H1\]\(<no-title\.md>\)$/m);
    assert.match(content, /^4\. \[no-heading\]\(<no-heading\.md>\)$/m);
    assert.match(content, /- 关键词：集中关键词\n- 何时读：集中场景\n- 更新：2026-01-01/);
    assert.match(content, /- 关键词：甲 \/ 乙 \/ 丙/);
});

test('缺元数据：--missing 列出、--check 失败、--write 渲染待补充', (t) => {
    const repo = makeRepo(t, {
        'docs/good.md': `${fm(topDoc())}\n`,
        'docs/no-desc.md': `${fm(['title: 缺摘要', 'keywords: [a]'])}\n`,
        'docs/no-kw.md': `${fm(['title: 缺关键词', 'description: 有摘要'])}\n`,
        'docs/broken.md': '---\ntitle: 坏\n这行没有冒号\n---\n\n# 坏\n'
    });

    const missing = run(repo, ['--missing']);
    assert.equal(missing.status, 0, missing.stderr);
    assert.equal(missing.stdout, 'docs/broken.md\ndocs/no-desc.md\ndocs/no-kw.md\n');

    const check = run(repo, ['--check']);
    assert.equal(check.status, 1);
    for (const rel of ['docs/no-desc.md', 'docs/no-kw.md', 'docs/broken.md']) {
        assert.ok(check.stderr.includes(`${rel}：缺少 description 或 keywords`), `${rel} 未报告缺元数据`);
    }
    assert.ok(check.stderr.includes('docs/broken.md：frontmatter 解析失败'));

    const write = run(repo, ['--write']);
    assert.equal(write.status, 0, write.stderr);
    const content = indexContent(repo);
    assert.equal(content.match(/- 摘要：（待补充）/g).length, 2);
    assert.equal(content.match(/- 关键词：（待补充）/g).length, 2);
});

test('reading_order：去重、渲染顺序与未知条目 issue', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc({ title: 'A' }))}\n`,
        'docs/b.md': `${fm(topDoc({ title: 'B' }))}\n`,
        'docs/.index.json': JSON.stringify({
            version: 1,
            reading_order: ['docs/b.md', 'docs/a.md', 'docs/b.md', 'docs/ghost.md'],
            docs: {}
        })
    });

    const write = run(repo, ['--write']);
    assert.equal(write.status, 0, write.stderr);
    assert.ok(write.stderr.includes('reading_order 条目「docs/ghost.md」指向不存在的文档，已忽略'));
    const content = indexContent(repo);
    assert.match(content, /^1\. \[B\]\(<b\.md>\)/m);
    assert.match(content, /^2\. \[A\]\(<a\.md>\)/m);
    assert.equal(content.match(/^\d+\. /gm).length, 2);
    assert.ok(!content.includes('ghost'));

    const check = run(repo, ['--check']);
    assert.equal(check.status, 1);
    assert.ok(check.stderr.includes('docs/ghost.md'));
});

test('扫描排除：INDEX.md、隐藏项、node_modules、非 md 与符号链接', (t) => {
    const files = {
        'docs/keep.md': `${fm(topDoc())}\n`,
        'docs/.hidden.md': '无元数据\n',
        'docs/.hidden-dir/inside.md': '无元数据\n',
        'docs/node_modules/pkg.md': '无元数据\n',
        'docs/notes.txt': '不是 Markdown\n',
        'outside.md': '外部文档\n'
    };
    const repo = makeRepo(t, files);

    let symlinkCreated = false;
    try {
        fs.symlinkSync(path.join(repo, 'outside.md'), path.join(repo, 'docs', 'link.md'), 'file');
        symlinkCreated = true;
    } catch {
        symlinkCreated = false;
    }

    const missing = run(repo, ['--missing']);
    assert.equal(missing.status, 0, missing.stderr);
    assert.equal(missing.stdout, '');

    const write = run(repo, ['--write']);
    assert.equal(write.status, 0, write.stderr);
    const content = indexContent(repo);
    assert.ok(content.includes('### [keep.md](<keep.md>)'));
    for (const unwanted of ['.hidden', 'hidden-dir', 'node_modules', 'notes.txt', 'outside.md']) {
        assert.ok(!content.includes(unwanted), `索引不应包含 ${unwanted}`);
    }
    if (symlinkCreated) assert.ok(!content.includes('link.md'), '符号链接文件不应出现在索引中');

    const again = run(repo, ['--write']);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(indexContent(repo), content, 'INDEX.md 自身不应被扫描进索引');
});

test('章节：忽略 fenced code 内标题，超过 8 个截断', (t) => {
    const body = [
        '# T',
        '',
        ...Array.from({ length: 10 }, (_, i) => `## S${i + 1}\n`),
        '```md',
        '## 伪标题',
        '```',
        ''
    ].join('\n');
    const repo = makeRepo(t, {
        'docs/sections.md': `${fm(topDoc())}\n${body}`
    });

    const res = run(repo, ['--write']);
    assert.equal(res.status, 0, res.stderr);
    const content = indexContent(repo);
    assert.ok(content.includes('- 章节：S1 / S2 / S3 / S4 / S5 / S6 / S7 / S8 / …'));
    assert.ok(!content.includes('伪标题'));
    assert.ok(!content.includes('S9'));
});

test('中文与空格路径：链接为相对路径且不转义', (t) => {
    const repo = makeRepo(t, {
        'docs/根.md': `${fm(topDoc({ title: '根' }))}\n`,
        'docs/中文 目录/含 空格.md': `${fm(topDoc({ title: '空格' }))}\n`
    });

    const res = run(repo, ['--write']);
    assert.equal(res.status, 0, res.stderr);
    const content = indexContent(repo);
    assert.ok(content.includes('### [中文 目录/含 空格.md](<中文 目录/含 空格.md>)'));
    assert.ok(content.includes('## 中文 目录/'));
    assert.ok(fs.existsSync(path.join(repo, 'docs', '中文 目录', '含 空格.md')));
    assert.ok(!content.includes('%E4'), '链接不应做百分号转义');
});

test('--write 后 --check 通过；改动文档后 --check 失败并提示不一致', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc())}\n# A\n\n## 一\n`
    });

    assert.equal(run(repo, ['--write']).status, 0);
    const ok = run(repo, ['--check']);
    assert.equal(ok.status, 0);
    assert.equal(ok.stdout, '');
    assert.equal(ok.stderr, '');

    fs.appendFileSync(path.join(repo, 'docs', 'a.md'), '\n## 二\n');
    const stale = run(repo, ['--check']);
    assert.equal(stale.status, 1);
    assert.ok(stale.stderr.includes('不一致'));

    assert.equal(run(repo, ['--write']).status, 0);
    assert.equal(run(repo, ['--check']).status, 0);
});

test('已存在非生成索引：--write 拒绝，--force 覆盖', (t) => {
    const manual = '# 手工索引\n\n手写内容。\n';
    const repo = makeRepo(t, {
        'docs/INDEX.md': manual,
        'docs/a.md': `${fm(topDoc())}\n`
    });

    const refuse = run(repo, ['--write']);
    assert.equal(refuse.status, 1);
    assert.ok(refuse.stderr.includes('拒绝覆盖'));
    assert.equal(indexContent(repo), manual);

    const forced = run(repo, ['--write', '--force']);
    assert.equal(forced.status, 0, forced.stderr);
    const content = indexContent(repo);
    assert.ok(content.startsWith('# 文档索引\n'));
    assert.ok(content.includes(MARKER));
});

test('.index.json 指向 docs 外或不存在的文件：--check 失败', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc())}\n`,
        'docs/.index.json': JSON.stringify({
            version: 1,
            docs: {
                'docs/missing.md': { description: '不存在' },
                '../outside.md': { description: '越界' },
                '/etc/passwd': { description: '绝对路径' }
            }
        })
    });

    const check = run(repo, ['--check']);
    assert.equal(check.status, 1);
    assert.ok(check.stderr.includes('「docs/missing.md」指向不存在的文档'));
    assert.ok(check.stderr.includes('「../outside.md」包含非法路径段'));
    assert.ok(check.stderr.includes('「/etc/passwd」必须是仓库相对路径'));

    const write = run(repo, ['--write']);
    assert.equal(write.status, 0, write.stderr);
    assert.ok(!indexContent(repo).includes('passwd'), '越界条目不应渲染');
});

test('docs 不存在或为空：--check 跳过并退出 0，--write 不写', (t) => {
    for (const files of [{}, { 'docs/.keep': '' }]) {
        const repo = makeRepo(t, files);
        const check = run(repo, ['--check']);
        assert.equal(check.status, 0);
        assert.ok(`${check.stdout}${check.stderr}`.includes('跳过'));

        const write = run(repo, ['--write']);
        assert.equal(write.status, 0);
        assert.ok(!fs.existsSync(path.join(repo, 'docs', 'INDEX.md')));

        const json = run(repo, ['--check', '--json']);
        assert.equal(json.status, 0);
        assert.deepEqual(JSON.parse(json.stdout), { ok: true, docs: [], missing: [], issues: [] });
    }
});

test('--write 幂等：连续两次渲染内容一致', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc({ title: 'A' }))}\n# A\n\n## 一\n`,
        'docs/sub/b.md': `${fm(topDoc({ title: 'B' }))}\n# B\n`,
        'docs/.index.json': JSON.stringify({
            version: 1,
            summary: '导航',
            reading_order: ['docs/a.md', 'docs/sub/b.md'],
            docs: {}
        })
    });

    assert.equal(run(repo, ['--write']).status, 0);
    const first = indexContent(repo);
    assert.equal(run(repo, ['--write']).status, 0);
    assert.equal(indexContent(repo), first);
});

test('--json 输出形状固定且不混人类可读文本', (t) => {
    const okRepo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc())}\n`
    });
    const okWrite = run(okRepo, ['--write', '--json']);
    assert.equal(okWrite.status, 0);
    const okOut = JSON.parse(okWrite.stdout);
    assert.deepEqual(Object.keys(okOut).sort(), ['docs', 'issues', 'missing', 'ok']);
    assert.equal(okOut.ok, true);
    assert.deepEqual(okOut.docs, ['docs/a.md']);
    assert.deepEqual(okOut.missing, []);
    assert.deepEqual(okOut.issues, []);

    const badRepo = makeRepo(t, {
        'docs/a.md': `${fm(['title: 缺', 'keywords: [k]'])}\n`
    });
    const bad = run(badRepo, ['--check', '--json']);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout.trim().split('\n').length, 1, 'stdout 只能有一行 JSON');
    const badOut = JSON.parse(bad.stdout);
    assert.deepEqual(Object.keys(badOut).sort(), ['docs', 'issues', 'missing', 'ok']);
    assert.equal(badOut.ok, false);
    assert.deepEqual(badOut.missing, ['docs/a.md']);
    assert.ok(badOut.issues.length > 0);

    const missingJson = run(badRepo, ['--missing', '--json']);
    assert.equal(missingJson.status, 0);
    assert.deepEqual(JSON.parse(missingJson.stdout).missing, ['docs/a.md']);
});

test('文档删空但已有生成索引：--check 失败，--write 重写空索引后通过', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc())}\n`
    });
    assert.equal(run(repo, ['--write']).status, 0);
    assert.ok(indexContent(repo).includes('a.md'));

    fs.rmSync(path.join(repo, 'docs', 'a.md'));

    const stale = run(repo, ['--check']);
    assert.equal(stale.status, 1);
    assert.ok(stale.stderr.includes('不一致'));

    const rewrite = run(repo, ['--write']);
    assert.equal(rewrite.status, 0, rewrite.stderr);
    assert.equal(indexContent(repo), `# 文档索引\n\n${MARKER}\n`);
    assert.ok(!indexContent(repo).includes('a.md'), '重写后不应残留已删除文档');

    const check = run(repo, ['--check']);
    assert.equal(check.status, 0, check.stderr);

    const missing = run(repo, ['--missing']);
    assert.equal(missing.status, 0);
    assert.equal(missing.stdout, '');
});

test('CRLF 索引在 --check 下不误报，写入仍为 LF', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc())}\n`
    });
    assert.equal(run(repo, ['--write']).status, 0);

    const indexFile = path.join(repo, 'docs', 'INDEX.md');
    fs.writeFileSync(indexFile, indexContent(repo).replace(/\n/g, '\r\n'));
    assert.ok(indexContent(repo).includes('\r\n'));

    const check = run(repo, ['--check']);
    assert.equal(check.status, 0, check.stderr);
    assert.equal(check.stderr, '');
});

test('任意目录下的 index.md（不区分大小写）都不收录为文档', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc())}\n`,
        'docs/specs/INDEX.md': '子目录索引，无元数据。\n',
        'docs/INDEX.md': '# 手工索引\n'
    });

    const missing = run(repo, ['--missing']);
    assert.equal(missing.status, 0);
    assert.equal(missing.stdout, '');

    const write = run(repo, ['--write', '--force']);
    assert.equal(write.status, 0, write.stderr);
    const content = indexContent(repo);
    assert.ok(!content.includes('specs/INDEX.md'), '子目录 INDEX.md 不应收录');
    assert.ok(!content.includes('](<INDEX.md>)'), 'INDEX.md 自身不应收录');

    // 指定大小写不同的索引路径时，也不得把 docs/INDEX.md 当作文档
    const lower = run(repo, ['--write', '--force', '--index', 'docs/index.md']);
    assert.equal(lower.status, 0, lower.stderr);
    const lowerPath = path.join(repo, 'docs', 'index.md');
    const lowerContent = fs.readFileSync(lowerPath, 'utf8');
    assert.ok(!lowerContent.includes('](<INDEX.md>)') && !lowerContent.includes('](<index.md>)'));

    const lowerCheck = run(repo, ['--check', '--index', 'docs/index.md']);
    assert.equal(lowerCheck.status, 0, lowerCheck.stderr);
});

test('块数组项允许与键同缩进且不吞掉结束符 ---', (t) => {
    const repo = makeRepo(t, {
        'docs/block.md': `${[
            '---',
            'description: 列零块数组',
            'keywords:',
            '- 分层架构',
            '- 事件驱动',
            '---',
            '',
            '# 块数组'
        ].join('\n')}\n`
    });

    assert.equal(run(repo, ['--missing']).stdout, '');
    const write = run(repo, ['--write']);
    assert.equal(write.status, 0);
    assert.equal(write.stderr, '');
    assert.ok(indexContent(repo).includes('- 关键词：分层架构 / 事件驱动'));
});

test('块标量指示符 |、> 带 +/- 时按不支持报解析失败', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': '---\ndescription: |-\n  第一行\n  第二行\nkeywords: [a]\n---\n\n# A\n',
        'docs/b.md': '---\ndescription: >+\n  第一行\nkeywords: [b]\n---\n\n# B\n'
    });

    const check = run(repo, ['--check']);
    assert.equal(check.status, 1);
    assert.ok(check.stderr.includes('docs/a.md：frontmatter 解析失败（第 2 行：不支持 YAML 块标量）'));
    assert.ok(check.stderr.includes('docs/b.md：frontmatter 解析失败（第 2 行：不支持 YAML 块标量）'));

    const missing = run(repo, ['--missing']);
    assert.equal(missing.status, 0);
    assert.equal(missing.stdout, 'docs/a.md\ndocs/b.md\n');
});

test('.index.json 为 null：报顶层必须是对象，--check 失败', (t) => {
    const repo = makeRepo(t, {
        'docs/a.md': `${fm(topDoc())}\n`,
        'docs/.index.json': 'null\n'
    });

    const check = run(repo, ['--check']);
    assert.equal(check.status, 1);
    assert.ok(check.stderr.includes('docs/.index.json 顶层必须是对象'));

    const write = run(repo, ['--write']);
    assert.equal(write.status, 0, write.stderr);
    assert.ok(indexContent(repo).includes('a.md'));
});

test('--json 模式下超 200 行警告写 stderr，不污染 stdout JSON', (t) => {
    const files = {};
    for (let i = 1; i <= 60; i++) {
        files[`docs/d${i}.md`] = `---\ndescription: 文档 ${i}\nkeywords: [k${i}]\n---\n\n# D${i}\n`;
    }
    const repo = makeRepo(t, files);

    const write = run(repo, ['--write', '--json']);
    assert.equal(write.status, 0);
    assert.ok(write.stderr.includes('警告：索引超过 200 行'));
    const writeOut = JSON.parse(write.stdout);
    assert.equal(writeOut.ok, true);
    assert.deepEqual(Object.keys(writeOut).sort(), ['docs', 'issues', 'missing', 'ok']);

    const check = run(repo, ['--check', '--json']);
    assert.equal(check.status, 0);
    assert.ok(check.stderr.includes('警告：索引超过 200 行'));
    assert.equal(JSON.parse(check.stdout).ok, true);
});
