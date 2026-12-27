#!/usr/bin/env node
/**
 * docs-index.mjs — 扫描 docs 下的 Markdown 元数据，校验并生成文档索引。
 *
 * 用法：
 *   node docs-index.mjs [--root <repo>] [--docs <dir>] [--index <file>]
 *       [--write | --check | --missing] [--force] [--json]
 *
 * 契约见 skills/sync-docs/references/docs-index.md。
 * 仅使用 Node 标准库，支持 macOS / Linux / Windows。
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const MARKER = '<!-- 由 skills/sync-docs/scripts/docs-index.mjs 生成，请勿手工编辑 -->';
const MAX_SECTIONS = 8;
const MAX_INDEX_LINES = 200;
const FALLBACK = '（待补充）';

const USAGE = `用法：node docs-index.mjs [--root <repo>] [--docs <dir>] [--index <file>]
    [--write | --check | --missing] [--force] [--json]`;

const SCALAR_FIELDS = ['title', 'description', 'when_to_read', 'updated'];

function parseArgs(argv) {
    const opts = { root: '.', docs: 'docs', index: null, mode: 'check', force: false, json: false };
    const modes = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--write' || arg === '--check' || arg === '--missing') {
            modes.push(arg.slice(2));
        } else if (arg === '--force') {
            opts.force = true;
        } else if (arg === '--json') {
            opts.json = true;
        } else if (arg === '--root' || arg === '--docs' || arg === '--index') {
            const value = argv[++i];
            if (value === undefined) throw new Error(`缺少 ${arg} 的参数值`);
            opts[arg.slice(2)] = value;
        } else if (arg === '--help' || arg === '-h') {
            opts.help = true;
        } else {
            throw new Error(`未知参数：${arg}`);
        }
    }
    if (new Set(modes).size > 1) throw new Error('--write、--check、--missing 只能指定一个');
    if (modes.length) opts.mode = modes[0];
    return opts;
}

function toPosix(p) {
    return p.split(path.sep).join('/');
}

function stripBom(text) {
    return text.replace(/^\uFEFF/, '');
}

// 递归收集 docs 下的 Markdown 文件，跳过隐藏项、node_modules、符号链接与索引自身。
function scanDocs(docsAbs, indexAbs) {
    const files = [];
    const indexResolved = path.resolve(indexAbs);

    function walk(dir) {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            if (entry.isSymbolicLink()) continue;
            if (entry.name.startsWith('.')) continue;
            if (entry.name === 'node_modules') continue;
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(abs);
            } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
                // 任意目录下的 index.md（不区分大小写）都是索引，不作为文档收录
                if (entry.name.toLowerCase() === 'index.md') continue;
                if (path.resolve(abs) === indexResolved) continue;
                files.push(abs);
            }
        }
    }

    walk(docsAbs);
    return files;
}

// 解析文件开头的 frontmatter（允许 BOM）；返回原始字段与正文。
function parseFrontmatter(text) {
    const content = stripBom(text);
    const lines = content.split(/\r?\n/);
    if (!lines.length || lines[0].trim() !== '---') {
        return { data: {}, body: content, error: null };
    }
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === '---') {
            end = i;
            break;
        }
    }
    if (end === -1) return { data: {}, body: content, error: '缺少结束的 ---' };

    const data = {};
    let currentKey = null;
    for (let i = 1; i < end; i++) {
        const line = lines[i];
        if (line.trim() === '' || /^\s*#/.test(line)) continue;

        // 块数组项允许与键同缩进（列 0），但不能吞掉 --- 等以 - 开头的键行
        const blockItem = line.match(/^\s*-(?:\s+(.*))?$/);
        if (blockItem) {
            if (!currentKey) return { data: {}, body: content, error: `第 ${i + 1} 行：数组项缺少字段名` };
            if (!Array.isArray(data[currentKey])) {
                return { data: {}, body: content, error: `第 ${i + 1} 行：字段 ${currentKey} 不是数组` };
            }
            data[currentKey].push(parseScalar(blockItem[1] ?? ''));
            continue;
        }

        const kv = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
        if (!kv) return { data: {}, body: content, error: `第 ${i + 1} 行无法解析：${line.trim()}` };
        const key = kv[1];
        const raw = (kv[2] ?? '').trim();
        currentKey = key;

        if (raw === '') {
            data[key] = [];
        } else if (/^[>|][+-]?(\s|$)/.test(raw)) {
            return { data: {}, body: content, error: `第 ${i + 1} 行：不支持 YAML 块标量` };
        } else if (raw.startsWith('[')) {
            if (!raw.endsWith(']')) return { data: {}, body: content, error: `第 ${i + 1} 行：行内数组缺少 ]` };
            data[key] = splitInlineArray(raw.slice(1, -1)).map(parseScalar);
        } else {
            data[key] = parseScalar(raw);
        }
    }

    return { data, body: lines.slice(end + 1).join('\n'), error: null };
}

function parseScalar(raw) {
    const text = raw.trim();
    if (text.length >= 2) {
        const first = text[0];
        const last = text[text.length - 1];
        if (first === '"' && last === '"') {
            return text.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        }
        if (first === "'" && last === "'") {
            return text.slice(1, -1).replace(/''/g, "'");
        }
    }
    return text;
}

function splitInlineArray(inner) {
    const parts = [];
    let current = '';
    let quote = null;
    for (const ch of inner) {
        if (quote) {
            current += ch;
            if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
        } else if (ch === ',') {
            parts.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    parts.push(current);
    return parts.map((p) => p.trim()).filter((p) => p !== '');
}

function normalizeKeywords(value) {
    if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
    if (typeof value === 'string') {
        return value.split(/[,，]/).map((v) => v.trim()).filter(Boolean);
    }
    return [];
}

function normalizeFrontmatterMeta(data) {
    const meta = {};
    for (const field of SCALAR_FIELDS) {
        const value = data[field];
        if (value === undefined) continue;
        if (Array.isArray(value)) {
            if (value.length === 0) continue;
            throw new Error(`字段 ${field} 不能是数组`);
        }
        meta[field] = String(value).trim();
    }
    if (data.keywords !== undefined) meta.keywords = normalizeKeywords(data.keywords);
    return meta;
}

function normalizeJsonMeta(value) {
    const meta = {};
    for (const field of SCALAR_FIELDS) {
        if (typeof value[field] === 'string') meta[field] = value[field].trim();
    }
    meta.keywords = normalizeKeywords(value.keywords);
    return meta;
}

function mergeMeta(frontmatter, central) {
    const merged = {};
    for (const field of SCALAR_FIELDS) {
        merged[field] = frontmatter[field] || central[field] || '';
    }
    merged.keywords = frontmatter.keywords && frontmatter.keywords.length ? frontmatter.keywords : central.keywords || [];
    return merged;
}

function cleanHeading(text) {
    return text.replace(/[ \t]+#+[ \t]*$/, '').trim();
}

// 提取正文的一级/二级标题，忽略 fenced code 内的伪标题。
function extractHeadings(body) {
    const h1 = [];
    const h2 = [];
    let inFence = false;
    for (const line of body.split(/\r?\n/)) {
        if (/^ {0,3}(`{3,}|~{3,})/.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        let match = line.match(/^ {0,3}#(?!#)[ \t]+(.*)$/);
        if (match) {
            h1.push(cleanHeading(match[1]));
            continue;
        }
        match = line.match(/^ {0,3}##(?!#)[ \t]+(.*)$/);
        if (match) h2.push(cleanHeading(match[1]));
    }
    return { h1, h2 };
}

// 条目必须是仓库相对的 posix 路径，且指向 docs 内已扫描到的文档。
function entryProblem(root, docsAbs, scanned, key) {
    if (typeof key !== 'string' || key === '') return '不是字符串路径';
    if (key.includes('\\')) return '必须使用 / 作为分隔符';
    if (key.startsWith('/') || /^[A-Za-z]:/.test(key)) return '必须是仓库相对路径';
    const segments = key.split('/');
    if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return '包含非法路径段';
    const abs = path.resolve(root, key);
    const rel = path.relative(docsAbs, abs);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return '指向 docs 之外';
    if (!scanned.has(abs)) return '指向不存在的文档';
    return null;
}

function collectDocs(ctx, files) {
    const { root, docsAbs, issues } = ctx;
    const relRoot = (abs) => toPosix(path.relative(root, abs));
    const scanned = new Set(files.map((abs) => path.resolve(abs)));

    const jsonFile = path.join(docsAbs, '.index.json');
    const jsonRel = relRoot(jsonFile);
    let central = { summary: '', readingOrder: [], docs: new Map() };

    if (fs.existsSync(jsonFile)) {
        let parsed;
        let parsedOk = true;
        try {
            parsed = JSON.parse(stripBom(fs.readFileSync(jsonFile, 'utf8')));
        } catch (err) {
            issues.push(`${jsonRel} 不是合法 JSON：${err.message}`);
            parsedOk = false;
        }
        if (parsedOk) {
            if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                issues.push(`${jsonRel} 顶层必须是对象`);
            } else {
                if (typeof parsed.summary === 'string') central.summary = parsed.summary.trim();
                if (parsed.reading_order !== undefined) {
                    if (!Array.isArray(parsed.reading_order)) {
                        issues.push(`${jsonRel} 的 reading_order 必须是数组`);
                    } else {
                        for (const item of parsed.reading_order) {
                            if (typeof item !== 'string') {
                                issues.push(`${jsonRel} 的 reading_order 含非字符串条目`);
                                continue;
                            }
                            const problem = entryProblem(root, docsAbs, scanned, item);
                            if (problem) {
                                issues.push(`${jsonRel} 的 reading_order 条目「${item}」${problem}，已忽略`);
                                continue;
                            }
                            central.readingOrder.push(item);
                        }
                    }
                }
                if (parsed.docs !== undefined) {
                    if (parsed.docs === null || typeof parsed.docs !== 'object' || Array.isArray(parsed.docs)) {
                        issues.push(`${jsonRel} 的 docs 必须是对象`);
                    } else {
                        for (const [key, value] of Object.entries(parsed.docs)) {
                            const problem = entryProblem(root, docsAbs, scanned, key);
                            if (problem) {
                                issues.push(`${jsonRel} 的条目「${key}」${problem}，已忽略`);
                                continue;
                            }
                            if (value === null || typeof value !== 'object' || Array.isArray(value)) {
                                issues.push(`${jsonRel} 的条目「${key}」元数据必须是对象，已忽略`);
                                continue;
                            }
                            central.docs.set(key, normalizeJsonMeta(value));
                        }
                    }
                }
            }
        }
    }

    const docs = files.map((abs) => {
        const rel = relRoot(abs);
        const text = fs.readFileSync(abs, 'utf8');
        const parsed = parseFrontmatter(text);
        let frontmatter = {};
        if (parsed.error) {
            issues.push(`${rel}：frontmatter 解析失败（${parsed.error}）`);
        } else {
            try {
                frontmatter = normalizeFrontmatterMeta(parsed.data);
            } catch (err) {
                issues.push(`${rel}：frontmatter 解析失败（${err.message}）`);
            }
        }
        const merged = mergeMeta(frontmatter, central.docs.get(rel) || {});
        const headings = extractHeadings(parsed.body);
        const title = merged.title || headings.h1[0] || path.basename(abs).replace(/\.md$/i, '');
        return {
            abs,
            relRoot: rel,
            relDocs: toPosix(path.relative(docsAbs, abs)),
            title,
            description: merged.description,
            keywords: merged.keywords,
            whenToRead: merged.when_to_read,
            updated: merged.updated,
            sections: headings.h2
        };
    });

    return { docs, summary: central.summary, readingOrder: central.readingOrder };
}

function linkFor(ctx, doc) {
    return toPosix(path.relative(path.dirname(ctx.indexAbs), doc.abs));
}

function renderIndex(ctx, docs, summary, readingOrder) {
    const lines = ['# 文档索引', ''];
    if (summary) lines.push(`> ${summary}`, '');
    lines.push(MARKER, '');

    const byPath = new Map(docs.map((doc) => [doc.relRoot, doc]));
    const ordered = [];
    const seen = new Set();
    for (const rel of readingOrder) {
        if (seen.has(rel)) continue;
        seen.add(rel);
        const doc = byPath.get(rel);
        if (doc) ordered.push(doc);
    }
    if (ordered.length) {
        lines.push('## 推荐阅读顺序', '');
        ordered.forEach((doc, index) => {
            const suffix = doc.description ? ` — ${doc.description}` : '';
            lines.push(`${index + 1}. [${doc.title}](<${linkFor(ctx, doc)}>)${suffix}`);
        });
        lines.push('');
    }

    const groups = new Map();
    for (const doc of docs) {
        const dir = path.posix.dirname(doc.relDocs);
        const key = dir === '.' ? '' : dir;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(doc);
    }
    const subdirs = [...groups.keys()].filter((key) => key !== '').sort();
    const order = groups.has('') ? ['', ...subdirs] : subdirs;

    for (const dir of order) {
        lines.push(dir === '' ? '## 根目录' : `## ${dir}/`, '');
        const items = groups
            .get(dir)
            .sort((a, b) => (a.relDocs < b.relDocs ? -1 : a.relDocs > b.relDocs ? 1 : 0));
        for (const doc of items) {
            lines.push(`### [${doc.relDocs}](<${linkFor(ctx, doc)}>)`);
            lines.push(`- 摘要：${doc.description || FALLBACK}`);
            lines.push(`- 关键词：${doc.keywords.length ? doc.keywords.join(' / ') : FALLBACK}`);
            if (doc.sections.length) {
                let sectionText = doc.sections.slice(0, MAX_SECTIONS).join(' / ');
                if (doc.sections.length > MAX_SECTIONS) sectionText += ' / …';
                lines.push(`- 章节：${sectionText}`);
            }
            if (doc.whenToRead) lines.push(`- 何时读：${doc.whenToRead}`);
            if (doc.updated) lines.push(`- 更新：${doc.updated}`);
            lines.push('');
        }
    }

    return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

function countLines(content) {
    return content.replace(/\n$/, '').split('\n').length;
}

function warnIfTooLong(rendered) {
    const lines = countLines(rendered);
    if (lines > MAX_INDEX_LINES) {
        process.stderr.write(`警告：索引超过 ${MAX_INDEX_LINES} 行（${lines} 行），建议按目录拆分\n`);
    }
}

function displayPath(root, abs) {
    const rel = path.relative(root, abs);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return toPosix(abs);
    return toPosix(rel);
}

function readIfExists(abs) {
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
}

function missingList(docs) {
    return docs
        .filter((doc) => !doc.description || doc.keywords.length === 0)
        .map((doc) => doc.relRoot)
        .sort();
}

function printJson(payload) {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function main(argv) {
    let opts;
    try {
        opts = parseArgs(argv);
    } catch (err) {
        process.stderr.write(`错误：${err.message}\n${USAGE}\n`);
        return 1;
    }
    if (opts.help) {
        process.stdout.write(`${USAGE}\n`);
        return 0;
    }

    const root = path.resolve(opts.root);
    const docsAbs = path.resolve(root, opts.docs);
    const indexAbs = opts.index ? path.resolve(root, opts.index) : path.join(docsAbs, 'INDEX.md');
    const ctx = { root, docsAbs, indexAbs, issues: [] };

    const docsRel = displayPath(root, docsAbs);
    const indexRel = displayPath(root, indexAbs);
    const hasDocsDir = fs.existsSync(docsAbs) && fs.statSync(docsAbs).isDirectory();
    const files = hasDocsDir ? scanDocs(docsAbs, indexAbs) : [];
    const current = readIfExists(indexAbs);
    // 已有生成索引时，即使文档被删空也要继续校验/重写，避免失效链接永久留存
    const hasGeneratedIndex = current !== null && current.includes(MARKER);

    if (files.length === 0 && !hasGeneratedIndex) {
        const payload = { ok: true, docs: [], missing: [], issues: [] };
        if (opts.json) {
            printJson(payload);
        } else if (opts.mode === 'check') {
            process.stderr.write(`跳过：${docsRel} 不存在或没有 Markdown 文档\n`);
        }
        return 0;
    }

    const { docs, summary, readingOrder } = collectDocs(ctx, files);
    const rendered = renderIndex(ctx, docs, summary, readingOrder);
    const missing = missingList(docs);
    const docPaths = docs.map((doc) => doc.relRoot).sort();

    if (opts.mode === 'missing') {
        if (opts.json) {
            printJson({ ok: true, docs: docPaths, missing, issues: ctx.issues });
        } else {
            if (missing.length) process.stdout.write(`${missing.join('\n')}\n`);
            for (const issue of ctx.issues) process.stderr.write(`${issue}\n`);
        }
        return 0;
    }

    if (opts.mode === 'write') {
        if (current !== null && !current.includes(MARKER) && !opts.force) {
            const message = `${indexRel} 已存在且不含生成标记，拒绝覆盖（如需覆盖请加 --force）`;
            if (opts.json) {
                printJson({ ok: false, docs: docPaths, missing, issues: [...ctx.issues, message] });
            } else {
                process.stderr.write(`拒绝写入：${message}\n`);
            }
            return 1;
        }
        fs.mkdirSync(path.dirname(indexAbs), { recursive: true });
        fs.writeFileSync(indexAbs, rendered);
        if (opts.json) {
            warnIfTooLong(rendered);
            printJson({ ok: true, docs: docPaths, missing, issues: ctx.issues });
        } else {
            process.stdout.write(`已生成 ${indexRel}\n`);
            warnIfTooLong(rendered);
            for (const issue of ctx.issues) process.stderr.write(`${issue}\n`);
        }
        return 0;
    }

    // --check（默认）
    const issues = [...ctx.issues];
    for (const rel of missing) issues.push(`${rel}：缺少 description 或 keywords`);
    if (current === null) {
        issues.push(`${indexRel} 不存在，请运行 --write 生成`);
    } else if (!current.includes(MARKER)) {
        issues.push(`${indexRel} 缺少生成标记，拒绝自动维护`);
    } else if (current.replace(/\r\n/g, '\n') !== rendered) {
        // 换行符差异（如编辑器转 CRLF）不算索引过期
        issues.push(`${indexRel} 与重新渲染结果不一致，请运行 --write`);
    }
    const ok = issues.length === 0;
    if (opts.json) {
        warnIfTooLong(rendered);
        printJson({ ok, docs: docPaths, missing, issues });
    } else {
        for (const issue of issues) process.stderr.write(`${issue}\n`);
        warnIfTooLong(rendered);
    }
    return ok ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
